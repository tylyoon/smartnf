"""Durable, idempotent background maintenance. No unverified payment is released."""
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import urllib.parse
from datetime import date
import trade
import trade_payments as payments
import trade_workflows as workflows
from trade_common import code, first, rows, require
from trade_operations import now, notify


def expire_prepared(path, payment_id, gateway=None, force=False):
    timestamp = time.time()
    ttl = int(os.getenv('SMARTNF_PAYMENT_PREPARE_TTL_SECONDS', '900'))
    require(120 <= ttl <= 86400, '결제 준비 유지 시간은 120~86400초로 설정하세요.')
    lease = timestamp + 60
    with payments.transaction(path) as db:
        p = first(db, 'SELECT * FROM pg_payment WHERE id=?', (payment_id,))
        if p['state'] != 'PREPARED' or p['captured'] or p['payment_key'] or p['lease'] > timestamp:
            return False
        if not force and p['created'] + ttl > timestamp: return False
        db.execute('UPDATE pg_payment SET lease=? WHERE id=?', (lease, p['id']))
        p = dict(p)
    try:
        gateway = gateway or payments.Gateway(timeout=5)
        try:
            remote = gateway.request('GET', '/v1/payments/orders/'+urllib.parse.quote(p['pg_order'], safe=''))
        except payments.GatewayError as error:
            if error.status != 404: raise
            remote = None
        if remote is not None:
            key = remote.get('paymentKey')
            require(isinstance(key, str) and 0 < len(key) <= 200, 'PG 결제 식별자를 확인하세요.')
            payments.validate_remote(remote, {**p, 'payment_key': key})
        with payments.transaction(path) as db:
            fresh = first(db, 'SELECT * FROM pg_payment WHERE id=?', (p['id'],))
            require(fresh['lease'] == lease and fresh['state'] == 'PREPARED', '결제 처리 상태가 변경됐습니다.')
            order = first(db, 'SELECT * FROM orders WHERE id=?', (p['ord'],))
            if remote and remote['status'] in ('DONE', 'PARTIAL_CANCELED', 'CANCELED'):
                db.execute('UPDATE pg_payment SET payment_key=? WHERE id=?', (remote['paymentKey'], p['id']))
                payments.apply_remote(db, first(db, 'SELECT * FROM pg_payment WHERE id=?', (p['id'],)), remote)
                return False
            require(not remote or remote['status'] in ('READY','IN_PROGRESS','ABORTED','EXPIRED'), 'PG 승인 가능 상태를 확인해야 합니다.')
            payments.release(db, fresh, order)
            db.execute("UPDATE pg_payment SET state='RELEASED',lease=0,error='',updated=? WHERE id=?", (timestamp, p['id']))
            db.execute("UPDATE orders SET state='APPROVED' WHERE id=? AND state='PAYMENT_PENDING'", (p['ord'],))
            workflows.event(db, order['buyer'], p['ord'], 0, 'PAYMENT_RESERVATION_EXPIRED', {'payment': p['id']})
            for org in (order['buyer'], order['seller']): notify(db, org, p['ord'], '미결제 준비가 종료되어 재고 예약을 해제했습니다.')
            return True
    except Exception:
        with payments.transaction(path) as db:
            fresh = first(db, 'SELECT * FROM pg_payment WHERE id=?', (p['id'],))
            if fresh['lease'] == lease:
                if fresh['error'] != '자동 만료 확인 보류':
                    order = first(db, 'SELECT buyer FROM orders WHERE id=?', (p['ord'],))
                    notify(db, order['buyer'], p['ord'], 'PG 조회를 확인하지 못해 재고 예약 자동 해제를 보류했습니다.')
                db.execute("UPDATE pg_payment SET lease=0,error='자동 만료 확인 보류',updated=? WHERE id=?", (timestamp, p['id']))
        raise


