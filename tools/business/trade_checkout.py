"""Explicit installment terms and one test-PG checkout for up to twenty orders.

Provider effects run outside SQL transactions. Durable allocation/refund intents
are reconciled by exact readback; ambiguous external refunds are never guessed.
"""
import hashlib
import json
import secrets
import time
import urllib.parse
from datetime import datetime, timezone, timedelta
from trade_common import code, day, field, first, num, require, rows, move

SCHEMA = """
CREATE TABLE IF NOT EXISTS payment_plan(ord TEXT PRIMARY KEY,revision INTEGER,percent INTEGER,deposit_due TEXT,balance_due TEXT,total INTEGER,accepted INTEGER DEFAULT 0,accepted_by INTEGER,created REAL);
CREATE TABLE IF NOT EXISTS checkout(id TEXT PRIMARY KEY,buyer TEXT,member INTEGER,pg_order TEXT UNIQUE,customer TEXT,amount INTEGER,state TEXT,payment_key TEXT UNIQUE,captured INTEGER DEFAULT 0,refunded INTEGER DEFAULT 0,lease REAL DEFAULT 0,refund_target INTEGER DEFAULT 0,refund_started REAL DEFAULT 0,refund_alloc TEXT DEFAULT '{}',request_token TEXT,digest TEXT,created REAL,updated REAL,attempts INTEGER DEFAULT 0,next_retry REAL DEFAULT 0,error TEXT DEFAULT '',UNIQUE(member,request_token));
CREATE TABLE IF NOT EXISTS checkout_allocation(checkout TEXT,ord TEXT,stage TEXT,amount INTEGER,refunded INTEGER DEFAULT 0,PRIMARY KEY(checkout,ord));
CREATE TABLE IF NOT EXISTS checkout_lock(ord TEXT PRIMARY KEY,checkout TEXT);
CREATE TABLE IF NOT EXISTS checkout_order_state(ord TEXT PRIMARY KEY,captured INTEGER DEFAULT 0,refunded INTEGER DEFAULT 0,reserved INTEGER DEFAULT 0,cancel_requested INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS campaign_installment(campaign TEXT PRIMARY KEY,percent INTEGER,deposit_due TEXT,balance_due TEXT);
CREATE TABLE IF NOT EXISTS operation_alert(id TEXT PRIMARY KEY,org TEXT,ref TEXT,kind TEXT,state TEXT,created REAL,updated REAL,UNIQUE(org,ref,kind));
"""
ACTIONS = {'planSet','planAccept','checkoutList','checkoutPreview','checkoutPrepare','checkoutStatus','checkoutConfirm','checkoutSync','checkoutRelease','checkoutRefund','checkoutRetry'}
PENDING = ('PREPARED','CONFIRMING','REFUNDING','REVIEW')


def encoded(value):return json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':'))
def digest(value):return hashlib.sha256(encoded(value).encode()).hexdigest()
def total(db, order):
    t=first(db,'SELECT * FROM order_terms WHERE id=?',(order['id'],))
    return order['qty']*order['price']//t['pack']+t['shipping']


def access(db, member, org, roles=('ADMIN','BUY','FINANCE')):
    require(first(db,'SELECT role FROM staff WHERE org=? AND member=?',(org,member))[0] in roles,'업체의 구매·정산 담당자 권한을 확인하세요.')


def clean_order(db, order):
    import trade_workflows
    require(not trade_workflows.blocked(db,order['id']),'진행 중인 분쟁 협의를 먼저 완료하세요.')
    require(not db.execute("SELECT 1 FROM claim WHERE ord=? AND state='OPEN'",(order['id'],)).fetchone(),'열린 변경·검수 요청을 먼저 처리하세요.')


def alert(db, org, ref, kind, message):
    from trade_operations import notify
    old=db.execute('SELECT state FROM operation_alert WHERE org=? AND ref=? AND kind=?',(org,ref,kind)).fetchone()
    if not old or old[0]!='OPEN':notify(db,org,ref,message)
    db.execute("INSERT INTO operation_alert VALUES(?,?,?,?,'OPEN',?,?) ON CONFLICT(org,ref,kind) DO UPDATE SET state='OPEN',updated=excluded.updated",(code('ALERT'),org,ref,kind,time.time(),time.time()))


