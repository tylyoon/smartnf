"""Organization approvals, fulfillment, settlement and production workflows."""
import base64
import hashlib
import json
import re
from datetime import date
from decimal import Decimal, ROUND_CEILING
from pathlib import Path
from trade_common import code, require, field, num, day, first, rows, move
import trade_operations as ops

SCHEMA = """
CREATE TABLE IF NOT EXISTS org_profile(org TEXT PRIMARY KEY,business_no TEXT DEFAULT '',contact TEXT DEFAULT '',address TEXT DEFAULT '',state TEXT DEFAULT 'DRAFT');
CREATE TABLE IF NOT EXISTS org_join(id TEXT PRIMARY KEY,org TEXT,member INTEGER,role TEXT,state TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS approval_policy(org TEXT PRIMARY KEY,enabled INTEGER DEFAULT 0,finance_above INTEGER DEFAULT 1000000,allow_self INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS approval_request(id TEXT PRIMARY KEY,org TEXT,member INTEGER,payload TEXT,snapshot TEXT,amount INTEGER,state TEXT,reviewer INTEGER,reason TEXT DEFAULT '',ord TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS workflow_event(id TEXT PRIMARY KEY,org TEXT,ref TEXT,member INTEGER,kind TEXT,details TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS settlement_policy(org TEXT PRIMARY KEY,platform_bps INTEGER DEFAULT 0,pg_bps INTEGER DEFAULT 0,insurance INTEGER DEFAULT 0,other INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS settlement_terms(ord TEXT PRIMARY KEY,payload TEXT);
CREATE TABLE IF NOT EXISTS settlement_statement(id TEXT PRIMARY KEY,ord TEXT,revision INTEGER,gross INTEGER,refund INTEGER,platform_fee INTEGER,pg_fee INTEGER,shipping INTEGER,insurance INTEGER,other INTEGER,payable INTEGER,created TEXT,UNIQUE(ord,revision));
CREATE TABLE IF NOT EXISTS payout(id TEXT PRIMARY KEY,statement TEXT UNIQUE,seller TEXT,amount INTEGER,state TEXT,seller_ref TEXT DEFAULT '',external_ref TEXT DEFAULT '',response_json TEXT DEFAULT '',lease REAL DEFAULT 0,created TEXT,updated TEXT);
CREATE TABLE IF NOT EXISTS payout_profile(org TEXT PRIMARY KEY,seller_ref TEXT,state TEXT DEFAULT 'UNVERIFIED');
CREATE TABLE IF NOT EXISTS delivery(id TEXT PRIMARY KEY,shipment TEXT UNIQUE,carrier TEXT,tracking TEXT,state TEXT,updated TEXT);
CREATE TABLE IF NOT EXISTS delivery_event(id TEXT PRIMARY KEY,delivery TEXT,status TEXT,description TEXT,occurred TEXT,UNIQUE(delivery,status,occurred));
CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,org TEXT,ord TEXT,kind TEXT,name TEXT,mime TEXT,content BLOB,digest TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS dispute(id TEXT PRIMARY KEY,ord TEXT,org TEXT,member INTEGER,reason TEXT,proposal TEXT,state TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS invoice_allocation(doc TEXT,version INTEGER,line_no INTEGER,ord TEXT,qty INTEGER,amount INTEGER,PRIMARY KEY(doc,version,line_no));
CREATE TABLE IF NOT EXISTS campaign_terms(id TEXT PRIMARY KEY,prepay INTEGER DEFAULT 0,cancel_terms TEXT DEFAULT '',closed TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS campaign_order(campaign TEXT,buyer TEXT,ord TEXT,request TEXT,PRIMARY KEY(campaign,buyer));
CREATE TABLE IF NOT EXISTS pledge_actor(campaign TEXT,buyer TEXT,member INTEGER,PRIMARY KEY(campaign,buyer));
CREATE TABLE IF NOT EXISTS meal_batch(id TEXT PRIMARY KEY,org TEXT,member INTEGER,use_day TEXT,people INTEGER,payload TEXT,state TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS meal_purchase(batch TEXT,sku TEXT,request TEXT,PRIMARY KEY(batch,sku));
CREATE TABLE IF NOT EXISTS job_run(id TEXT PRIMARY KEY,kind TEXT,state TEXT,details TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS delivery_poll(delivery TEXT PRIMARY KEY,checked REAL);
CREATE TABLE IF NOT EXISTS cancel_queue(ord TEXT PRIMARY KEY,org TEXT,reason TEXT,state TEXT,created TEXT);
"""


def event(db, org, ref, member, kind, details):
    db.execute('INSERT INTO workflow_event VALUES(?,?,?,?,?,?,?)',
        (code('EV'), org, ref, member, kind, json.dumps(details, ensure_ascii=False), ops.now()))


def policy(db, org):
    row = db.execute('SELECT * FROM approval_policy WHERE org=?', (org,)).fetchone()
    return dict(row) if row else dict(org=org, enabled=0, finance_above=1000000, allow_self=0)


def quote_snapshot(db, org, d):
    sku = dict(first(db, 'SELECT * FROM sku WHERE id=?', (field(d, 'sku'),)))
    require(sku['seller'] != org, '다른 공급자의 상품을 선택하세요.')
    terms = dict(ops.terms(db, sku['id'])); require(terms['active'], '판매 중지 상품입니다.')
    packs = num(d, 'packs'); require(packs >= terms['min_packs'] and packs * sku['pack'] <= 10**8, '최소 포장 수와 수량을 확인하세요.')
    price = sku['price']
    if d.get('quote'):
        price = first(db, "SELECT o.price FROM offer o JOIN quote_meta m ON m.quote=o.id WHERE o.id=? AND o.sku=? AND o.buyer=? AND o.until_day>=? AND m.state='ACTIVE'",
            (d['quote'], sku['id'], org, date.today().isoformat()))[0]
    delivery, region = ops.validate_delivery(d, terms)
    body = dict(sku=sku['id'], packs=packs, quote=d.get('quote') or '', delivery=delivery, region=region)
    snap = dict(origin=sku['origin'], allergens=sku['allergens'], name=sku['name'], unit=sku['unit'], pack=sku['pack'], price=price, shipping=terms['shipping'], min_packs=terms['min_packs'], region=terms['region'], lead_days=terms['lead_days'], tax_note=terms['tax_note'])
    amount = packs * price + terms['shipping']; require(amount <= 10**12, '구매 요청 금액 범위를 확인하세요.')
    return body, snap, amount