def run(path, gateway=None, *, max_items=3):
    require(1 <= max_items <= 100, '자동 처리 건수를 확인하세요.')
    result = {'expired': 0, 'recovered': 0, 'campaigns': 0, 'cancelled': 0, 'pending': 0}
    import trade_checkout
    checkout_result=trade_checkout.maintenance(path,gateway,min(max_items,1))
    result.update(checkout_result);result['pending']+=checkout_result['checkoutPending']
    with payments.transaction(path) as db:
        pending = rows(db, "SELECT * FROM pg_payment WHERE state IN ('PREPARED','CONFIRMING','REFUNDING','REVIEW') AND lease<=? ORDER BY updated LIMIT ?", (time.time(), max_items))
    for p in pending:
        try:
            if p['state'] == 'PREPARED': result['expired'] += int(expire_prepared(path, p['id'], gateway))
            elif p['payment_key']:
                body = {'orderId': p['pg_order']}
                response = payments.process(path, p['member'], 'sync', body, gateway=gateway)
                if response['state'] not in ('CONFIRMING','REFUNDING','REVIEW'): result['recovered'] += 1
        except Exception: result['pending'] += 1
    with payments.transaction(path) as db:
        campaigns = rows(db, "SELECT id FROM campaign WHERE state='OPEN' AND deadline<? ORDER BY deadline LIMIT ?", (date.today().isoformat(), max_items))
    for campaign in campaigns:
        try:
            with payments.transaction(path) as db:
                if db.execute("SELECT 1 FROM campaign WHERE id=? AND state='OPEN'", (campaign['id'],)).fetchone():
                    workflows.campaign_closed(db, campaign['id'], trade.order); result['campaigns'] += 1
        except Exception: result['pending'] += 1
    with payments.transaction(path) as db:
        queue = rows(db, "SELECT * FROM cancel_queue WHERE state='PENDING' ORDER BY created LIMIT ?", (max_items,))
    for item in queue:
        try:
            with payments.transaction(path) as db:
                order = dict(first(db, 'SELECT * FROM orders WHERE id=?', (item['ord'],)))
                payment = payments.latest(db, order['id']); payment = dict(payment) if payment else None
                actor = first(db, "SELECT member FROM staff WHERE org=? AND role IN ('ADMIN','FINANCE','BUY') ORDER BY CASE WHEN role='ADMIN' THEN 0 ELSE 1 END,member LIMIT 1", (order['buyer'],))[0]
            with payments.transaction(path) as db:grouped=trade_checkout.summary(db,order['id'])
            if grouped and order['state']!='CANCELLED':
                if grouped['pending']:
                    result['pending']+=1;continue
                if grouped['captured']:
                    trade_checkout.process(path,actor,'checkoutRefund',{'id':order['id'],'org':order['buyer'],'kind':'CANCEL','amount':grouped['captured']-grouped['refunded'],'confirmed':True},gateway=gateway)
                    result['pending']+=1;continue
            if order['state'] == 'PAYMENT_PENDING' and payment:
                if payment['state'] == 'PREPARED': expire_prepared(path, payment['id'], gateway, force=True)
                else: payments.process(path, actor, 'sync', {'id': order['id']}, gateway=gateway)
                result['pending'] += 1; continue
            if order['state'] != 'CANCELLED':
                if payment and payment['captured']: payments.process(path, actor, 'cancel', {'id': order['id']}, gateway=gateway)
                else: trade.process(path, actor, 'cancel', {'org': order['buyer'], 'id': order['id'], 'requestId': 'campaign-cancel-'+order['id']})
            with payments.transaction(path) as db:
                require(first(db, 'SELECT state FROM orders WHERE id=?', (order['id'],))[0] == 'CANCELLED', '취소 결과 확인이 필요합니다.')
                db.execute("UPDATE cancel_queue SET state='COMPLETED' WHERE ord=?", (order['id'],)); result['cancelled'] += 1
        except Exception: result['pending'] += 1
    from trade_integrations import process_outboxes
    result.update(process_outboxes(path, max_items=max_items))
    result['pending'] += result['integrationPending']
    with payments.transaction(path) as db:
        db.execute('DELETE FROM job_run WHERE created<?', ((date.today()-__import__('datetime').timedelta(days=90)).isoformat(),))
        db.execute('INSERT INTO job_run VALUES(?,?,?,?,?)', (code('JOB'), 'maintenance', 'PENDING' if result['pending'] else 'COMPLETED', json.dumps(result), now()))
        for org in rows(db,"SELECT DISTINCT org FROM staff WHERE role='ADMIN'"):
            if result['pending']:trade_checkout.alert(db,org['org'],'maintenance','MAINTENANCE_PENDING','자동 작업에 재조회·재시도가 필요한 항목이 있습니다. 운영 점검을 확인하세요.')
        if not result['pending']:trade_checkout.resolve_alert(db,'maintenance','MAINTENANCE_PENDING')
    return result


if __name__ == '__main__':
    try: value = run(Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite')))
    except Exception: value = {'error': '자동 작업을 완료하지 못했습니다. 저장소·연동 설정을 확인하세요.'}
    print(json.dumps(value, ensure_ascii=False))