def resolve_alert(db, ref, kind):
    db.execute("UPDATE operation_alert SET state='RESOLVED',updated=? WHERE ref=? AND kind=? AND state='OPEN'",(time.time(),ref,kind))


def summary(db, oid):
    r=db.execute('SELECT * FROM checkout_order_state WHERE ord=?',(oid,)).fetchone()
    if not r:return None
    uncertain=db.execute("SELECT 1 FROM checkout c JOIN checkout_allocation a ON a.checkout=c.id WHERE a.ord=? AND c.state IN ('CONFIRMING','REFUNDING','REVIEW')",(oid,)).fetchone()
    lock=db.execute('SELECT checkout FROM checkout_lock WHERE ord=?',(oid,)).fetchone()
    return {**dict(r),'state':'REVIEW' if uncertain else 'PREPARED' if lock else 'PAID' if r['captured'] else 'RELEASED','pending':bool(uncertain or lock)}


def guard(db, oid, action):
    s=summary(db,oid)
    if action=='pay' and (s is not None or db.execute('SELECT 1 FROM payment_plan WHERE ord=?',(oid,)).fetchone()):raise ValueError('분할결제 조건이 있습니다. 분할·통합 결제 화면을 이용하세요.')
    if not s:return False
    require(not s['pending'],'통합·분할 PG 처리 결과를 먼저 조회하세요.')
    if action in ('pay','cancel') and s['captured']:
        raise ValueError('분할·통합 결제 화면에서 결제·주문별 취소를 처리하세요.')
    return bool(s['captured'])


def release_stock(db, oid):
    s=first(db,'SELECT * FROM checkout_order_state WHERE ord=?',(oid,))
    if not s['reserved']:return
    order=first(db,'SELECT * FROM orders WHERE id=?',(oid,))
    require(not db.execute('SELECT 1 FROM shipment WHERE ord=?',(oid,)).fetchone(),'출고 후에는 검수 차액 환불로 처리하세요.')
    for m in rows(db,"SELECT place,lot,sum(qty) qty FROM movement WHERE ref=? AND reason IN ('예약','통합 PG 예약 해제') GROUP BY place,lot HAVING sum(qty)<0",(oid,)):
        move(db,order['seller'],m['place'],m['lot'],-m['qty'],'통합 PG 예약 해제',oid)
    db.execute('UPDATE checkout_order_state SET reserved=0 WHERE ord=?',(oid,))


def refresh_order(db, oid):
    s=first(db,'SELECT * FROM checkout_order_state WHERE ord=?',(oid,));o=first(db,'SELECT * FROM orders WHERE id=?',(oid,))
    if s['cancel_requested'] and s['captured']==s['refunded']:
        release_stock(db,oid);state='CANCELLED'
    elif db.execute('SELECT 1 FROM checkout_lock WHERE ord=?',(oid,)).fetchone():state='CHECKOUT_PENDING'
    elif s['captured']>=total(db,o):
        state=o['state'] if o['state'] in ('PAID','PARTIAL_SHIPPED','SHIPPED','PARTIAL','RECEIVED','SETTLED') else 'PAID'
    elif s['captured']:state='DEPOSIT_PAID'
    else:
        release_stock(db,oid);state='APPROVED'
    db.execute('UPDATE orders SET state=?,paid=? WHERE id=?',(state,s['captured'],oid))