def create_request(db, member, org, d):
    body, snapshot, amount = quote_snapshot(db, org, d)
    key = code('PR')
    db.execute("INSERT INTO approval_request(id,org,member,payload,snapshot,amount,state,created) VALUES(?,?,?,?,?,?,'PENDING',?)",
        (key, org, member, json.dumps(body), json.dumps(snapshot, ensure_ascii=False), amount, ops.now()))
    event(db, org, key, member, 'PURCHASE_REQUESTED', {'amount': amount})
    ops.notify(db, org, key, '내부 구매 결재 요청이 도착했습니다.')
    return {'id': key, '금액': amount, '상태': 'PENDING'}


def check_order_approval(db, member, org, d):
    required = policy(db, org)['enabled']
    if not required and not d.get('approval'): return None
    require(d.get('approval'), '내부 구매 결재를 승인받은 뒤 발주하세요.')
    request = first(db, "SELECT * FROM approval_request WHERE id=? AND org=? AND state='APPROVED'", (field(d, 'approval'), org))
    body, snapshot, amount = quote_snapshot(db, org, d)
    require(json.loads(request['payload']) == body and json.loads(request['snapshot']) == snapshot and request['amount'] == amount,
        '승인 이후 상품·가격·조건이 변경됐습니다. 새 구매 요청을 제출하세요.')
    return request['id']


def dashboard(db, member, org, role):
    return {
        '결재 정책': policy(db, org),
        '구매 결재': rows(db, 'SELECT * FROM approval_request WHERE org=? ORDER BY created DESC', (org,)),
        '담당자': rows(db, 'SELECT * FROM staff WHERE org=?', (org,)) if role == 'ADMIN' else [],
        '업체 참여 요청': rows(db, 'SELECT * FROM org_join WHERE org=? ORDER BY created DESC', (org,)) if role == 'ADMIN' else [],
        '업체 정보': rows(db, 'SELECT * FROM org_profile WHERE org=?', (org,)),
        '예약 취소 대기': rows(db, "SELECT ord,reason,created FROM cancel_queue WHERE org=? AND state='PENDING' ORDER BY created DESC", (org,)),
        '정산 명세': rows(db, 'SELECT s.* FROM settlement_statement s JOIN orders o ON o.id=s.ord WHERE o.buyer=? OR o.seller=? ORDER BY s.created DESC', (org, org)),
        '지급 요청': rows(db, 'SELECT p.id,p.statement,p.seller,p.amount,p.state,p.seller_ref,p.external_ref,p.created,p.updated FROM payout p JOIN settlement_statement s ON s.id=p.statement JOIN orders o ON o.id=s.ord WHERE o.buyer=? OR o.seller=?', (org, org)),
        '배송 관리': rows(db, 'SELECT d.* FROM delivery d JOIN shipment s ON s.id=d.shipment JOIN orders o ON o.id=s.ord WHERE o.buyer=? OR o.seller=?', (org, org)),
        '배송 이력': rows(db, 'SELECT e.* FROM delivery_event e JOIN delivery d ON d.id=e.delivery JOIN shipment s ON s.id=d.shipment JOIN orders o ON o.id=s.ord WHERE o.buyer=? OR o.seller=? ORDER BY e.occurred DESC', (org, org)),
        '거래 증빙': rows(db, 'SELECT e.id,e.org,e.ord,e.kind,e.name,e.mime,e.digest,e.created FROM evidence e JOIN orders o ON o.id=e.ord WHERE o.buyer=? OR o.seller=?', (org, org)),
        '분쟁 협의': rows(db, 'SELECT d.* FROM dispute d JOIN orders o ON o.id=d.ord WHERE o.buyer=? OR o.seller=? ORDER BY d.created DESC', (org, org)),
        '식단 생산': rows(db, 'SELECT * FROM meal_batch WHERE org=? ORDER BY created DESC', (org,)),
        '업무 이력': rows(db, 'SELECT * FROM workflow_event WHERE org=? ORDER BY created DESC LIMIT 200', (org,)),
    }


def snapshot_settlement(db, oid, seller):
    import os
    row = db.execute('SELECT * FROM settlement_policy WHERE org=?', (seller,)).fetchone()
    body = dict(row) if row else dict(platform_bps=int(os.getenv('SMARTNF_TEST_FEE_BPS', '0')), pg_bps=0, insurance=0, other=0)
    db.execute('INSERT INTO settlement_terms VALUES(?,?)', (oid, json.dumps(body)))


def blocked(db, oid):
    return db.execute("SELECT 1 FROM dispute WHERE ord=? AND state IN ('OPEN','PROPOSED')", (oid,)).fetchone() is not None


