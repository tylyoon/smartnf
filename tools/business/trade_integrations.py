"""Optional provider adapters. Payout writes accept TEST credentials only."""
import base64
from datetime import datetime, timezone, timedelta
import hashlib
import json
import os
import re
import time
import urllib.request
import urllib.parse
import uuid
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from trade_common import first, require, code, rows
from trade_operations import now, notify
import trade_payments as payments
import trade_workflows as workflows


def opener():
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs):return None
    return urllib.request.build_opener(NoRedirect())


def b64(value): return base64.urlsafe_b64encode(value).rstrip(b'=').decode()
def unb64(value): return base64.urlsafe_b64decode(value+'='*(-len(value)%4))


class PayoutGateway:
    def __init__(self):
        self.secret = os.getenv('SMARTNF_TOSS_PAYOUT_SECRET_KEY', '')
        require(self.secret.startswith('test_sk_'), '지급대행은 별도 API 개별 테스트 키가 필요합니다.')
        security = os.getenv('SMARTNF_TOSS_PAYOUT_SECURITY_KEY', '')
        require(bool(re.fullmatch('[0-9a-fA-F]{64}', security)), '지급대행 테스트 보안 키를 설정하세요.')
        self.cipher = AESGCM(bytes.fromhex(security))

    def encrypt(self, payload):
        header = b64(json.dumps(dict(alg='dir', enc='A256GCM', iat=datetime.now(timezone(timedelta(hours=9))).isoformat(timespec='seconds'), nonce=str(uuid.uuid4())), separators=(',', ':')).encode())
        nonce = os.urandom(12)
        value = self.cipher.encrypt(nonce, json.dumps(payload, separators=(',', ':')).encode(), header.encode())
        return '.'.join((header, '', b64(nonce), b64(value[:-16]), b64(value[-16:])))

    def decrypt(self, value):
        h, encrypted_key, nonce, data, tag = value.split('.')
        require(not encrypted_key and json.loads(unb64(h))['alg']=='dir' and json.loads(unb64(h))['enc']=='A256GCM', '지급대행 암호화 응답을 확인하세요.')
        return json.loads(self.cipher.decrypt(unb64(nonce), unb64(data)+unb64(tag), h.encode()))

    def request(self, method, path, payload=None, idem=None):
        headers = {'Authorization': 'Basic '+base64.b64encode((self.secret+':').encode()).decode()}
        data = None
        if payload is not None:
            data = self.encrypt(payload).encode()
            headers.update({'Content-Type':'text/plain', 'TossPayments-api-security-mode':'ENCRYPTION', 'Idempotency-Key':idem})
        request = urllib.request.Request('https://api.tosspayments.com'+path, data=data, headers=headers, method=method)
        # Never log a request/response containing credentials or bank details.
        with opener().open(request, timeout=8) as response:
            raw = response.read(1_000_001)
        require(len(raw)<=1_000_000, '지급대행 응답 크기를 확인하세요.')
        return self.decrypt(raw.decode()) if payload is not None else json.loads(raw)


def entity(response):
    require(isinstance(response, dict) and not response.get('error'), '지급대행 결과를 확인하세요.')
    return response.get('entityBody', response)


def verify_payout(remote, local):
    require(remote.get('refPayoutId')==local['id'] and remote.get('destination')==local['seller_ref'], '지급대행 대상이 일치하지 않습니다.')
    amount=remote.get('amount', {})
    require(amount.get('currency')=='KRW' and amount.get('value')==local['amount'], '지급대행 금액이 일치하지 않습니다.')
    require(remote.get('status') in ('REQUESTED','IN_PROGRESS','COMPLETED','FAILED','CANCELED','DELETED','REJECTED'), '지급대행 상태를 확인하세요.')
    require(isinstance(remote.get('id'),str) and 0<len(remote['id'])<=200, '지급대행 번호를 확인하세요.')


def payout_one(path, key, gateway):
    lease=time.time()+90
    with payments.transaction(path) as db:
        p=dict(first(db, 'SELECT p.*,s.ord FROM payout p JOIN settlement_statement s ON s.id=p.statement WHERE p.id=?', (key,)))
        if p['lease']>time.time(): return False
        if p['state']=='DISPATCHING':
            db.execute("UPDATE payout SET state='REVIEW',lease=0 WHERE id=?", (key,)); return False
        if p['state'] not in ('QUEUED','CHECKING','REQUESTED','IN_PROGRESS'): return False
        order=first(db,'SELECT * FROM orders WHERE id=?',(p['ord'],))
        if workflows.blocked(db,p['ord']) or db.execute("SELECT 1 FROM claim WHERE ord=? AND state='OPEN'",(p['ord'],)).fetchone(): return False
        require(order['state']=='SETTLED' and p['amount']>0, '정산 완료 후 지급을 진행하세요.')
        db.execute('UPDATE payout SET state=?,lease=? WHERE id=?',('DISPATCHING' if p['state']=='QUEUED' else p['state'],lease,key))
    try:
        if p['state']=='QUEUED':
            seller=entity(gateway.request('GET','/v2/sellers/'+urllib.parse.quote(p['seller_ref'],safe='')))
            require(seller.get('id')==p['seller_ref'] and seller.get('status') in ('APPROVED','PARTIALLY_APPROVED'), '지급대행 셀러 심사 상태를 확인하세요.')
            remote=entity(gateway.request('POST','/v2/payouts',[dict(refPayoutId=p['id'],destination=p['seller_ref'],scheduleType='EXPRESS',amount=dict(currency='KRW',value=p['amount']),transactionDescription='SmartNF')],idem='snf-'+hashlib.sha256(key.encode()).hexdigest()[:40]))
            items=remote.get('items',[]) if isinstance(remote,dict) else remote
            require(isinstance(items,list) and len(items)==1, '지급대행 접수 결과를 확인하세요.'); remote=items[0]
        else:
            require(p['external_ref'], '외부 지급대행 번호 대조가 필요합니다.')
            remote=entity(gateway.request('GET','/v2/payouts/'+urllib.parse.quote(p['external_ref'],safe='')))
        verify_payout(remote,p)
        with payments.transaction(path) as db:
            fresh=first(db,'SELECT * FROM payout WHERE id=?',(key,)); require(fresh['lease']==lease,'다른 지급 조회가 진행 중입니다.')
            db.execute('UPDATE payout SET state=?,external_ref=?,response_json=?,lease=0,updated=? WHERE id=?',(remote['status'],remote['id'],json.dumps({'status':remote['status']}),now(),key))
            if remote['status']=='COMPLETED':
                if not db.execute("SELECT 1 FROM workflow_event WHERE ref=? AND kind='PAYOUT_COMPLETED'",(key,)).fetchone():
                    workflows.event(db,p['seller'],key,0,'PAYOUT_COMPLETED',{'amount':p['amount']});notify(db,p['seller'],p['ord'],'테스트 지급대행 완료 결과가 확인됐습니다.')
        return True
    except Exception:
        with payments.transaction(path) as db:
            # Unknown POST results are NEVER automatically resubmitted. An administrator
            # must supply the provider id and GET-verify recipient, amount and refPayoutId.
            db.execute("UPDATE payout SET state=?,lease=0,updated=? WHERE id=? AND lease=?",('REVIEW' if p['state'] in ('QUEUED','CHECKING') else p['state'],now(),key,lease))
        raise