def plan_action(db, member, action, d):
    o=first(db,'SELECT * FROM orders WHERE id=?',(field(d,'id'),));org=field(d,'org')
    old=db.execute('SELECT * FROM payment_plan WHERE ord=?',(o['id'],)).fetchone()
    if action=='planSet':
        require(org==o['seller'],'판매 업체만 결제 조건을 제안할 수 있습니다.');access(db,member,org,('ADMIN','SELL'))
        clean_order(db,o)
        require(o['state'] in ('REQUESTED','APPROVED') and not o['paid'],'입금 전 발주에만 결제 조건을 지정하세요.')
        require(not db.execute('SELECT 1 FROM checkout_lock WHERE ord=?',(o['id'],)).fetchone(),'결제 준비를 먼저 해제하세요.')
        require(not db.execute("SELECT 1 FROM pg_payment WHERE ord=? AND state NOT IN ('RELEASED','FAILED')",(o['id'],)).fetchone(),'기존 PG 준비를 먼저 확인하세요.')
        require(num(d,'revision',0)==(old['revision'] if old else 0),'결제 조건이 변경됐습니다. 새로 조회하세요.')
        percent=num(d,'percent',1,99);dep=day(d,'deposit_due');bal=day(d,'balance_due');amount=total(db,o)
        require(datetime.now(timezone(timedelta(hours=9))).date().isoformat()<=dep<=bal,'계약금·잔금 기한 순서를 확인하세요.')
        due=first(db,'SELECT due_day FROM order_terms WHERE id=?',(o['id'],))[0]
        require(not due or bal<=due,'잔금 기한은 희망 납기 이하여야 합니다.')
        deposit=(amount*percent+99)//100;require(0<deposit<amount,'계약금과 잔금이 각각 1원 이상이어야 합니다.')
        db.execute('INSERT OR REPLACE INTO payment_plan VALUES(?,?,?,?,?,?,0,NULL,?)',(o['id'],(old['revision'] if old else 0)+1,percent,dep,bal,amount,time.time()))
    else:
        require(org==o['buyer'],'구매 업체를 확인하세요.');access(db,member,org)
        require(old and num(d,'revision')==old['revision'] and d.get('confirmed') is True,'현재 결제 조건을 확인하고 동의하세요.')
        require(o['state'] in ('REQUESTED','APPROVED') and not o['paid'] and total(db,o)==old['total'],'주문 금액·단계를 확인하세요.')
        db.execute('UPDATE payment_plan SET accepted=1,accepted_by=? WHERE ord=?',(member,o['id']))
    from trade_operations import notify
    notify(db,o['buyer'] if action=='planSet' else o['seller'],o['id'],'분할결제 조건이 제안됐습니다.' if action=='planSet' else '구매자가 분할결제 조건을 확인했습니다.')
    return dict(first(db,'SELECT * FROM payment_plan WHERE ord=?',(o['id'],)))


def preview(db, member, d):
    org=field(d,'org');access(db,member,org);ids=d.get('orders')
    require(isinstance(ids,list) and 1<=len(ids)<=20 and all(isinstance(x,str) for x in ids) and len(set(ids))==len(ids),'서로 다른 주문을 1~20개 선택하세요.')
    items=[]
    for oid in sorted(ids):
        o=first(db,'SELECT * FROM orders WHERE id=? AND buyer=?',(oid,org));clean_order(db,o)
        require(o['state'] in ('APPROVED','DEPOSIT_PAID'),'판매자 승인된 미결제·계약금 결제 주문을 선택하세요.')
        require(not db.execute('SELECT 1 FROM checkout_lock WHERE ord=?',(oid,)).fetchone(),'이미 준비 중인 통합 결제를 먼저 확인하세요.')
        require(not db.execute("SELECT 1 FROM pg_payment WHERE ord=? AND state NOT IN ('RELEASED','FAILED')",(oid,)).fetchone(),'기존 주문별 PG 결제가 진행 중입니다.')
        t=first(db,'SELECT * FROM order_terms WHERE id=?',(oid,));amount=total(db,o);p=db.execute('SELECT * FROM payment_plan WHERE ord=?',(oid,)).fetchone();s=summary(db,oid)
        require(not s or (not s['pending'] and not s['cancel_requested'] and not s['refunded']),'환불·취소·확인 중인 주문은 추가 결제할 수 없습니다.')
        if p:
            require(p['accepted'] and p['total']==amount,'현재 금액의 분할결제 조건에 구매자 동의가 필요합니다.')
            stage='BALANCE' if o['paid'] else 'DEPOSIT';due=p['balance_due'] if o['paid'] else p['deposit_due']
            part=amount-o['paid'] if o['paid'] else (amount*p['percent']+99)//100
        else:stage='FULL';due=t['due_day'];part=amount
        require(not due or due>=datetime.now(timezone(timedelta(hours=9))).date().isoformat(),'결제 기한이 지났습니다. 판매자와 조건을 확인하세요.')
        require(part>0,'결제할 잔액이 없습니다.')
        items.append(dict(order=oid,name=t['name'],seller=o['seller'],total=amount,shipping=t['shipping'],stage=stage,amount=part,paid=o['paid'],remaining=amount-o['paid']-part,due=due,revision=p['revision'] if p else 0))
    amount=sum(x['amount'] for x in items);require(0<amount<=10**12,'통합 결제 총액 범위를 확인하세요.')
    return {'org':org,'items':items,'amount':amount,'signature':digest(items),'policy':'계약금은 주문 총액(배송비 포함)에 비율을 적용해 원 단위 올림합니다. 잔금 완납 후 출고하며, 출고 전 취소는 납입액 전액 환불입니다. 연체 자동 청구·몰수는 하지 않습니다.'}