def settle(db, member, order, accepted, is_pg):
    raw = db.execute('SELECT payload FROM settlement_terms WHERE ord=?', (order['id'],)).fetchone()
    if raw: config = json.loads(raw[0])
    else:
        import os
        config = dict(platform_bps=int(os.getenv('SMARTNF_TEST_FEE_BPS', '0')), pg_bps=0, insurance=0, other=0)
    fee = accepted * config['platform_bps'] // 10000
    pg_fee = accepted * config['pg_bps'] // 10000 if is_pg else 0
    insurance = config['insurance'] if accepted else 0; other = config['other'] if accepted else 0
    payable = accepted - fee - pg_fee - insurance - other
    require(payable >= 0, '정산 비용이 인정금액을 초과했습니다. 계약 조건을 확인하세요.')
    terms = first(db, 'SELECT * FROM order_terms WHERE id=?', (order['id'],))
    total = order['qty'] * order['price'] // terms['pack'] + terms['shipping']
    kinds = [('PG 테스트 수수료' if is_pg else '중개 수수료', fee), ('정산 비용', pg_fee + insurance + other), ('PG 정산 예정' if is_pg else '모의 지급', payable)]
    for kind, target in kinds:
        previous = first(db, 'SELECT COALESCE(sum(amount),0) FROM ledger WHERE ord=? AND kind=?', (order['id'], kind))[0]
        if target != previous or kind != '정산 비용':
            db.execute('INSERT INTO ledger VALUES(?,?,?,?)', (code('TX'), order['id'], kind, target-previous))
    if not is_pg:
        refunded = -first(db, "SELECT COALESCE(sum(amount),0) FROM ledger WHERE ord=? AND kind IN ('모의 환불','부족분 모의 환불')", (order['id'],))[0]
        if total - accepted > refunded:
            db.execute('INSERT INTO ledger VALUES(?,?,?,?)', (code('TX'), order['id'], '부족분 모의 환불', -(total-accepted-refunded)))
    revision = first(db, 'SELECT COALESCE(max(revision),0)+1 FROM settlement_statement WHERE ord=?', (order['id'],))[0]
    sid = code('STMT')
    db.execute('INSERT INTO settlement_statement VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        (sid, order['id'], revision, accepted, total-accepted, fee, pg_fee, terms['shipping'] if accepted else 0, insurance, other, payable, ops.now()))
    # A revised statement supersedes only requests that have never been dispatched.
    db.execute("UPDATE payout SET state='SUPERSEDED' WHERE statement IN (SELECT id FROM settlement_statement WHERE ord=?) AND state='DRAFT'", (order['id'],))
    paid = first(db, "SELECT COALESCE(sum(p.amount),0) FROM payout p JOIN settlement_statement s ON s.id=p.statement WHERE s.ord=? AND p.state='COMPLETED'", (order['id'],))[0]
    if is_pg and payable != paid:
        profile = db.execute('SELECT seller_ref FROM payout_profile WHERE org=?', (order['seller'],)).fetchone()
        db.execute('INSERT INTO payout(id,statement,seller,amount,state,seller_ref,created,updated) VALUES(?,?,?,?,?,?,?,?)',
            (code('PAYOUT'), sid, order['seller'], payable-paid, 'DRAFT' if payable > paid else 'RECOVERABLE', profile[0] if profile else '', ops.now(), ops.now()))
    event(db, order['buyer'], order['id'], member, 'SETTLEMENT_RECORDED', {'statement': sid, 'revision': revision, 'payable': payable})
    ops.notify(db, order['seller'], order['id'], '검수 기준 정산 명세가 확정됐습니다.')
    return {'정산 명세': sid, '검수 인정금액': accepted, '공급자 지급예정금액': payable}


def operation(db, member, org, role, op, d):
    def allow(*roles): require(role == 'ADMIN' or role in roles, '업무 담당자 권한을 확인하세요.')
    if op in ('cartPreview','cartPlace'):
        allow('BUY');items=d.get('items');require(isinstance(items,list) and 1<=len(items)<=20,'상품은 1~20개 선택하세요.')
        seen=set();prepared=[];total=0
        for item in items:
            require(isinstance(item,dict) and item.get('sku') not in seen,'같은 SKU는 포장 수를 합쳐 한 번만 선택하세요.')
            body,snapshot,amount=quote_snapshot(db,org,item);seen.add(body['sku']);total+=amount
            prepared.append(dict(body=body,snapshot=snapshot,amount=amount))
        require(total<=10**12,'전체 발주 금액 범위를 확인하세요.')
        signature=hashlib.sha256(json.dumps(prepared,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        preview={'amount':total,'signature':signature,'approvalRequired':bool(policy(db,org)['enabled']),
            'items':[dict(sku=p['body']['sku'],name=p['snapshot']['name'],packs=p['body']['packs'],price=p['snapshot']['price'],shipping=p['snapshot']['shipping'],amount=p['amount']) for p in prepared],
            '안내':'상품별 발주·배송비를 합산합니다. 판매자 승인 후 분할·통합 PG 화면에서 여러 주문을 함께 결제할 수 있습니다.'}
        if op=='cartPreview':return preview
        require(d.get('signature')==signature and d.get('confirmed') is True,'금액·조건을 다시 계산하고 일괄 발주에 동의하세요.')
        result=[]
        import trade
        for prepared_item in prepared:
            body=prepared_item['body']
            if policy(db,org)['enabled']:r=create_request(db,member,org,body);kind='request'
            else:r=trade.transact(db,member,'order',{'org':org,**body});kind='order'
            result.append({kind:r['id'],'sku':body['sku'],'amount':prepared_item['amount']})
        event(db,org,org,member,'CART_PLACED',{'amount':total,'items':result})
        return {'mode':'APPROVAL' if policy(db,org)['enabled'] else 'ORDERS','amount':total,'items':result,'안내':'내부 결재 요청을 생성했습니다.' if policy(db,org)['enabled'] else '상품별 발주를 생성했습니다. 판매자 승인 후 주문별로 결제하세요.'}
    if op == 'workflowDashboard': return dashboard(db, member, org, role)
    if op == 'approvalPolicy':
        allow()
        db.execute('INSERT OR REPLACE INTO approval_policy VALUES(?,?,?,?)',
            (org, num(d, 'enabled', 0, 1), num(d, 'finance_above', 0, 10**12), num(d, 'allow_self', 0, 1)))
        event(db, org, org, member, 'APPROVAL_POLICY_CHANGED', policy(db, org))
    elif op == 'purchaseRequest':
        allow('BUY'); return create_request(db, member, org, d)
    elif op == 'reviewPurchase':
        allow('APPROVER', 'FINANCE')
        request = first(db, "SELECT * FROM approval_request WHERE id=? AND org=? AND state='PENDING'", (field(d, 'id'), org))
        p = policy(db, org)
        require(p['allow_self'] or request['member'] != member, '본인 요청은 다른 결재 담당자가 승인해야 합니다.')
        require(role in ('ADMIN', 'FINANCE') or request['amount'] < p['finance_above'], '이 금액은 정산 담당자 또는 업체 관리자의 결재가 필요합니다.')
        decision = field(d, 'decision'); require(decision in ('APPROVED', 'REJECTED'), '승인 또는 반려를 선택하세요.')
        reason = field(d, 'reason')
        db.execute('UPDATE approval_request SET state=?,reviewer=?,reason=? WHERE id=?', (decision, member, reason, request['id']))
        event(db, org, request['id'], member, decision, {'reason': reason})
        ops.notify(db, org, request['id'], '구매 결재 결과가 등록됐습니다.')
    elif op == 'placeApprovedOrder':
        allow('BUY')
        request = first(db, "SELECT * FROM approval_request WHERE id=? AND org=? AND state='APPROVED'", (field(d, 'id'), org))
        import trade
        return trade.transact(db, member, 'order', {**json.loads(request['payload']), 'org': org, 'approval': request['id']})
    elif op in ('staffUpdate', 'revokeStaff', 'reviewJoin'):
        allow()
        target = num(d, 'member') if op != 'reviewJoin' else first(db, "SELECT member FROM org_join WHERE id=? AND org=? AND state='PENDING'", (field(d, 'id'), org))[0]
        if op == 'reviewJoin':
            require(d.get('decision') in ('APPROVED','REJECTED'), '승인 또는 반려를 선택하세요.')
            if '_siteAdmin' in d: require(num(d,'member') == target, '참여 요청 회원이 일치하지 않습니다.')
        if op == 'reviewJoin' and d.get('decision') == 'REJECTED':
            db.execute("UPDATE org_join SET state='REJECTED' WHERE id=?", (d['id'],))
        else:
            new_role = field(d, 'role') if op != 'revokeStaff' else None
            require(new_role is None or new_role in ('ADMIN', 'BUY', 'SELL', 'STORE', 'FINANCE', 'APPROVER'), '담당 직무를 확인하세요.')
            old = db.execute('SELECT role FROM staff WHERE org=? AND member=?', (org, target)).fetchone()
            if old and old[0] == 'ADMIN' and new_role != 'ADMIN':
                require(first(db, "SELECT count(*) FROM staff WHERE org=? AND role='ADMIN'", (org,))[0] > 1, '마지막 업체 관리자는 해제할 수 없습니다.')
            if op == 'revokeStaff':
                require(old is not None, '소속 담당자를 선택하세요.'); db.execute('DELETE FROM staff WHERE org=? AND member=?', (org, target))
            else:
                # The HTTP controller checks that this is an active site member.
                if old: db.execute('UPDATE staff SET role=? WHERE org=? AND member=?', (new_role, org, target))
                else: db.execute('INSERT INTO staff VALUES(?,?,?)', (org, target, new_role))
                if op == 'reviewJoin': db.execute("UPDATE org_join SET state='APPROVED',role=? WHERE id=?", (new_role, d['id']))
        event(db, org, str(target), member, op, {'role': d.get('role', '')})
        ops.notify(db, org, str(target), '업체 담당자 구성이 변경됐습니다.')
    elif op == 'orgProfile':
        allow(); number = str(d.get('business_no', '')).replace('-', '')
        require(not number or bool(re.fullmatch(r'\d{10}', number)), '사업자번호는 숫자 10자리로 입력하세요.')
        db.execute("INSERT OR REPLACE INTO org_profile VALUES(?,?,?,?,'SUBMITTED')", (org, number, ops.optional(d, 'contact', 200), ops.optional(d, 'address', 500)))
        event(db, org, org, member, 'PROFILE_SUBMITTED', {'state': 'SUBMITTED'})
    elif op == 'verifyOrg':
        require(d.get('_siteAdmin') is True, '사이트 관리자만 업체 증빙 검토를 완료할 수 있습니다.')
        state = field(d, 'state'); require(state in ('VERIFIED', 'REJECTED'), '검토 결과를 확인하세요.')
        target = field(d, 'targetOrg'); require(db.execute('UPDATE org_profile SET state=? WHERE org=?', (state, target)).rowcount == 1, '제출된 업체 정보가 없습니다.')
        event(db, target, target, member, 'PROFILE_REVIEWED', {'state': state, 'reason': field(d, 'reason')})
    elif op == 'settlementPolicy':
        allow()
        db.execute('INSERT OR REPLACE INTO settlement_policy VALUES(?,?,?,?,?)', (org, num(d, 'platform_bps', 0, 10000), num(d, 'pg_bps', 0, 10000), num(d, 'insurance', 0), num(d, 'other', 0)))
        require(num(d, 'platform_bps', 0, 10000) + num(d, 'pg_bps', 0, 10000) <= 10000, '수수료 합계를 확인하세요.')
        event(db, org, org, member, 'COST_POLICY_CHANGED', {'reason': field(d, 'reason')})
    elif op == 'payoutProfile':
        allow(); target = field(d, 'seller_ref')
        require(bool(re.fullmatch(r'[A-Za-z0-9_-]{1,100}', target)), '지급대행 셀러 식별자를 확인하세요.')
        db.execute("INSERT OR REPLACE INTO payout_profile VALUES(?,?,'UNVERIFIED')", (org, target))
    elif op == 'payoutApprove':
        require(d.get('_siteAdmin') is True, '지급 요청은 사이트 관리자가 승인합니다.')
        p = first(db, "SELECT p.*,s.ord FROM payout p JOIN settlement_statement s ON s.id=p.statement JOIN orders o ON o.id=s.ord WHERE p.id=? AND (o.buyer=? OR o.seller=?) AND p.state='DRAFT'", (field(d, 'id'), org, org))
        order = first(db, 'SELECT * FROM orders WHERE id=?', (p['ord'],))
        require(order['state'] == 'SETTLED' and not blocked(db, order['id']) and not db.execute("SELECT 1 FROM claim WHERE ord=? AND state='OPEN'", (order['id'],)).fetchone(), '정산과 거래 문제 처리를 먼저 완료하세요.')
        import trade_payments
        import trade_checkout
        pg = trade_payments.latest(db, order['id']) or trade_checkout.summary(db,order['id'])
        require(pg and pg['captured'] and pg['state'] not in ('CONFIRMING', 'REFUNDING', 'REVIEW'), 'PG 결제·환불 내역을 먼저 확인하세요.')
        profile = first(db, 'SELECT * FROM payout_profile WHERE org=?', (p['seller'],))
        db.execute("UPDATE payout SET state='QUEUED',seller_ref=?,updated=? WHERE id=?", (profile['seller_ref'], ops.now(), p['id']))
        event(db, org, p['id'], member, 'PAYOUT_QUEUED', {'amount': p['amount']})
    elif op == 'payoutReconcile':
        require(d.get('_siteAdmin') is True, '사이트 관리자만 지급 결과를 대조합니다.')
        p = first(db, "SELECT p.* FROM payout p JOIN settlement_statement s ON s.id=p.statement JOIN orders o ON o.id=s.ord WHERE p.id=? AND (o.buyer=? OR o.seller=?) AND p.state='REVIEW'", (field(d, 'id'), org, org))
        db.execute("UPDATE payout SET external_ref=?,state='CHECKING',updated=? WHERE id=?", (field(d, 'external_ref'), ops.now(), p['id']))
    elif op == 'deliveryRegister':
        allow('STORE'); shipment = first(db, 'SELECT s.* FROM shipment s JOIN orders o ON o.id=s.ord WHERE s.id=? AND o.seller=?', (field(d, 'shipment'), org))
        key = code('DEL')
        old = db.execute('SELECT id FROM delivery WHERE shipment=?', (shipment['id'],)).fetchone()
        if old: key = old[0]
        db.execute("INSERT OR REPLACE INTO delivery VALUES(?,?,?,?,'READY',?)", (key, shipment['id'], field(d, 'carrier'), field(d, 'tracking'), ops.now()))
        event(db, org, shipment['ord'], member, 'TRACKING_REGISTERED', {'delivery': key})
        return {'id': key}
    elif op == 'deliveryEvent':
        allow('STORE'); delivery = first(db, 'SELECT d.*,s.ord FROM delivery d JOIN shipment s ON s.id=d.shipment JOIN orders o ON o.id=s.ord WHERE d.id=? AND o.seller=?', (field(d, 'id'), org))
        status = field(d, 'status'); require(status in ('READY', 'IN_TRANSIT', 'DELIVERED', 'EXCEPTION'), '배송 상태를 확인하세요.')
        occurred = ops.now()
        db.execute('INSERT INTO delivery_event VALUES(?,?,?,?,?)', (code('DE'), delivery['id'], status, field(d, 'description'), occurred))
        db.execute('UPDATE delivery SET state=?,updated=? WHERE id=?', (status, occurred, delivery['id']))
        order = first(db, 'SELECT buyer FROM orders WHERE id=?', (delivery['ord'],))
        ops.notify(db, order['buyer'], delivery['ord'], '배송 상태가 갱신됐습니다. 도착 수량은 별도로 검수하세요.')
    elif op in ('evidenceUpload', 'evidenceDownload'):
        if op == 'evidenceDownload':
            item = first(db, 'SELECT e.* FROM evidence e JOIN orders o ON o.id=e.ord WHERE e.id=? AND (o.buyer=? OR o.seller=?)', (field(d, 'id'), org, org))
            return {'name': item['name'], 'mime': item['mime'], 'content': base64.b64encode(item['content']).decode()}
        allow('BUY', 'SELL', 'STORE', 'FINANCE')
        order = first(db, 'SELECT id FROM orders WHERE id=? AND (buyer=? OR seller=?)', (field(d, 'id'), org, org))
        raw = base64.b64decode(d.get('content', ''), validate=True)
        require(0 < len(raw) <= 5_000_000, '증빙 파일은 5MB 이하로 접수하세요.')
        mime = 'image/png' if raw.startswith(b'\x89PNG\r\n\x1a\n') else 'image/jpeg' if raw.startswith(b'\xff\xd8\xff') else 'application/pdf' if raw.startswith(b'%PDF-') else ''
        require(mime, '증빙은 PNG·JPEG·PDF 파일로 접수하세요.')
        name = Path(field(d, 'name').replace('\\', '/')).name
        digest = hashlib.sha256(raw).hexdigest()
        old = db.execute('SELECT id FROM evidence WHERE org=? AND ord=? AND digest=?', (org, order['id'], digest)).fetchone()
        if old: return {'id': old[0], 'duplicate': True}
        key = code('PROOF')
        db.execute('INSERT INTO evidence VALUES(?,?,?,?,?,?,?,?,?)', (key, org, order['id'], field(d, 'kind'), name, mime, raw, digest, ops.now()))
        event(db, org, order['id'], member, 'EVIDENCE_RECEIVED', {'id': key})
        return {'id': key}
    elif op == 'openDispute':
        allow('BUY', 'SELL', 'FINANCE')
        order = first(db, 'SELECT * FROM orders WHERE id=? AND (buyer=? OR seller=?)', (field(d, 'id'), org, org))
        require(not blocked(db, order['id']), '열린 분쟁 협의를 먼저 처리하세요.')
        key = code('DISPUTE')
        db.execute("INSERT INTO dispute VALUES(?,?,?,?,?,?,'OPEN',?)", (key, order['id'], org, member, field(d, 'reason'), '', ops.now()))
        for target in (order['buyer'], order['seller']): ops.notify(db, target, key, '거래 분쟁 협의가 등록되어 다음 처리가 보류됐습니다.')
        return {'id': key}
    elif op in ('proposeDispute', 'acceptDispute'):
        allow('BUY', 'SELL', 'FINANCE')
        dispute = first(db, 'SELECT d.*,o.buyer,o.seller FROM dispute d JOIN orders o ON o.id=d.ord WHERE d.id=? AND (o.buyer=? OR o.seller=?)', (field(d, 'id'), org, org))
        if op == 'proposeDispute':
            require(dispute['state'] in ('OPEN', 'PROPOSED'), '열린 분쟁을 선택하세요.')
            body = json.dumps({'org': org, 'resolution': field(d, 'resolution')}, ensure_ascii=False)
            db.execute("UPDATE dispute SET proposal=?,state='PROPOSED' WHERE id=?", (body, dispute['id']))
        else:
            require(dispute['state'] == 'PROPOSED', '상대 업체의 합의 제안을 먼저 확인하세요.')
            proposal = json.loads(dispute['proposal']); require(proposal['org'] != org, '상대 업체가 합의 내용을 확인해야 합니다.')
            db.execute("UPDATE dispute SET state='AGREED' WHERE id=?", (dispute['id'],))
        event(db, org, dispute['ord'], member, op, {'dispute': dispute['id']})
        ops.notify(db, dispute['seller'] if org == dispute['buyer'] else dispute['buyer'], dispute['id'], '분쟁 협의 내용이 갱신됐습니다.')
    elif op in ('scan', 'barcodeLabel', 'lotTrace'):
        return inventory_lookup(db, org, role, op, d)
    elif op in ('mealBatch', 'mealPurchases'):
        allow('BUY'); return meal_operation(db, member, org, op, d)
    elif op == 'documentMap':
        allow('FINANCE', 'BUY'); return map_document(db, member, org, d)
    elif op == 'cancelPledge':
        allow('BUY'); campaign = first(db, "SELECT * FROM campaign WHERE id=? AND state='OPEN'", (field(d, 'id'),))
        previous = db.execute('SELECT * FROM campaign_order WHERE campaign=? AND buyer=?', (campaign['id'], org)).fetchone()
        if previous and previous['ord']:
            db.execute("INSERT OR IGNORE INTO cancel_queue VALUES(?,?,?,'PENDING',?)", (previous['ord'], org, '예약 참여 취소', ops.now()))
        if previous and previous['request']:
            db.execute("UPDATE approval_request SET state='CANCELLED' WHERE id=? AND state IN ('PENDING','APPROVED')", (previous['request'],))
        db.execute('DELETE FROM pledge WHERE campaign=? AND buyer=?', (campaign['id'], org))
        event(db, org, campaign['id'], member, 'PLEDGE_CANCELLED', {})
    elif op == 'campaignTerms':
        allow('SELL'); campaign = first(db, "SELECT * FROM campaign WHERE id=? AND seller=? AND state='OPEN'", (field(d, 'id'), org))
        require(not db.execute('SELECT 1 FROM pledge WHERE campaign=?',(campaign['id'],)).fetchone(), '예약 참여 후에는 모집 조건을 변경할 수 없습니다.')
        prepay=num(d,'prepay',0,1)
        db.execute('INSERT OR REPLACE INTO campaign_terms VALUES(?,?,?,?)', (campaign['id'], prepay, field(d, 'cancel_terms'), ''))
        if d.get('percent'):
            require(prepay==1,'분할결제 모집은 선결제를 사용하세요.')
            percent=num(d,'percent',1,99);dep=day(d,'deposit_due');bal=day(d,'balance_due')
            require(date.today().isoformat()<=dep<=campaign['deadline']<=bal<=campaign['delivery'],'계약금 기한·모집 마감·잔금 기한·출하일 순서를 확인하세요.')
            db.execute('INSERT OR REPLACE INTO campaign_installment VALUES(?,?,?,?)',(campaign['id'],percent,dep,bal))
        else:db.execute('DELETE FROM campaign_installment WHERE campaign=?',(campaign['id'],))
    else: return None
    return {'처리': '완료'}


def inventory_lookup(db, org, role, op, d):
    token = field(d, 'barcode').strip()
    if token.startswith('SNF1|'):
        parts = token.split('|'); require(len(parts) == 3 and parts[1] in ('SKU', 'LOT', 'WH'), 'SmartNF 라벨 형식을 확인하세요.'); token = parts[2]
    products = rows(db, 'SELECT s.* FROM sku s JOIN catalog_terms t ON t.sku=s.id WHERE (s.id=? OR s.barcode=?) AND (t.active=1 OR s.seller=?)', (token, token, org))
    lot = db.execute('SELECT l.*,s.seller,s.name,s.unit,s.pack FROM lot l JOIN sku s ON s.id=l.sku WHERE l.id=? AND (s.seller=? OR EXISTS(SELECT 1 FROM stock x WHERE x.lot=l.id AND x.org=?))', (token, org, org)).fetchone()
    place = db.execute('SELECT * FROM place WHERE id=? AND org=?', (token, org)).fetchone()
    if op == 'scan':
        require(products or lot or place, '상품 바코드 또는 소속 창고·로트 라벨을 확인하세요.')
        return {'상품 후보': products, '로트': dict(lot) if lot else None, '창고': dict(place) if place else None,
            '재고': rows(db, 'SELECT s.*,l.sku,l.expires FROM stock s JOIN lot l ON l.id=s.lot WHERE s.org=? AND (s.lot=? OR l.sku IN (SELECT id FROM sku WHERE id=? OR barcode=?) OR s.place=?)', (org, token, token, token, token))}
    if op == 'lotTrace':
        require(lot is not None, '소속 업체에서 추적할 수 있는 로트를 선택하세요.')
        deliveries = rows(db, 'SELECT s.*,o.buyer,o.seller,t.name FROM shipment s JOIN orders o ON o.id=s.ord JOIN order_terms t ON t.id=o.id WHERE s.lot=? AND (o.buyer=? OR o.seller=?)', (token, org, org))
        return {'로트': dict(lot), '내 재고 이동': rows(db, 'SELECT * FROM movement WHERE lot=? AND org=? ORDER BY day,id', (token, org)), '연결 납품': deliveries}
    require(role in ('ADMIN', 'STORE'), '라벨 출력은 창고 담당자 권한이 필요합니다.')
    require(len(products) <= 1, '여러 공급자가 같은 바코드를 사용합니다. 상품 관리번호를 선택하세요.')
    record = dict(lot) if lot else dict(place) if place else products[0] if products else None
    require(record is not None, '출력할 상품·로트·창고를 선택하세요.')
    if products and not lot and not place:
        require(record['seller'] == org or db.execute('SELECT 1 FROM stock s JOIN lot l ON l.id=s.lot WHERE l.sku=? AND s.org=?', (record['id'], org)).fetchone(), '소속 업체 상품·재고 라벨만 출력할 수 있습니다.')
    from barcode import Code128
    from barcode.writer import SVGWriter
    raw = Code128(record['id'], writer=SVGWriter()).render({'module_height': 12, 'font_size': 8, 'quiet_zone': 3})
    return {'id': record['id'], 'name': record['name'], '소비기한': record.get('expires', ''), 'svg': base64.b64encode(raw).decode()}


def meal_operation(db, member, org, op, d):
    if op == 'mealPurchases':
        batch = first(db, "SELECT * FROM meal_batch WHERE id=? AND org=? AND state='DRAFT'", (field(d, 'id'), org))
        generated = []
        for item in json.loads(batch['payload']):
            if not item['packs']: continue
            terms = ops.terms(db, item['sku'])
            request = create_request(db, member, org, dict(sku=item['sku'], packs=item['packs'], delivery=batch['use_day'], region=terms['region']))
            db.execute('INSERT INTO meal_purchase VALUES(?,?,?)', (batch['id'], item['sku'], request['id']))
            generated.append(request)
        db.execute("UPDATE meal_batch SET state='REQUESTED' WHERE id=?", (batch['id'],))
        event(db, org, batch['id'], member, 'MEAL_PURCHASES_CREATED', {'count': len(generated)})
        return {'구매 요청': generated}
    people = num(d, 'people', 1, 1000000); due = day(d, 'delivery')
    require(due >= date.today().isoformat(), '생산·사용일을 확인하세요.')
    items = d.get('items'); require(isinstance(items, list) and 1 <= len(items) <= 200, '상품으로 매핑한 식단 재료를 1~200개 입력하세요.')
    totals = {}
    factors = {'g': ('g', 1), 'kg': ('g', 1000), 'ml': ('ml', 1), 'l': ('ml', 1000), 'ea': ('ea', 1)}
    for item in items:
        sid = field(item, 'sku'); unit = field(item, 'unit').lower(); require(unit in factors, 'g·kg·ml·L·ea 단위를 사용하세요.')
        amount = Decimal(str(item.get('perPerson', '')))
        require(amount.is_finite() and 0 < amount <= 10**8, '1인 필요량을 확인하세요.')
        sku = first(db, 'SELECT * FROM sku WHERE id=?', (sid,)); require(factors[unit][0] == sku['unit'], '상품과 식단 재료의 단위가 다릅니다. g와 ml는 자동 환산하지 않습니다.')
        totals[sid] = totals.get(sid, Decimal(0)) + amount * factors[unit][1] * people
    result = []
    for sid, amount in totals.items():
        sku = first(db, 'SELECT * FROM sku WHERE id=?', (sid,)); terms = ops.terms(db, sid)
        needed = int(amount.to_integral_value(rounding=ROUND_CEILING)); require(needed <= 10**8, '총 필요량 범위를 확인하세요.')
        available = first(db, 'SELECT COALESCE(sum(s.qty),0) FROM stock s JOIN lot l ON l.id=s.lot WHERE s.org=? AND l.sku=? AND l.blocked=0 AND l.expires>=?', (org, sid, due))[0]
        shortage = max(0, needed-available)
        packs = max(terms['min_packs'], (shortage+sku['pack']-1)//sku['pack']) if shortage else 0
        result.append(dict(sku=sid, name=sku['name'], unit=sku['unit'], needed=needed, stock=available, shortage=shortage, packs=packs, amount=packs*sku['price']+(terms['shipping'] if packs else 0)))
    key = code('MEAL')
    db.execute("INSERT INTO meal_batch VALUES(?,?,?,?,?,?,'DRAFT',?)", (key, org, member, due, people, json.dumps(result, ensure_ascii=False), ops.now()))
    event(db, org, key, member, 'MEAL_REQUIREMENTS_CALCULATED', {'people': people, 'items': len(result)})
    return {'id': key, '소요량': result, '안내': '현재 재고 기준 계산입니다. 실제 사용·입고 시 가용량을 다시 확인하세요.'}


def product_proposals(catalog, document_rows):
    """Read-only suggestions. Fuzzy names are never automatically assigned."""
    from documents import normalize_name
    from difflib import SequenceMatcher
    import re
    size_pattern=r'(\d+(?:\.\d+)?)\s*(kg|g|ml|l)(?![a-z])'
    def spec(name):
        match=re.search(size_pattern,normalize_name(name))
        if not match:return None
        unit=match[2];return (float(match[1])*(1000 if unit in ('kg','l') else 1),'g' if unit in ('g','kg') else 'ml')
    def base_name(name):return re.sub(size_pattern,'',normalize_name(name))
    proposed=[]
    for i,row in enumerate(document_rows):
        name=normalize_name(row.get('item',''));supplier=normalize_name(row.get('mappedSupplier') or row.get('supplier',''));size=spec(row.get('item',''))
        candidates=[]
        for s in catalog:
            canonical=normalize_name(s['name']);same_name=bool(name) and name==canonical
            same_supplier=bool(supplier) and supplier==normalize_name(s['supplierName'])
            ratio=SequenceMatcher(None,name,canonical).ratio() if name else 0
            unit=str(s['unit']).lower();pack=(float(s['pack'])*(1000 if unit in ('kg','l') else 1),'g' if unit in ('kg','g') else 'ml' if unit in ('l','ml') else unit)
            spec_match=size is not None and size==pack
            # A short catalog name plus its explicit pack can explain a longer
            # document name. This expands manual choices, never the auto-link rule.
            name_spec_match=bool(not same_name and same_supplier and spec_match and base_name(name) and base_name(name)==base_name(canonical)
                                 and len(re.findall(size_pattern,name))==1 and len(re.findall(size_pattern,canonical))<=1
                                 and (spec(canonical) is None or spec(canonical)==pack))
            if not (s['id']==row.get('sku') or same_name or (same_supplier and ratio>=.55) or name_spec_match):continue
            candidates.append({'id':s['id'],'name':s['name'],'nameMatches':same_name,'nameSpecMatches':name_spec_match,'supplier':s['supplierName'],'supplierMatches':same_supplier,'active':bool(s.get('active',True)),'pack':s['pack'],'unit':s['unit'],'price':s['price'],'specMatches':spec_match,'score':round(ratio,3)})
        candidates.sort(key=lambda s:(not s['nameMatches'],not s['supplierMatches'],not s['nameSpecMatches'],not s['specMatches'],-s['score'],s['id']))
        exact=[s for s in candidates if s['nameMatches'] and s['supplierMatches'] and s['active']]
        safe=len(exact)==1 and exact[0]['specMatches'] and row.get('quantityUnit') in ('pack','포장')
        mismatch=any(s['id']==row.get('sku') and not s['nameMatches'] for s in candidates)
        match='NAME_REVIEW' if mismatch or (not exact and any(s['nameSpecMatches'] for s in candidates)) else 'EXACT' if len(exact)==1 else 'SUPPLIER_REVIEW' if candidates else 'NO_MATCH'
        reason='상품명·공급업체·포장 규격이 유일하게 일치해 연결했습니다. 원본과 수량·금액을 확인하세요.' if safe else '비슷한 상품 후보입니다. 원본의 상품명·업체·규격을 비교한 뒤 선택하세요.' if candidates else '등록 상품 후보가 없습니다. 상품명을 확인하거나 매입처·상품에서 등록하세요.'
        proposed.append({'index':i+1,'row':row,'match':match,'autoLink':exact[0]['id'] if safe else None,'reason':reason,'candidates':candidates[:20]})
    return proposed


def map_document(db, member, org, d):
    import os
    from documents import handle, clean_rows
    doc = handle(Path(os.getenv('SMARTNF_DOCUMENT_DIR', 'data/business-documents')), member, 'get', {'id': field(d, 'doc')})
    require(doc['state'] == 'REVIEW' and num(d, 'version') == doc['version'], '최신 검수 중인 문서를 선택하세요.')
    catalog = rows(db, 'SELECT s.*,o.name supplierName FROM sku s JOIN org o ON o.id=s.seller')
    for s in catalog:s['active']=bool(ops.terms(db,s['id'])['active'])
    incoming=clean_rows(d['rows']) if 'rows' in d else (doc.get('draft') or {}).get('rows',doc['rows'])
    return {'doc':doc['id'],'version':doc['version'],'품목 제안':product_proposals(catalog,incoming),'안내':'후보는 자동 표시됩니다. 불확실한 상품만 선택하고 원본·수량·금액 확인 후 승인하세요.'}


def campaign_closed(db, key, create_order):
    campaign = first(db, "SELECT * FROM campaign WHERE id=? AND state='OPEN'", (key,))
    terms = db.execute('SELECT * FROM campaign_terms WHERE id=?', (key,)).fetchone()
    prepaid = bool(terms and terms['prepay'])
    pledges = rows(db, 'SELECT * FROM pledge WHERE campaign=?', (key,))
    total = sum(p['qty'] for p in pledges)
    if prepaid:
        require(not db.execute("SELECT 1 FROM campaign_order co JOIN checkout_allocation a ON a.ord=co.ord JOIN checkout c ON c.id=a.checkout WHERE co.campaign=? AND c.state IN ('CONFIRMING','REFUNDING','REVIEW')",(key,)).fetchone(),'선결제 PG 결과를 먼저 재조회한 뒤 모집을 마감하세요.')
        total = first(db, "SELECT COALESCE(sum(p.qty),0) FROM pledge p JOIN campaign_order c ON c.campaign=p.campaign AND c.buyer=p.buyer JOIN orders o ON o.id=c.ord WHERE p.campaign=? AND (o.state='PAID' OR (o.state IN ('DEPOSIT_PAID','CHECKOUT_PENDING') AND EXISTS(SELECT 1 FROM payment_plan pp JOIN checkout_order_state cs ON cs.ord=pp.ord WHERE pp.ord=o.id AND pp.accepted=1 AND cs.captured>0 AND cs.refunded=0 AND cs.cancel_requested=0)))", (key,))[0]
    require(total >= campaign['target'] or date.today().isoformat() >= campaign['deadline'], '마감일까지 모집 중입니다.')
    success = total >= campaign['target']; orders, requests = [], []
    sku = first(db, 'SELECT * FROM sku WHERE id=?', (campaign['sku'],))
    for pledge in pledges:
        previous = db.execute('SELECT * FROM campaign_order WHERE campaign=? AND buyer=?', (key, pledge['buyer'])).fetchone()
        if previous:
            if not success and previous['request']:
                db.execute("UPDATE approval_request SET state='CANCELLED' WHERE id=? AND state IN ('PENDING','APPROVED')",(previous['request'],))
            if not success and previous['ord']:
                db.execute("INSERT OR IGNORE INTO cancel_queue VALUES(?,?,?,'PENDING',?)", (previous['ord'], pledge['buyer'], '공동구매 목표 미달', ops.now()))
            if previous['ord']: orders.append(previous['ord'])
            if previous['request']: requests.append(previous['request'])
            ops.notify(db, pledge['buyer'], key, '공동구매 모집이 확정됐습니다.' if success else '공동구매 목표 미달로 종료됐습니다. 선결제 건은 취소 확인 중입니다.')
            continue
        if success and not prepaid:
            body = dict(sku=sku['id'], packs=pledge['qty'], delivery=campaign['delivery'], region=ops.terms(db, sku['id'])['region'])
            actor = db.execute('SELECT member FROM pledge_actor WHERE campaign=? AND buyer=?', (key, pledge['buyer'])).fetchone()
            if not actor: actor = first(db, "SELECT member FROM staff WHERE org=? AND role='ADMIN' ORDER BY member LIMIT 1", (pledge['buyer'],))
            if policy(db, pledge['buyer'])['enabled']:
                request = create_request(db, actor[0], pledge['buyer'], body)['id']; requests.append(request); oid = None
            else:
                oid = create_order(db, pledge['buyer'], sku, pledge['qty']*sku['pack'], sku['price'], campaign['delivery'], body['region']); orders.append(oid); request = None
            db.execute('INSERT INTO campaign_order VALUES(?,?,?,?)', (key, pledge['buyer'], oid, request))
        ops.notify(db, pledge['buyer'], key, '공동구매 모집이 확정됐습니다.' if success else '공동구매 목표 미달로 종료됐습니다. 선결제 건은 취소 대상으로 등록됐습니다.')
    db.execute('UPDATE campaign SET state=? WHERE id=?', ('CONFIRMED' if success else 'UNMET', key))
    if terms: db.execute('UPDATE campaign_terms SET closed=? WHERE id=?', (ops.now(), key))
    event(db, campaign['seller'], key, 0, 'CAMPAIGN_CLOSED', {'success': success, 'countedPacks': total})
    return {'처리': '완료', '생성 발주': orders, '생성 구매 요청': requests, '목표 달성': success}


def after_pledge(db, member, org, d, create_order):
    campaign = first(db, 'SELECT * FROM campaign WHERE id=?', (d['id'],))
    db.execute('INSERT OR REPLACE INTO pledge_actor VALUES(?,?,?)', (campaign['id'], org, member))
    terms = db.execute('SELECT * FROM campaign_terms WHERE id=?', (campaign['id'],)).fetchone()
    if not terms or not terms['prepay']: return
    require(d.get('agree_prepay') in (True, 1, '1'), '게시된 선결제 비율·기한과 목표 미달 시 전액 환불 조건에 동의하세요.')
    previous = db.execute('SELECT * FROM campaign_order WHERE campaign=? AND buyer=?', (campaign['id'], org)).fetchone()
    if previous:
        previous_order=db.execute('SELECT state FROM orders WHERE id=?',(previous['ord'],)).fetchone() if previous['ord'] else None
        previous_request=db.execute('SELECT state FROM approval_request WHERE id=?',(previous['request'],)).fetchone() if previous['request'] else None
        require((previous_order and previous_order[0]=='CANCELLED') or (not previous_order and previous_request and previous_request[0]=='CANCELLED'), '선결제 예약의 취소·환불 완료 후 다시 등록하세요.')
        db.execute('DELETE FROM campaign_order WHERE campaign=? AND buyer=?',(campaign['id'],org))
    sku = first(db, 'SELECT * FROM sku WHERE id=?', (campaign['sku'],)); packs = num(d, 'qty')
    body = dict(sku=sku['id'], packs=packs, delivery=campaign['delivery'], region=ops.terms(db, sku['id'])['region'])
    request = None; oid = None
    if policy(db, org)['enabled']: request = create_request(db, member, org, body)['id']
    else: oid = create_order(db, org, sku, packs*sku['pack'], sku['price'], campaign['delivery'], body['region'])
    db.execute('INSERT INTO campaign_order VALUES(?,?,?,?)', (campaign['id'], org, oid, request))
    if oid:
        import trade_checkout
        trade_checkout.campaign_plan(db,oid,campaign['id'],member)
    event(db, org, campaign['id'], member, 'PREPAY_TERMS_ACCEPTED', {'terms': terms['cancel_terms'], 'packs': packs, 'prepayPercent': 100})
