"""Company-scoped targets and delivery feedback for the trading workspace."""
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from math import ceil

from trade_common import day, field, first, num, require, rows
import trade_operations as ops

SCHEMA = """
CREATE TABLE IF NOT EXISTS partner_goal(org TEXT, counterparty TEXT, period_kind TEXT, period_start TEXT, side TEXT, amount INTEGER NOT NULL, PRIMARY KEY(org,counterparty,period_kind,period_start,side));
CREATE TABLE IF NOT EXISTS order_freshness(ord TEXT PRIMARY KEY, min_days INTEGER NOT NULL, agreed INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_inspection(ord TEXT PRIMARY KEY, quality_ok INTEGER, product_ok INTEGER, spec_ok INTEGER);
CREATE TABLE IF NOT EXISTS order_review(ord TEXT PRIMARY KEY, quality INTEGER NOT NULL, freshness INTEGER NOT NULL, delivery INTEGER NOT NULL, accuracy INTEGER NOT NULL, response INTEGER NOT NULL, resolution INTEGER NOT NULL, issue TEXT NOT NULL, opinion TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_review_reply(ord TEXT PRIMARY KEY, reply TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claim_deadline(claim_id TEXT PRIMARY KEY, due_day TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claim_completion(claim_id TEXT PRIMARY KEY, completed_at TEXT NOT NULL);
"""

RATINGS = ('quality', 'freshness', 'delivery', 'accuracy', 'response', 'resolution')
ISSUES = ('NONE', 'QUALITY', 'FRESHNESS', 'DELIVERY', 'ACCURACY', 'RESPONSE', 'RESOLUTION', 'OTHER')
READ_ROLES = ('ADMIN', 'BUY', 'SELL', 'FINANCE', 'STORE')
KST = timezone(timedelta(hours=9))
PAGE_SIZE = 20


def period(d):
    kind = field(d, 'period')
    start = date.fromisoformat(day(d, 'periodStart'))
    require(kind in ('MONTH', 'QUARTER') and start.day == 1
            and (kind == 'MONTH' or start.month in (1, 4, 7, 10))
            and 1901 <= start.year <= 9999, '월 또는 분기의 시작일을 확인하세요.')
    return kind, start


def bounds(start, months, offset=0):
    year, month = divmod(start.year * 12 + start.month - 1 + offset * months, 12)
    first_day = date(year, month + 1, 1)
    last_month = month + months
    return first_day.isoformat(), date(year, last_month, monthrange(year, last_month)[1]).isoformat()


def partner_options(db, org):
    return rows(db, '''SELECT company.id,company.name FROM org company WHERE company.id<>? AND (
        EXISTS (SELECT 1 FROM partner p WHERE p.owner=? AND p.partner=company.id)
        OR EXISTS (SELECT 1 FROM orders o WHERE (o.buyer=? AND o.seller=company.id)
                                             OR (o.seller=? AND o.buyer=company.id)))
        ORDER BY company.name,company.id''', (org, org, org, org))


def completed(order):
    return (
        order['state'] in ('RECEIVED', 'SETTLED') or
        order['state'] in ('PARTIAL', 'PARTIAL_SHIPPED') and order['receipt_closed']
    ) and (order['received'] > 0 or order['received_total'] > 0)


def order_records(db, org):
    return rows(db, """SELECT o.id,o.buyer,o.seller,o.sku,o.qty,o.received,o.state,
        t.name,t.due_day,t.receipt_closed,t.created,b.name AS buyer_name,s.name AS seller_name,
        (SELECT COALESCE(SUM(m.qty),0) FROM movement m
            WHERE m.ref=o.id AND m.org=o.buyer AND m.reason='검수 입고') AS received_total,
        (SELECT MAX(m.day) FROM movement m
            WHERE m.ref=o.id AND m.org=o.buyer AND m.reason='검수 입고') AS receipt_day
        FROM orders o JOIN order_terms t ON t.id=o.id
        JOIN org b ON b.id=o.buyer JOIN org s ON s.id=o.seller
        WHERE o.buyer=? OR o.seller=? ORDER BY receipt_day DESC,o.id""", (org, org))


def text_input(d, key, required=False):
    value = d.get(key, '')
    require(isinstance(value, str) and len(value.strip()) <= 2000 and
            (not required or bool(value.strip())), '의견 또는 답변을 2,000자 이내로 입력하세요.')
    return value.strip()