def view(db, checkout):
    from trade_payments import config
    items=rows(db,'SELECT a.*,t.name,t.shipping,o.state order_state FROM checkout_allocation a JOIN order_terms t ON t.id=a.ord JOIN orders o ON o.id=a.ord WHERE a.checkout=? ORDER BY a.ord',(checkout['id'],))
    return {**config(),'id':checkout['id'],'orderId':checkout['pg_order'],'customerKey':checkout['customer'],'amount':checkout['amount'],'refunded':checkout['refunded'],'state':checkout['state'],'captured':bool(checkout['captured']),'canConfirm':bool(checkout['payment_key'] and not checkout['captured'] and time.time()-checkout['created']<=1800),'items':items,'attempts':checkout['attempts'],'nextRetry':checkout['next_retry'],'message':checkout['error'],'name':items[0]['name']+(' 외 '+str(len(items)-1)+'건' if len(items)>1 else '')}


def list_view(db, member, d):
    org=field(d,'org');access(db,member,org,('ADMIN','BUY','FINANCE','SELL','STORE','APPROVER'))
    orders=rows(db,'SELECT o.*,t.name,t.due_day,t.pack,t.shipping,t.receipt_closed FROM orders o JOIN order_terms t ON t.id=o.id WHERE o.buyer=? OR o.seller=? ORDER BY t.created DESC LIMIT 500',(org,org))
    for o in orders:
        o['plan']=dict(p) if (p:=db.execute('SELECT * FROM payment_plan WHERE ord=?',(o['id'],)).fetchone()) else None
        o['funding']=summary(db,o['id'])
        o['total']=total(db,o)
        t=first(db,'SELECT * FROM order_terms WHERE id=?',(o['id'],))
        accepted=(o['received']*o['price']+t['pack']//2)//t['pack']+(t['shipping'] if o['received'] else 0)
        o['adjustRefund']=max(0,o['paid']-accepted-(o['funding']['refunded'] if o['funding'] else 0))
    checkouts=[view(db,c) for c in rows(db,'SELECT * FROM checkout WHERE buyer=? ORDER BY created DESC LIMIT 100',(org,))]
    return {'orders':orders,'checkouts':checkouts,'alerts':rows(db,"SELECT ref,kind,state,created,updated FROM operation_alert WHERE org=? ORDER BY updated DESC LIMIT 100",(org,))}


def prepare(db, member, d):
    from trade_payments import config, reserve
    require(config()['configured'],'PG 테스트 키를 먼저 설정하세요.')
    org=field(d,'org');access(db,member,org);token=field(d,'requestId')
    old=db.execute('SELECT * FROM checkout WHERE member=? AND request_token=?',(member,token)).fetchone()
    if old:
        require(old['buyer']==org and old['digest']==d.get('signature'),'동일 요청 번호의 결제 조건이 다릅니다.');return view(db,old)
    p=preview(db,member,d);require(d.get('confirmed') is True and d.get('signature')==p['signature'],'현재 주문별 금액·배송비·조건을 다시 확인하고 동의하세요.')
    key=code('CHECKOUT');stamp=time.time()
    db.execute("INSERT INTO checkout(id,buyer,member,pg_order,customer,amount,state,refund_alloc,request_token,digest,created,updated) VALUES(?,?,?,?,?,?,'PREPARED','{}',?,?,?,?)",(key,org,member,key,'CUSTOMER-'+secrets.token_hex(16),p['amount'],token,p['signature'],stamp,stamp))
    for item in p['items']:
        oid=item['order'];o=first(db,'SELECT * FROM orders WHERE id=?',(oid,));t=first(db,'SELECT * FROM order_terms WHERE id=?',(oid,))
        db.execute('INSERT OR IGNORE INTO checkout_order_state(ord) VALUES(?)',(oid,))
        s=first(db,'SELECT * FROM checkout_order_state WHERE ord=?',(oid,))
        if not s['reserved']:
            reserve(db,o,t,oid,'예약');db.execute('UPDATE checkout_order_state SET reserved=1 WHERE ord=?',(oid,))
        db.execute('INSERT INTO checkout_allocation(checkout,ord,stage,amount) VALUES(?,?,?,?)',(key,oid,item['stage'],item['amount']))
        db.execute('INSERT INTO checkout_lock VALUES(?,?)',(oid,key));db.execute("UPDATE orders SET state='CHECKOUT_PENDING' WHERE id=?",(oid,))
    return view(db,first(db,'SELECT * FROM checkout WHERE id=?',(key,)))


def release_local(db, c):
    require(not c['captured'],'승인된 결제는 환불로 처리하세요.')
    db.execute("UPDATE checkout SET state='RELEASED',lease=0,next_retry=0,error='',updated=? WHERE id=?",(time.time(),c['id']))
    for a in rows(db,'SELECT ord FROM checkout_allocation WHERE checkout=?',(c['id'],)):
        db.execute('DELETE FROM checkout_lock WHERE ord=? AND checkout=?',(a['ord'],c['id']));refresh_order(db,a['ord'])
    resolve_alert(db,c['id'],'CHECKOUT_RETRY')


def apply_remote(db, c, remote):
    from trade_payments import validate_remote
    from trade_operations import notify
    validate_remote(remote,c)
    status=remote['status']
    if status in ('DONE','PARTIAL_CANCELED','CANCELED'):require(remote.get('method')=='카드','통합·분할 결제는 카드 테스트 결과만 반영합니다.')
    actual=c['amount']-remote['balanceAmount'];intent=json.loads(c['refund_alloc'])
    require(actual==(c['refund_target'] if intent else c['refunded']),'PG 환불 배분과 재조회 잔액이 다릅니다. 주문별 환불을 임의 배분하지 않습니다.')
    if status in ('DONE','PARTIAL_CANCELED','CANCELED'):
        for a in rows(db,'SELECT * FROM checkout_allocation WHERE checkout=?',(c['id'],)):
            oid=a['ord'];delta=int(intent.get(oid,0))
            if not c['captured']:
                db.execute('UPDATE checkout_order_state SET captured=captured+? WHERE ord=?',(a['amount'],oid))
                db.execute('INSERT INTO ledger VALUES(?,?,?,?)',(code('TX'),oid,'PG 테스트 결제',a['amount']))
            if delta:
                require(a['refunded']+delta<=a['amount'],'주문별 PG 환불 한도를 초과했습니다.')
                db.execute('UPDATE checkout_allocation SET refunded=refunded+? WHERE checkout=? AND ord=?',(delta,c['id'],oid))
                db.execute('UPDATE checkout_order_state SET refunded=refunded+? WHERE ord=?',(delta,oid))
                db.execute('INSERT INTO ledger VALUES(?,?,?,?)',(code('TX'),oid,'PG 테스트 환불',-delta))
            db.execute('DELETE FROM checkout_lock WHERE ord=? AND checkout=?',(oid,c['id']));refresh_order(db,oid)
            if not c['captured'] or delta:
                o=first(db,'SELECT buyer,seller FROM orders WHERE id=?',(oid,))
                for org in (o['buyer'],o['seller']):notify(db,org,oid,'분할·통합 PG 승인·주문별 환불이 재조회와 일치했습니다.')
        db.execute("UPDATE checkout SET captured=1,refunded=?,state=?,lease=0,refund_alloc='{}',refund_target=?,attempts=0,next_retry=0,error='',updated=? WHERE id=?",(actual,'REFUNDED' if actual==c['amount'] else 'PAID',actual,time.time(),c['id']))
        resolve_alert(db,c['id'],'CHECKOUT_RETRY')
    elif status in ('ABORTED','EXPIRED'):
        require(not c['captured'],'승인 이후 실패 상태입니다. PG 내역을 확인하세요.');release_local(db,c)
    else:
        require(not c['captured'],'승인된 결제의 PG 상태가 뒤로 변경됐습니다.')
        db.execute("UPDATE checkout SET state='CONFIRMING',lease=0,next_retry=?,updated=? WHERE id=?",(time.time()+30,time.time(),c['id']))


def queue_refund(db, member, d):
    oid=field(d,'id');o=first(db,'SELECT * FROM orders WHERE id=?',(oid,));org=field(d,'org')
    require(org==o['buyer'],'구매 업체를 확인하세요.');access(db,member,org);clean_order(db,o)
    s=first(db,'SELECT * FROM checkout_order_state WHERE ord=?',(oid,))
    require(not db.execute('SELECT 1 FROM checkout_lock WHERE ord=?',(oid,)).fetchone(),'진행 중인 결제 준비를 먼저 해제·조회하세요.')
    kind=field(d,'kind');require(kind in ('CANCEL','ADJUST'),'환불 종류를 확인하세요.')
    if kind=='CANCEL':
        require(o['state'] in ('APPROVED','DEPOSIT_PAID','PAID','CANCELLED') and not db.execute('SELECT 1 FROM shipment WHERE ord=?',(oid,)).fetchone(),'출고 전 주문만 납입액 전액 취소할 수 있습니다.')
        target=s['captured']
    else:
        t=first(db,'SELECT * FROM order_terms WHERE id=?',(oid,))
        require(o['state'] in ('PARTIAL','RECEIVED') and o['received']==o['billed'] and (o['state']=='RECEIVED' or t['receipt_closed']),'입고 마감·명세 대조 후 검수 차액을 환불하세요.')
        accepted=(o['received']*o['price']+t['pack']//2)//t['pack']+(t['shipping'] if o['received'] else 0)
        target=s['captured']-accepted
    require(target>=s['refunded'],'기존 환불과 검수 금액을 확인하세요.');remaining=target-s['refunded'];require(d.get('confirmed') is True and num(d,'amount',0,10**12)==remaining,'현재 주문별 환불 금액을 다시 확인하고 동의하세요.')
    if not remaining:return {'queued':0,'refunded':s['refunded']}
    allocations=rows(db,'SELECT a.*,c.state,c.created FROM checkout_allocation a JOIN checkout c ON c.id=a.checkout WHERE a.ord=? AND c.captured=1 ORDER BY c.created DESC',(oid,))
    require(not any(a['state'] in PENDING for a in allocations),'기존 PG 처리 결과를 먼저 확인하세요.')
    count=0
    for a in allocations:
        part=min(remaining,a['amount']-a['refunded'])
        if not part:continue
        c=first(db,'SELECT * FROM checkout WHERE id=?',(a['checkout'],))
        db.execute("UPDATE checkout SET state='REFUNDING',refund_target=?,refund_alloc=?,refund_started=?,attempts=0,next_retry=0,updated=? WHERE id=?",(c['refunded']+part,encoded({oid:part}),time.time(),time.time(),c['id']))
        remaining-=part;count+=1
        if not remaining:break
    require(remaining==0,'환불 가능한 납입액 배분을 확인하세요.')
    if kind=='CANCEL':db.execute('UPDATE checkout_order_state SET cancel_requested=1 WHERE ord=?',(oid,))
    return {'queued':count,'amount':target-s['refunded'],'message':'환불 대기 등록 · PG 재조회와 일치한 금액만 반영합니다.'}


def process(path, member, action, d, gateway=None, *, automatic=False):
    import trade_payments as pg
    require(isinstance(d,dict),'요청 형식을 확인하세요.')
    with pg.transaction(path) as db:
        if action in ('planSet','planAccept'):return plan_action(db,member,action,d)
        if action=='checkoutList':return list_view(db,member,d)
        if action=='checkoutPreview':return preview(db,member,d)
        if action=='checkoutPrepare':return prepare(db,member,d)
        if action=='checkoutRefund':return queue_refund(db,member,d)
        c=first(db,'SELECT * FROM checkout WHERE pg_order=?',(field(d,'orderId'),));access(db,member,c['buyer']);require(d.get('org',c['buyer'])==c['buyer'],'구매 업체를 확인하세요.')
        if action=='checkoutStatus':return view(db,c)
        require(c['lease']<=time.time(),'다른 PG 조회가 진행 중입니다.')
        if action=='checkoutRetry':
            require(c['state'] in ('REVIEW','REFUNDING','CONFIRMING','PREPARED'),'재조회 대상 결제를 선택하세요.')
            db.execute('UPDATE checkout SET member=?,attempts=0,next_retry=0 WHERE id=?',(member,c['id']))
            return view(db,first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],)))
        require(action in ('checkoutConfirm','checkoutSync','checkoutRelease'),'지원하지 않는 통합 결제 작업입니다.')
        require(c['state'] not in ('RELEASED','FAILED'),'종료된 결제 준비입니다.')
        key=d.get('paymentKey') or c['payment_key']
        require(not c['payment_key'] or key==c['payment_key'],'이미 다른 결제 식별자가 연결됐습니다.')
        if action=='checkoutConfirm':
            require(num(d,'amount',hi=10**12)==c['amount'],'서버의 통합 결제 금액과 다릅니다.')
            require(isinstance(key,str) and 0<len(key)<=200 and not any(ord(x)<32 for x in key),'결제 식별자를 확인하세요.')
            require(not c['captured'] or c['state']=='PAID','이미 환불·확인 중인 결제는 상태 조회로 확인하세요.')
            require(not db.execute('SELECT 1 FROM pg_payment WHERE payment_key=?',(key,)).fetchone(),'다른 결제에 연결된 PG 식별자입니다.')
        if action=='checkoutRelease':require(not c['captured'],'승인 결제는 주문별 환불로 처리하세요.')
        # Manual confirmations also re-check permissions, claims and deadlines.
        if not c['captured'] and action=='checkoutConfirm':
            for a in rows(db,'SELECT * FROM checkout_allocation WHERE checkout=?',(c['id'],)):
                o=first(db,'SELECT * FROM orders WHERE id=?',(a['ord'],));clean_order(db,o)
                p=db.execute('SELECT * FROM payment_plan WHERE ord=?',(a['ord'],)).fetchone()
                due=(p['balance_due'] if a['stage']=='BALANCE' else p['deposit_due']) if p else first(db,'SELECT due_day FROM order_terms WHERE id=?',(a['ord'],))[0]
                require(not due or due>=datetime.now(timezone(timedelta(hours=9))).date().isoformat(),'결제 기한이 지났습니다. 승인 결과 조회만 진행하세요.')
        lease=time.time()+90
        db.execute('UPDATE checkout SET lease=?,payment_key=?,state=?,updated=? WHERE id=?',(lease,key,'REFUNDING' if json.loads(c['refund_alloc']) else 'CONFIRMING',time.time(),c['id']))
        c=dict(first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],)))
    try:
        gateway=gateway or pg.Gateway(timeout=8)
        endpoint='/v1/payments/'+urllib.parse.quote(key,safe='') if key else '/v1/payments/orders/'+urllib.parse.quote(c['pg_order'],safe='')
        try:remote=gateway.request('GET',endpoint)
        except pg.GatewayError as exc:
            if exc.status!=404:raise
            remote=None
        intent=json.loads(c['refund_alloc'])
        if action=='checkoutRelease' and remote is not None:
            remote_key=remote.get('paymentKey')
            require(isinstance(remote_key,str) and 0<len(remote_key)<=200 and (not key or key==remote_key),'PG 결제 식별자를 대조하세요.')
            pg.validate_remote(remote,{**c,'payment_key':remote_key})
        if action=='checkoutRelease':
            require(remote is None or remote.get('status') in ('ABORTED','EXPIRED'),'PG 인증·승인 가능 상태입니다. 상태를 재조회하세요.')
            with pg.transaction(path) as db:
                fresh=first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],));require(fresh['lease']==lease,'결제 처리 상태가 변경됐습니다.');release_local(db,fresh);return view(db,first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],)))
        if not remote or remote.get('status') in ('READY','IN_PROGRESS'):
            require(not c['captured'] and not intent,'승인된 PG 결제를 찾지 못했습니다.')
            # Only the explicit browser confirmation may initiate a new charge.
            # Background recovery queries previously submitted requests only.
            require(action=='checkoutConfirm' and time.time()-c['created']<=1800,'PG 승인은 확인되지 않았습니다. 결제창 결과를 확인하세요.')
            remote=gateway.request('POST','/v1/payments/confirm',{'paymentKey':key,'orderId':c['pg_order'],'amount':c['amount']},digest([c['id'],'confirm']))
        if not key:
            key=remote.get('paymentKey');require(isinstance(key,str) and 0<len(key)<=200,'PG 식별자를 확인하세요.');c['payment_key']=key
        pg.validate_remote(remote,c)
        if intent:
            actual=c['amount']-remote['balanceAmount']
            if actual!=c['refund_target']:
                require(actual==c['refunded'] and time.time()-c['refund_started']<=86400,'PG 환불 잔액·기한을 확인하세요.')
                remote=gateway.request('POST','/v1/payments/'+urllib.parse.quote(key,safe='')+'/cancel',{'cancelReason':'SmartNF 주문별 취소·검수 차액','cancelAmount':c['refund_target']-c['refunded']},digest([c['id'],'refund',c['refund_target']]))
        with pg.transaction(path) as db:
            fresh=first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],));require(fresh['lease']==lease,'다른 PG 처리 결과가 먼저 반영됐습니다.')
            db.execute('UPDATE checkout SET payment_key=? WHERE id=?',(key,c['id']))
            apply_remote(db,{**dict(fresh),'payment_key':key},remote)
            return view(db,first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],)))
    except Exception:
        with pg.transaction(path) as db:
            fresh=first(db,'SELECT * FROM checkout WHERE id=?',(c['id'],))
            if fresh['lease']==lease:
                attempts=fresh['attempts']+1
                db.execute("UPDATE checkout SET lease=0,state='REVIEW',attempts=?,next_retry=?,error='PG 결과 재조회 필요',updated=? WHERE id=?",(attempts,time.time()+min(1800,30*2**min(attempts,6)),time.time(),c['id']))
                alert(db,c['buyer'],c['id'],'CHECKOUT_RETRY','분할·통합 PG 결과를 확인하지 못했습니다. 중복 결제 없이 재조회가 필요합니다.')
        raise ValueError('PG 결과 재조회가 필요합니다. 결제·환불을 새 번호로 반복하지 말고 처리 상태를 확인하세요.') from None