def carrier_one(path,key,transport=None):
    timestamp=time.time()
    with payments.transaction(path) as db:
        delivery=dict(first(db,'SELECT d.*,s.ord,o.buyer FROM delivery d JOIN shipment s ON s.id=d.shipment JOIN orders o ON o.id=s.ord WHERE d.id=?',(key,)))
        if delivery['state']=='DELIVERED': return False
        last=db.execute('SELECT checked FROM delivery_poll WHERE delivery=?',(key,)).fetchone()
        if last and last[0]+21600>timestamp: return False
        require(bool(re.fullmatch(r'\d{2,3}',delivery['carrier'])) and bool(re.fullmatch(r'[\d-]{5,40}',delivery['tracking'])),'택배사 코드와 운송장 번호를 확인하세요.')
        db.execute('INSERT OR REPLACE INTO delivery_poll VALUES(?,?)',(key,timestamp))
    body={'t_key':os.getenv('SMARTNF_SWEETTRACKER_KEY',''),'t_code':delivery['carrier'],'t_invoice':delivery['tracking'].replace('-','')}
    if transport: remote=transport(body)
    else:
        require(body['t_key'],'택배 조회 키를 설정하세요.')
        request=urllib.request.Request('https://info.sweettracker.co.kr/api/v1/trackingInfo',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'},method='POST')
        with opener().open(request,timeout=8) as response: remote=json.loads(response.read(1_000_000))
    require(remote.get('result')=='Y' and str(remote.get('invoiceNo','')).replace('-','')==body['t_invoice'],'운송장 조회 결과를 확인하세요.')
    level=int(remote.get('level',0));require(0<=level<=6,'배송 단계가 올바르지 않습니다.')
    status='DELIVERED' if remote.get('complete') is True or remote.get('completeYN')=='Y' else 'IN_TRANSIT' if level>=2 else 'READY'
    with payments.transaction(path) as db:
        for detail in remote.get('trackingDetails',[])[:200]:
            occurred=str(detail.get('timeString',''))[:100]
            if not occurred: continue
            description=' · '.join(str(detail.get(k,''))[:100] for k in ('kind','where'))
            db.execute('INSERT OR IGNORE INTO delivery_event VALUES(?,?,?,?,?)',(code('DE'),key,'CARRIER',description,occurred))
        db.execute('UPDATE delivery SET state=?,updated=? WHERE id=?',(status,now(),key))
        if delivery['state']!=status:notify(db,delivery['buyer'],delivery['ord'],'택배 배송 상태가 갱신됐습니다. 도착 수량은 별도로 검수하세요.')
    return True


def process_outboxes(path, max_items=3, payout_gateway=None, carrier_transport=None):
    result={'payouts':0,'deliveries':0,'integrationPending':0}
    if os.getenv('SMARTNF_TOSS_PAYOUT_SECRET_KEY') or payout_gateway:
        with payments.transaction(path) as db: todo=rows(db,"SELECT id FROM payout WHERE state IN ('QUEUED','CHECKING','DISPATCHING','REQUESTED','IN_PROGRESS') AND lease<=? LIMIT ?",(time.time(),min(max_items,3)))
        for p in todo:
            try:result['payouts']+=int(payout_one(path,p['id'],payout_gateway or PayoutGateway()))
            except Exception:result['integrationPending']+=1
    if os.getenv('SMARTNF_SWEETTRACKER_KEY') or carrier_transport:
        with payments.transaction(path) as db:todo=rows(db,"SELECT d.id FROM delivery d LEFT JOIN delivery_poll p ON p.delivery=d.id WHERE d.state<>'DELIVERED' AND (p.checked IS NULL OR p.checked<=?) ORDER BY COALESCE(p.checked,0) LIMIT ?",(time.time()-21600,min(max_items,3)))
        for d in todo:
            try:result['deliveries']+=int(carrier_one(path,d['id'],carrier_transport))
            except Exception:result['integrationPending']+=1
    return result