def completion_time(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
        return parsed.astimezone(KST) if parsed.tzinfo else None
    except (TypeError, ValueError):
        return None


def observed_day(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def review_status(db, order):
    oid = order['id']
    review = db.execute('SELECT * FROM order_review WHERE ord=?', (oid,)).fetchone()
    reply = db.execute('SELECT reply,created FROM order_review_reply WHERE ord=?', (oid,)).fetchone()
    freshness = db.execute('SELECT min_days,agreed FROM order_freshness WHERE ord=?', (oid,)).fetchone()
    inspection = db.execute('SELECT quality_ok,product_ok,spec_ok FROM order_inspection WHERE ord=?', (oid,)).fetchone()
    return dict(review) if review else None, dict(reply) if reply else None, dict(freshness) if freshness else None, dict(inspection) if inspection else None


def evidence(db, order, status, as_of):
    review, reply, freshness, inspection = status
    oid = order['id']
    claims = rows(db, """SELECT c.kind,c.state,d.due_day,x.completed_at
        FROM claim c LEFT JOIN claim_deadline d ON d.claim_id=c.id
        LEFT JOIN claim_completion x ON x.claim_id=c.id
        WHERE c.ord=? AND c.requester=? AND c.kind IN ('DAMAGE','SHORTAGE','RETURN')""",
        (oid, order['buyer']))
    confirmed = {c['kind'] for c in claims if c['state'] == 'ACCEPT'}
    quality = True if 'DAMAGE' in confirmed else (
        not inspection['quality_ok'] if inspection and inspection['quality_ok'] is not None else None)
    accuracy = False if 'SHORTAGE' in confirmed or order['received_total'] > order['qty'] else None
    if inspection:
        checks = (inspection['product_ok'], inspection['spec_ok'])
        if 0 in checks:
            accuracy = False
        elif accuracy is None and checks == (1, 1) and order['received_total'] == order['qty']:
            accuracy = True
    arrivals = rows(db, """SELECT sh.id,e.occurred FROM shipment sh
        LEFT JOIN delivery dl ON dl.shipment=sh.id
        LEFT JOIN delivery_event e ON e.delivery=dl.id AND e.status='DELIVERED'
        WHERE sh.ord=?""", (oid,))
    delivered = {}
    for row in arrivals:
        happened = completion_time(row['occurred'])
        saved = delivered.setdefault(row['id'], None)
        if happened and (not saved or happened < saved):
            delivered[row['id']] = happened
    due = observed_day(order['due_day'])
    delivery = None
    if due and delivered and all(delivered.values()):
        shipment_quantity = first(db, 'SELECT COALESCE(SUM(qty),0) FROM shipment WHERE ord=?', (oid,))[0]
        delivery = shipment_quantity == order['qty'] and max(delivered.values()).date() <= due
    fresh = None
    if freshness and freshness['agreed'] and order['received_total'] > 0:
        lots = rows(db, """SELECT m.qty,m.day,l.expires FROM movement m LEFT JOIN lot l ON l.id=m.lot
            WHERE m.ref=? AND m.org=? AND m.reason='검수 입고'""", (oid, order['buyer']))
        dates = [(observed_day(r['day']), observed_day(r['expires'])) for r in lots]
        if dates and all(receipt and expiry for receipt, expiry in dates):
            fresh = all((expiry - receipt).days >= freshness['min_days'] for receipt, expiry in dates)
    response = None
    if review and reply:
        sent, answered = completion_time(review['created']), completion_time(reply['created'])
        if sent and answered and answered >= sent:
            response = (answered - sent).total_seconds() / 60
    resolutions = []
    for claim in claims:
        deadline = observed_day(claim['due_day'])
        finished = completion_time(claim['completed_at'])
        if not deadline:
            continue
        if finished:
            resolutions.append(finished.date() <= deadline)
        elif claim['state'] != 'ACCEPT' and deadline < as_of:
            resolutions.append(False)
    return {'quality': quality, 'freshness': fresh, 'delivery': delivery, 'accuracy': accuracy,
            'response': response, 'resolution': resolutions}


def summarize(entries):
    result = {}
    for key in RATINGS:
        scores = [status[0][key] for status, _ in entries if status[0]]
        if key == 'resolution':
            samples = [sample for _, measurements in entries for sample in measurements[key]]
        else:
            samples = [measurements[key] for _, measurements in entries if measurements[key] is not None]
        scale = 1 if key == 'response' else 100
        result[key] = {'value': round(sum(samples) * scale / len(samples), 2) if samples else None,
                       'count': len(samples), 'rating': round(sum(scores) / len(scores), 2) if scores else None,
                       'ratingCount': len(scores)}
    return result


def overview(db, org, role, d, kind, start, counterparty, options):
    side = field(d, 'side')
    require(side in ('BUY', 'SELL'), '구매 또는 판매를 선택하세요.')
    months = 1 if kind == 'MONTH' else 3
    current_start, current_end = bounds(start, months)
    scoped = [o for o in order_records(db, org)
              if o['buyer' if side == 'BUY' else 'seller'] == org]
    other = 'seller' if side == 'BUY' else 'buyer'
    financial = role in ('ADMIN', 'FINANCE', side)
    actuals = {}
    budget = None
    if financial:
        report = ops.report(db, org, {'start': current_start, 'end': current_end, 'side': side})
        budget = report['예산'] if side == 'BUY' and not counterparty else None
        for item in report['내역']:
            other_id = item['거래처번호']
            actuals[other_id] = actuals.get(other_id, 0) + item['검수금액']
    goals = {r['counterparty']: r['amount'] for r in rows(db, '''SELECT counterparty,amount FROM partner_goal
        WHERE org=? AND period_kind=? AND period_start=? AND side=?''', (org, kind, current_start, side))} if financial else {}
    targets = []
    for key, name in [('', '업체 전체'), *((p['id'], p['name']) for p in options)]:
        if not financial or (counterparty and key not in ('', counterparty)):
            continue
        target = goals.get(key)
        actual = actuals.get(key, 0) if key else sum(actuals.values())
        targets.append({'partner': key, 'name': name, 'goal': target, 'actual': actual,
                        'rate': round(actual * 100 / target, 2) if target else None})
    history = [bounds(start, months, offset) for offset in range(-5, 1)]
    entries = {begin: [] for begin, _ in history}
    visible = []
    as_of = datetime.now(KST).date()
    for o in scoped:
        if counterparty and o[other] != counterparty:
            continue
        receipt = o['receipt_day']
        if not receipt or not completed(o):
            continue
        for begin, end in history:
            if begin <= receipt <= end:
                status = review_status(db, o)
                entries[begin].append((status, evidence(db, o, status, as_of)))
                if begin == current_start:
                    visible.append((o, status))
                break
    page = num(d, 'page', 1, 10**8) if 'page' in d else 1
    pages = max(1, ceil(len(visible) / PAGE_SIZE))
    page = min(page, pages)
    feedback = []
    for o, (review, reply, freshness, inspection) in visible[(page - 1) * PAGE_SIZE:page * PAGE_SIZE]:
        feedback.append({'id': o['id'], 'name': o['name'], 'partner': o[other + '_name'],
                         'receiptDay': o['receipt_day'], 'review': review, 'reply': reply, 'inspection': inspection,
                         'freshness': freshness})
    open_orders = []
    for o in scoped:
        if (counterparty and o[other] != counterparty) or not current_start <= o['created'][:10] <= current_end:
            continue
        if o['state'] not in ('REQUESTED', 'APPROVED', 'DEPOSIT_PAID', 'PAID'):
            continue
        term = db.execute('SELECT min_days,agreed FROM order_freshness WHERE ord=?', (o['id'],)).fetchone()
        open_orders.append({'id': o['id'], 'name': o['name'], 'partner': o[other + '_name'],
                            'freshness': dict(term) if term else None})
    return {'start': current_start, 'end': current_end, 'targets': targets, 'budget': budget,
            'partners': options, 'role': role, 'side': side, 'feedback': feedback, 'page': page, 'pages': pages,
            'openOrders': open_orders,
            'trend': [{'start': begin, 'end': end, 'metrics': summarize(entries[begin]),
                       'orders': len(entries[begin]), 'rated': sum(bool(status[0]) for status, _ in entries[begin])}
                      for begin, end in history]}


ACTIONS = ('partnerOverview', 'partnerGoal', 'orderReview', 'orderReviewReply', 'orderInspection', 'orderFreshness')


def operation(db, org, role, op, d):
    if op not in ACTIONS:
        return None
    if op in ('partnerOverview', 'partnerGoal'):
        require(role in READ_ROLES, '거래처 업무 권한을 확인하세요.')
        kind, start = period(d)
        options = partner_options(db, org)
        counterparty = d.get('partner', '')
        require(not counterparty or any(p['id'] == counterparty for p in options), '등록 또는 거래 이력이 있는 거래처를 선택하세요.')
        if op == 'partnerOverview':
            return overview(db, org, role, d, kind, start, counterparty, options)
        side = field(d, 'side')
        require((side == 'BUY' and role in ('ADMIN', 'BUY', 'FINANCE')) or
                (side == 'SELL' and role in ('ADMIN', 'SELL', 'FINANCE')), '목표 등록 권한을 확인하세요.')
        amount = num(d, 'amount', 1, 10**12)
        db.execute('''INSERT INTO partner_goal VALUES(?,?,?,?,?,?)
            ON CONFLICT(org,counterparty,period_kind,period_start,side) DO UPDATE SET amount=excluded.amount''',
                   (org, counterparty, kind, start.isoformat(), side, amount))
        return {'처리': '목표 저장'}
    oid = field(d, 'id')
    order = first(db, """SELECT o.*,t.receipt_closed,
        (SELECT COALESCE(SUM(m.qty),0) FROM movement m
            WHERE m.ref=o.id AND m.org=o.buyer AND m.reason='검수 입고') AS received_total
        FROM orders o JOIN order_terms t ON t.id=o.id WHERE o.id=? AND (o.buyer=? OR o.seller=?)""",
                  (oid, org, org))
    if op == 'orderFreshness':
        require(order['state'] in ('REQUESTED', 'APPROVED', 'DEPOSIT_PAID', 'PAID')
                and not db.execute('SELECT 1 FROM shipment WHERE ord=?', (oid,)).fetchone(),
                '출고 전 주문에서 소비기한 조건을 합의하세요.')
        minimum = num(d, 'minDays', 0, 3650)
        if order['seller'] == org:
            require(role in ('ADMIN', 'SELL'), '공급자 담당자 권한을 확인하세요.')
            require(not db.execute('SELECT 1 FROM order_freshness WHERE ord=? AND agreed=1', (oid,)).fetchone(),
                    '합의가 완료된 소비기한 조건입니다.')
            db.execute('''INSERT INTO order_freshness VALUES(?,?,0)
                ON CONFLICT(ord) DO UPDATE SET min_days=excluded.min_days,agreed=0''', (oid, minimum))
            ops.notify(db, order['buyer'], oid, '최소 잔여 소비기한 조건을 확인하세요.')
        else:
            require(role in ('ADMIN', 'BUY'), '구매자 담당자 권한을 확인하세요.')
            updated = db.execute('UPDATE order_freshness SET agreed=1 WHERE ord=? AND min_days=? AND agreed=0', (oid, minimum))
            require(updated.rowcount == 1, '현재 공급자가 제시한 조건을 다시 확인하세요.')
            ops.notify(db, order['seller'], oid, '최소 잔여 소비기한 조건에 구매자가 동의했습니다.')
        return {'처리': '소비기한 조건 저장'}
    require(completed(order), '납품 검수가 완료된 주문을 선택하세요.')
    if op == 'orderInspection':
        require(order['buyer'] == org and role in ('ADMIN', 'STORE'), '구매자 검수 담당자 권한을 확인하세요.')
        checks = tuple(num(d, key, 0, 1) if d.get(key, '') != '' else None
                       for key in ('qualityOk', 'productOk', 'specOk'))
        require(any(v is not None for v in checks), '확인한 검수 항목을 선택하세요.')
        db.execute('''INSERT INTO order_inspection VALUES(?,?,?,?) ON CONFLICT(ord) DO UPDATE SET
            quality_ok=excluded.quality_ok,product_ok=excluded.product_ok,spec_ok=excluded.spec_ok''', (oid, *checks))
        return {'처리': '검수 결과 저장'}
    if op == 'orderReview':
        require(order['buyer'] == org and role in ('ADMIN', 'BUY'), '구매자 담당자 권한을 확인하세요.')
        require(not db.execute('SELECT 1 FROM order_review WHERE ord=?', (oid,)).fetchone(), '이미 평가한 주문입니다.')
        scores = [num(d, key, 1, 5) for key in RATINGS]
        issue = field(d, 'issue')
        require(issue in ISSUES, '문제 유형을 선택하세요.')
        db.execute('INSERT INTO order_review VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (oid, *scores, issue, text_input(d, 'opinion'), ops.now()))
        ops.notify(db, order['seller'], oid, '납품 주문에 고객 평가가 등록됐습니다.')
    else:
        require(order['seller'] == org and role in ('ADMIN', 'SELL'), '공급자 담당자 권한을 확인하세요.')
        first(db, 'SELECT ord FROM order_review WHERE ord=?', (oid,))
        require(not db.execute('SELECT 1 FROM order_review_reply WHERE ord=?', (oid,)).fetchone(), '이미 답변한 주문입니다.')
        db.execute('INSERT INTO order_review_reply VALUES(?,?,?)', (oid, text_input(d, 'reply', required=True), ops.now()))
        ops.notify(db, order['buyer'], oid, '납품 평가에 공급자 답변이 등록됐습니다.')
    return {'처리': '저장 완료'}