def maintenance(path, gateway=None, max_items=3):
    import trade_payments as pg
    result={'checkoutRecovered':0,'checkoutPending':0,'overduePlans':0}
    with pg.transaction(path) as db:
        pending=rows(db,"SELECT * FROM checkout WHERE state IN ('PREPARED','CONFIRMING','REFUNDING','REVIEW') AND lease<=? AND next_retry<=? AND attempts<6 ORDER BY updated LIMIT ?",(time.time(),time.time(),max_items))
        plans=rows(db,"SELECT p.*,o.state,o.buyer,o.paid FROM payment_plan p JOIN orders o ON o.id=p.ord WHERE p.accepted=1 AND o.state IN ('APPROVED','DEPOSIT_PAID')")
        db.execute("UPDATE operation_alert SET state='RESOLVED',updated=? WHERE kind='PAYMENT_OVERDUE' AND ref IN (SELECT id FROM orders WHERE state IN ('PAID','PARTIAL_SHIPPED','SHIPPED','PARTIAL','RECEIVED','SETTLED','CANCELLED'))",(time.time(),))
        for p in plans:
            due=p['balance_due'] if p['paid'] else p['deposit_due']
            if due<datetime.now(timezone(timedelta(hours=9))).date().isoformat():
                alert(db,p['buyer'],p['ord'],'PAYMENT_OVERDUE','계약금·잔금 기한이 지났습니다. 자동 청구·몰수 없이 판매자와 확인하세요.');result['overduePlans']+=1
            else:resolve_alert(db,p['ord'],'PAYMENT_OVERDUE')
    for c in pending:
        if c['state']=='PREPARED' and time.time()-c['created']<900:continue
        try:
            action='checkoutRelease' if c['state']=='PREPARED' else 'checkoutSync'
            r=process(path,c['member'],action,{'orderId':c['pg_order'],'org':c['buyer']},gateway=gateway,automatic=True)
            result['checkoutRecovered']+=int(r['state'] not in PENDING)
        except Exception:result['checkoutPending']+=1
    return result


def campaign_plan(db, oid, campaign, accepted_by):
    """Snapshot the published campaign installment terms, including internal approval orders."""
    p=db.execute('SELECT * FROM campaign_installment WHERE campaign=?',(campaign,)).fetchone()
    if not p:return
    o=first(db,'SELECT * FROM orders WHERE id=?',(oid,));amount=total(db,o)
    require(0<(amount*p['percent']+99)//100<amount,'예약 금액의 계약금·잔금을 확인하세요.')
    db.execute('INSERT INTO payment_plan VALUES(?,1,?,?,?,?,1,?,?)',(oid,p['percent'],p['deposit_due'],p['balance_due'],amount,accepted_by,time.time()))
