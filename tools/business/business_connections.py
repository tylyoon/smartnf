"""Opt-in mailbox ingestion and durable ERP contract delivery. Never sends on GET/status."""
import base64
import hashlib
import imaplib
import json
import os
from pathlib import Path
import re
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import documents
import trade

SCHEMA='''
CREATE TABLE IF NOT EXISTS erp_delivery(id TEXT PRIMARY KEY,org TEXT,doc TEXT,version INTEGER,payload TEXT,target TEXT,state TEXT,attempts INTEGER DEFAULT 0,lease REAL DEFAULT 0,updated REAL,error TEXT DEFAULT '',UNIQUE(org,doc,version));
CREATE TABLE IF NOT EXISTS mailbox_cursor(account TEXT PRIMARY KEY,validity TEXT,last_uid INTEGER,updated REAL);
CREATE TABLE IF NOT EXISTS mailbox_item(account TEXT,validity TEXT,uid INTEGER,doc TEXT,state TEXT,error TEXT,updated REAL,PRIMARY KEY(account,validity,uid));
CREATE TABLE IF NOT EXISTS connection_health(kind TEXT PRIMARY KEY,code TEXT,updated REAL);
'''
PROVIDERS={'gmail':'imap.gmail.com','outlook':'outlook.office365.com','naver':'imap.naver.com'}

class ConnectionError(ValueError):
    def __init__(self,code,message):self.code=code;super().__init__(message)

def require(test,message):documents.require(test,message)
def encoded(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def hash_value(value):return hashlib.sha256(value.encode()).hexdigest()
def enabled(key):return os.getenv(key,'false').casefold()=='true'
def access(member,org,roles=('ADMIN','BUY','FINANCE')):
    directory=trade.process(Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite')),member,'organizations',{})
    require(any(o['id']==org and o['role'] in roles for o in directory),'현재 업체의 구매·정산·관리 권한을 확인하세요.')

def connect(root,member):
    db=documents.connect(root,member);db.executescript(SCHEMA);return db

def share_db(root):
    import sqlite3
    root=Path(root);root.mkdir(parents=True,exist_ok=True);path=root/'shared-documents.sqlite'
    require(not path.is_symlink(),'공유 문서 저장 경로를 확인하세요.')
    db=sqlite3.connect(path,timeout=10);db.row_factory=sqlite3.Row
    db.execute('CREATE TABLE IF NOT EXISTS shared(owner INTEGER,doc TEXT,version INTEGER,org TEXT,name TEXT,created REAL,PRIMARY KEY(owner,doc,version,org))')
    db.execute('CREATE TABLE IF NOT EXISTS erp_mapping(org TEXT,kind TEXT,local_id TEXT,external_id TEXT,member INTEGER,PRIMARY KEY(org,kind,local_id))')
    try:os.chmod(path,0o600)
    except OSError:pass
    return db

def mappings(root,org):
    db=share_db(root)
    try:return [dict(r) for r in db.execute('SELECT kind,local_id,external_id FROM erp_mapping WHERE org=?',(org,))]
    finally:db.close()

def erp_settings(resolve=True):
    if not enabled('SMARTNF_BUSINESS_ERP_ENABLED'):raise ConnectionError('ERP_DISABLED','ERP 전송이 꺼져 있습니다. 연결 대상과 API 계약을 설정하세요.')
    target=os.getenv('SMARTNF_BUSINESS_ERP_URL','').rstrip('/');parts=urllib.parse.urlsplit(target)
    hosts={s.strip().casefold() for s in os.getenv('SMARTNF_BUSINESS_ERP_HOSTS','').split(',') if s.strip()}
    if parts.scheme!='https' or not parts.hostname or parts.hostname.casefold() not in hosts or parts.username or parts.password or parts.query or parts.fragment:
        raise ConnectionError('ERP_CONFIG','ERP는 허용한 HTTPS 호스트의 기본 URL로 설정하세요. 사용자정보·쿼리·리디렉션은 허용하지 않습니다.')
    # A configured external endpoint must not resolve to local, link-local or private hosts.
    import ipaddress
    if resolve:
        try:
            addresses=socket.getaddrinfo(parts.hostname,parts.port or 443,type=socket.SOCK_STREAM)
            if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):raise ValueError()
        except (OSError,ValueError):raise ConnectionError('ERP_HOST','허용 ERP 호스트의 공인 주소를 확인하지 못했습니다.') from None
    token=os.getenv('SMARTNF_BUSINESS_ERP_TOKEN','');org=os.getenv('SMARTNF_BUSINESS_ERP_ORG','')
    if not token.strip() or any(ord(c)<32 for c in token) or not org:raise ConnectionError('ERP_CONFIG','ERP 인증 및 대상 업체 설정이 필요합니다.')
    return target,token,org

def readiness():
    result={'erp':{'enabled':enabled('SMARTNF_BUSINESS_ERP_ENABLED'),'ready':False,'message':'ERP 미연결 · SmartNF 승인문서 API 계약용 어댑터'},
            'mail':{'enabled':enabled('SMARTNF_BUSINESS_MAIL_ENABLED'),'ready':False,'message':'메일함 미연결 · EML 파일 수동 접수 가능'},
            'storage':os.getenv('SMARTNF_BUSINESS_STORAGE','sqlite'),'payout':'테스트 지급대행 어댑터 · 실제 지급 통신 별도 검증',
            'delivery':'택배 키 설정됨 · 실제 조회 별도 검증' if os.getenv('SMARTNF_SWEETTRACKER_KEY') else '직접 배송 기록 가능 · 외부 택배 미설정'}
    try:erp_settings(resolve=False);result['erp'].update(ready=True,message='설정 인식 · 실제 전송·재조회 성공은 별도 확인')
    except ConnectionError as exc:result['erp'].update(code=exc.code,message=str(exc))
    try:mail_settings();result['mail'].update(ready=True,message='설정 인식 · 실제 메일 접수는 별도 확인')
    except ConnectionError as exc:result['mail'].update(code=exc.code,message=str(exc))
    return result

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

class ErpGateway:
    """Contract: POST /records, GET /records/{id}; exact source/hash/field readback."""
    def __init__(self):self.url,self.token,self.org=erp_settings();self.target=hash_value(self.url+'\n'+self.org)
    def request(self,method,path,payload=None,key=''):
        headers={'Accept':'application/json','Authorization':'Bearer '+self.token}
        if payload is not None:headers.update({'Content-Type':'application/json','Idempotency-Key':key})
        request=urllib.request.Request(self.url+path,data=encoded(payload).encode() if payload is not None else None,headers=headers,method=method)
        try:
            with urllib.request.build_opener(NoRedirect()).open(request,timeout=8) as response:raw=response.read(1_000_001)
            if len(raw)>1_000_000:raise ValueError()
            result=json.loads(raw);require(isinstance(result,dict),'ERP 응답 형식 오류')
            return result
        except urllib.error.HTTPError as exc:
            try:
                raw=exc.read(4097);body=json.loads(raw) if len(raw)<=4096 else {}
                if method=='GET' and exc.code==404 and isinstance(body,dict) and body.get('code')=='RECORD_NOT_FOUND' and body.get('idempotencyKey')==key:return None
            except (OSError,ValueError):pass
            finally:exc.close()
            raise ConnectionError('ERP_HTTP','ERP 서버가 요청을 완료하지 못했습니다. 키·권한·API 계약을 확인하세요.') from None
        except (OSError,ValueError,TypeError,RecursionError):raise ConnectionError('ERP_NETWORK','ERP 응답을 확인하지 못했습니다. 쓰기 요청은 자동 반복하지 않습니다.') from None
    def post(self,payload):return self.request('POST','/records',payload,payload['idempotencyKey'])
    def get(self,key):return self.request('GET','/records/'+urllib.parse.quote(key,safe=''),key=key)

def matches(expected,actual):
    return isinstance(actual,dict) and all(actual.get(k)==expected[k] for k in ('idempotencyKey','payloadHash','sourceOrganizationId','fields'))

def queue_erp(root,member,org,data,gateway=None):
    access(member,org);require(data.get('consent') is True,'승인 자료의 외부 ERP 전송에 동의하세요.')
    view=documents.handle(root,member,'get',{'id':str(data.get('doc',''))})
    require(view['state'] in ('APPROVED','SENT') and view['version']==data.get('version'),'최신 승인본을 선택하세요.')
    with documents.connect(root,member) as docdb:
        record=docdb.execute('SELECT * FROM doc WHERE id=?',(view['id'],)).fetchone();documents.approved_rows(docdb,record)
        scope=docdb.execute('SELECT org FROM document_org_scope WHERE doc=? AND version=?',(view['id'],view['version'])).fetchone()
        require(scope['org']==org if scope else data.get('legacyAcknowledged') is True,'승인 당시 업체와 일치하는지 확인하세요. 기존 승인본은 현재 업체 자료 확인이 필요합니다.')
    documents.validate_catalog(member,org,view['rows'])
    gateway=gateway or ErpGateway();require(gateway.org==org,'설정된 ERP 대상 업체와 현재 작업 업체가 다릅니다.')
    catalog=trade.process(Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite')),member,'dashboard',{'org':org})['상품'];by_id={s['id']:s for s in catalog}
    db=connect(root,member)
    try:
        with documents.immediate(db):
            prior=db.execute('SELECT id FROM erp_delivery WHERE org=? AND doc=? AND version=?',(org,view['id'],view['version'])).fetchone()
            if prior:return {'id':prior[0],'duplicate':True}
            mapping={(r['kind'],r['local_id']):r['external_id'] for r in mappings(root,org)}
            fields=[]
            for index,row in enumerate(view['rows'],1):
                sku=by_id[row['sku']];pairs=[('sku',row['sku']),('supplier',sku['seller']),('unit','pack')]
                require(all(pair in mapping for pair in pairs),'ERP 상품·공급업체·포장 단위 코드를 먼저 연결하세요.')
                fields.append(dict(line=index,sku=mapping[pairs[0]],supplier=mapping[pairs[1]],unit=mapping[pairs[2]],qty=row['qty'],unitPrice=row['unitPrice'],tax=row['tax'],total=row['total']))
            key='SNF-'+hash_value(str(member)+'/'+org+'/'+view['id']+'/'+str(view['version']))[:40]
            payload=dict(idempotencyKey=key,sourceOrganizationId=org,fields=fields)
            payload['payloadHash']=hash_value(encoded(payload));job=uuid.uuid4().hex
            db.execute("INSERT INTO erp_delivery VALUES(?,?,?,?,?,?,'QUEUED',0,0,?,'')",(job,org,view['id'],view['version'],encoded(payload),gateway.target,time.time()))
            return {'id':job,'state':'QUEUED','rows':len(fields)}
    finally:db.close()

def erp_step(root,member,gateway=None):
    db=connect(root,member);job=None
    try:
        with documents.immediate(db):
            row=db.execute("SELECT * FROM erp_delivery WHERE state IN ('QUEUED','SENDING','REVIEW') AND lease<=? ORDER BY updated LIMIT 1",(time.time(),)).fetchone()
            if not row:return False
            job=dict(row);db.execute("UPDATE erp_delivery SET state='SENDING',lease=?,attempts=attempts+1,updated=? WHERE id=?",(time.time()+120,time.time(),job['id']))
        try:
            access(member,job['org']);gateway=gateway or ErpGateway()
            require(gateway.org==job['org'] and gateway.target==job['target'],'ERP_TARGET_CHANGED')
            payload=json.loads(job['payload'])
            if job['state']=='QUEUED':gateway.post(payload)
            remote=gateway.get(payload['idempotencyKey'])
            if not matches(payload,remote):raise ConnectionError('ERP_READBACK','ERP 재조회 값이 승인본과 일치하지 않습니다. 자동 덮어쓰기를 보류합니다.')
            state,error='VERIFIED',''
        except Exception as exc:state,error='REVIEW',exc.code if isinstance(exc,ConnectionError) else 'ERP_ACCESS_OR_TARGET'
        with documents.immediate(db):db.execute('UPDATE erp_delivery SET state=?,lease=?,updated=?,error=? WHERE id=? AND attempts=?',(state,time.time()+60 if state=='REVIEW' else 0,time.time(),error,job['id'],job['attempts']+1))
        return True
    finally:db.close()

def mail_settings(allow_disabled=False):
    if not allow_disabled and not enabled('SMARTNF_BUSINESS_MAIL_ENABLED'):raise ConnectionError('MAIL_DISABLED','메일함 접수가 꺼져 있습니다. EML 파일로 접수할 수 있습니다.')
    provider=os.getenv('SMARTNF_BUSINESS_MAIL_PROVIDER','');user=os.getenv('SMARTNF_BUSINESS_MAIL_USER','');password=os.getenv('SMARTNF_BUSINESS_MAIL_PASSWORD','')
    member=os.getenv('SMARTNF_BUSINESS_MAIL_MEMBER','');start=os.getenv('SMARTNF_BUSINESS_MAIL_START_UID','');token=os.getenv('SMARTNF_BUSINESS_MAIL_OAUTH_TOKEN','')
    if provider not in PROVIDERS or not user or not (token or password) or (provider=='outlook' and not token) or any(ord(c)<32 for c in user+token+password) or not member.isdecimal() or int(member)<=0 or not start.isdecimal() or int(start)<=0:
        raise ConnectionError('MAIL_CONFIG','메일 공급자·전용 인증·담당 회원·시작 UID를 설정하세요. Outlook은 OAuth2 토큰이 필요합니다. 이전 전체 메일을 자동 수집하지 않습니다.')
    return dict(host=PROVIDERS[provider],user=user,password=password,token=token,member=int(member),start=int(start),account=hash_value(provider+'\n'+user))

def mail_info(factory=None):
    """Explicit operator check: mailbox metadata only, no message body or AI call."""
    settings=mail_settings(allow_disabled=True);client=None
    try:
        client=(factory or (lambda host:imaplib.IMAP4_SSL(host,993,ssl_context=ssl.create_default_context(),timeout=8)))(settings['host'])
        if settings['token']:
            raw=('user='+settings['user']+'\x01auth=Bearer '+settings['token']+'\x01\x01').encode();sent=[]
            def sasl(challenge):
                if sent:return b''
                sent.append(True);return raw
            client.authenticate('XOAUTH2',sasl)
        else:client.login(settings['user'],settings['password'])
        status,_=client.select('INBOX',readonly=True);require(status=='OK','MAIL_SELECT')
        result={}
        for name in ('UIDVALIDITY','UIDNEXT'):
            value=client.response(name)[1];text=value[0].decode('ascii') if value and value[0] else '';require(text.isdecimal(),'MAIL_METADATA');result[name]=int(text)
        return result
    except Exception:raise ConnectionError('MAIL_CONNECTION','메일함 메타정보를 확인하지 못했습니다. 전용 인증·IMAP·계정 상태를 확인하세요.') from None
    finally:
        if client:
            try:client.logout()
            except Exception:pass

def reset_mail(root,validity,start,factory=None):
    require(str(validity).isdecimal() and int(start)>0,'새 UIDVALIDITY와 시작 UID를 확인하세요.')
    info=mail_info(factory);require(str(info['UIDVALIDITY'])==str(validity),'실제 메일함 UIDVALIDITY와 확인값이 다릅니다.')
    settings=mail_settings(allow_disabled=True);db=connect(root,settings['member'])
    try:
        with documents.immediate(db):
            prior=db.execute('SELECT validity FROM mailbox_cursor WHERE account=?',(settings['account'],)).fetchone()
            require(not prior or prior[0]!=str(validity),'같은 메일함의 기존 접수 위치를 되돌리지 않습니다. 실패 건은 개별 재접수를 사용하세요.')
            db.execute('INSERT INTO mailbox_cursor VALUES(?,?,?,?) ON CONFLICT(account) DO UPDATE SET validity=excluded.validity,last_uid=excluded.last_uid,updated=excluded.updated',(settings['account'],str(validity),int(start)-1,time.time()))
        return {'reset':True,'nextUID':int(start)}
    finally:db.close()

def collect_mail(root,factory=None):
    settings=mail_settings();db=connect(root,settings['member']);client=None
    try:
        client=(factory or (lambda host:imaplib.IMAP4_SSL(host,993,ssl_context=ssl.create_default_context(),timeout=8)))(settings['host'])
        if settings['token']:
            auth=('user='+settings['user']+'\x01auth=Bearer '+settings['token']+'\x01\x01').encode();sent=[]
            def sasl(challenge):
                if sent:return b''
                sent.append(True);return auth
            client.authenticate('XOAUTH2',sasl)
        else:client.login(settings['user'],settings['password'])
        status,_=client.select('INBOX',readonly=True)
        require(status=='OK','MAIL_SELECT')
        response=client.response('UIDVALIDITY')[1];validity=(response[0].decode('ascii') if response and response[0] else '')
        require(validity.isdecimal(),'MAIL_UIDVALIDITY')
        cursor=db.execute('SELECT * FROM mailbox_cursor WHERE account=?',(settings['account'],)).fetchone()
        if cursor and cursor['validity']!=validity:raise ConnectionError('MAIL_UIDVALIDITY_CHANGED','메일함 UIDVALIDITY가 바뀌었습니다. 자동 접수를 보류하고 시작 UID를 재검토하세요.')
        last=cursor['last_uid'] if cursor else settings['start']-1
        status,items=client.uid('search',None,'UID',str(last+1)+':*');require(status=='OK','MAIL_SEARCH')
        retry=[r[0] for r in db.execute("SELECT uid FROM mailbox_item WHERE account=? AND validity=? AND state='RETRY' ORDER BY uid LIMIT 3",(settings['account'],validity))]
        uids=(retry+sorted({int(x) for x in (items[0] or b'').split() if x.isdigit() and int(x)>last and int(x) not in retry}))[:3]
        imported=0
        for uid in uids:
            old=db.execute('SELECT state FROM mailbox_item WHERE account=? AND validity=? AND uid=?',(settings['account'],validity,uid)).fetchone()
            if old and old['state']!='RETRY':continue
            doc='';error='';state='FAILED'
            try:
                status,info=client.uid('fetch',str(uid),'(RFC822.SIZE)');raw_info=b' '.join(x for x in info if isinstance(x,bytes))
                size=re.search(rb'RFC822.SIZE\s+(\d+)',raw_info);require(status=='OK' and size and 0<int(size[1])<=5_000_000,'MAIL_SIZE')
                status,parts=client.uid('fetch',str(uid),'(BODY.PEEK[])');require(status=='OK','MAIL_FETCH')
                raw=next(x[1] for x in parts if isinstance(x,tuple) and isinstance(x[1],bytes));require(0<len(raw)<=5_000_000,'MAIL_SIZE')
                result=documents.handle(root,settings['member'],'upload',{'name':'mail-'+validity+'-'+str(uid)+'.eml','content':base64.b64encode(raw).decode(),'ai':False,'_queue':True})
                doc=result['id'];state='IMPORTED';imported+=1
            except Exception:error='MAIL_FILE_REVIEW'
            with documents.immediate(db):
                db.execute('INSERT INTO mailbox_item VALUES(?,?,?,?,?,?,?) ON CONFLICT(account,validity,uid) DO UPDATE SET doc=excluded.doc,state=excluded.state,error=excluded.error,updated=excluded.updated',(settings['account'],validity,uid,doc,state,error,time.time()))
                db.execute('INSERT INTO mailbox_cursor VALUES(?,?,?,?) ON CONFLICT(account) DO UPDATE SET last_uid=excluded.last_uid,updated=excluded.updated',(settings['account'],validity,max(last,uid),time.time()))
                last=max(last,uid)
        return {'imported':imported,'checked':len(uids)}
    except ConnectionError:raise
    except Exception:raise ConnectionError('MAIL_CONNECTION','메일함 접수를 완료하지 못했습니다. IMAP 허용·전용 인증·계정 상태를 확인하세요.') from None
    finally:
        if client:
            try:client.logout()
            except Exception:pass
        db.close()

def handle(root,member,action,data):
    require(isinstance(data,dict) and int(member)>0,'로그인과 요청 형식을 확인하세요.')
    if action=='readiness':return readiness()
    org=str(data.get('org',''));access(member,org,('ADMIN','BUY','FINANCE','SELL','STORE','APPROVER'))
    if action in ('shareDocument','unshareDocument','sharedDocuments','sharedDocument'):
        shared=share_db(root)
        try:
            if action=='shareDocument':
                access(member,org);require(data.get('consent') is True,'선택 업체 담당자의 승인 문서 열람에 동의하세요.')
                view=documents.handle(root,member,'get',{'id':str(data.get('doc',''))})
                require(view['state'] in ('APPROVED','SENT') and view['version']==data.get('version'),'현재 승인된 본인 문서만 공유할 수 있습니다.')
                with documents.connect(root,member) as docdb:
                    scope=docdb.execute('SELECT org FROM document_org_scope WHERE doc=? AND version=?',(view['id'],view['version'])).fetchone()
                    require(scope['org']==org if scope else data.get('legacyAcknowledged') is True,'승인 당시 업체와 일치하는지 확인하세요. 기존 승인본은 현재 업체 자료 확인이 필요합니다.')
                shared.execute('INSERT OR IGNORE INTO shared VALUES(?,?,?,?,?,?)',(member,view['id'],view['version'],org,view['name'],time.time()));shared.commit()
                return {'shared':True}
            if action=='unshareDocument':
                owner=int(data.get('owner',member))
                if owner!=member:access(member,org,('ADMIN',))
                shared.execute('DELETE FROM shared WHERE owner=? AND doc=? AND version=? AND org=?',(owner,str(data.get('doc','')),int(data.get('version',0)),org));shared.commit();return {'unshared':True}
            if action=='sharedDocuments':return {'documents':[dict(r) for r in shared.execute('SELECT owner,doc,version,name,created FROM shared WHERE org=? ORDER BY created DESC LIMIT 100',(org,))]}
            grant=shared.execute('SELECT * FROM shared WHERE org=? AND owner=? AND doc=? AND version=?',(org,int(data.get('owner',0)),str(data.get('doc','')),int(data.get('version',0)))).fetchone()
            require(grant is not None,'현재 업체에 공유된 승인 문서만 열람할 수 있습니다.')
            frozen=documents.handle(root,grant['owner'],'history',{'id':grant['doc'],'version':grant['version']})
            current=documents.handle(root,grant['owner'],'get',{'id':grant['doc']})
            return {'name':grant['name'],'version':grant['version'],'rows':frozen['rows'],'source':current['source'],'readonly':True}
        finally:shared.close()
    if action=='enqueueErp':return queue_erp(root,member,org,data)
    db=connect(root,member)
    try:
        if action=='status':return {'readiness':readiness(),'mappings':mappings(root,org),
            'deliveries':[dict(r) for r in db.execute('SELECT id,doc,version,state,attempts,error,updated FROM erp_delivery WHERE org=? ORDER BY updated DESC LIMIT 100',(org,))],
            'mail':[dict(r) for r in db.execute('SELECT uid,validity,doc,state,error,updated FROM mailbox_item ORDER BY updated DESC LIMIT 50')],
            'runtime':[dict(r) for r in db.execute('SELECT * FROM connection_health')]}
        if action=='mapErp':
            access(member,org,('ADMIN','FINANCE'));kind=str(data.get('kind',''));local=str(data.get('local',''));external=str(data.get('external','')).strip()
            require(kind in ('sku','supplier','unit') and local and len(local)<=200 and 0<len(external)<=200 and not any(ord(c)<32 for c in external),'ERP 코드 연결값을 확인하세요.')
            catalog=trade.process(Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite')),member,'dashboard',{'org':org})['상품']
            require(local in ({r['id'] for r in catalog} if kind=='sku' else {r['seller'] for r in catalog} if kind=='supplier' else {'pack'}),'등록된 상품·공급업체·포장 단위만 연결하세요.')
            shared=share_db(root)
            try:
                with documents.immediate(shared):shared.execute('INSERT INTO erp_mapping VALUES(?,?,?,?,?) ON CONFLICT(org,kind,local_id) DO UPDATE SET external_id=excluded.external_id,member=excluded.member',(org,kind,local,external,member))
            finally:shared.close()
            return {'saved':True}
        if action=='retryMail':
            settings=mail_settings();require(settings['member']==member,'설정된 메일 담당 회원만 재접수를 요청할 수 있습니다.')
            with documents.immediate(db):
                changed=db.execute("UPDATE mailbox_item SET state='RETRY',error='' WHERE account=? AND uid=? AND validity=? AND state='FAILED'",(settings['account'],int(data.get('uid',0)),str(data.get('validity',''))))
                require(changed.rowcount==1,'재접수할 실패 메일을 확인하세요.')
            return {'queued':True}
        if action=='retryErp':
            access(member,org)
            with documents.immediate(db):
                job=db.execute('SELECT * FROM erp_delivery WHERE id=? AND org=?',(str(data.get('id','')),org)).fetchone();require(job is not None and job['state']=='REVIEW' and job['lease']<=time.time(),'보류된 전송 건의 재조회 대기시간을 확인하세요.')
                job=dict(job);attempt=job['attempts']+1
                db.execute("UPDATE erp_delivery SET state='SENDING',lease=?,attempts=?,updated=? WHERE id=?",(time.time()+120,attempt,time.time(),job['id']))
            try:
                gateway=ErpGateway();require(gateway.target==job['target'] and gateway.org==org,'ERP 연결 대상이 변경됐습니다.')
                payload=json.loads(job['payload']);actual=gateway.get(payload['idempotencyKey'])
                if matches(payload,actual):state='VERIFIED'
                else:
                    require(actual is None and data.get('confirmedMissing') is True,'외부 미등록 확인 및 재전송 동의가 필요합니다. 값이 다른 기존 레코드는 덮어쓰지 않습니다.')
                    state='QUEUED'
            except Exception:
                with documents.immediate(db):db.execute("UPDATE erp_delivery SET state='REVIEW',lease=?,error='ERP_RETRY_REVIEW' WHERE id=? AND state='SENDING' AND attempts=?",(time.time()+60,job['id'],attempt))
                raise
            with documents.immediate(db):
                changed=db.execute("UPDATE erp_delivery SET state=?,lease=0,error='',updated=? WHERE id=? AND state='SENDING' AND attempts=?",(state,time.time(),job['id'],attempt))
                require(changed.rowcount==1,'전송 상태가 바뀌었습니다. 최신 결과를 확인하세요.')
            return {'state':state}
        raise ValueError('지원하지 않는 연동 작업입니다.')
    finally:db.close()

def work(root):
    result={'erpChecked':0,'mailImported':0,'held':0}
    if enabled('SMARTNF_BUSINESS_MAIL_ENABLED'):
        mail_code='OK'
        try:result['mailImported']=collect_mail(root)['imported']
        except Exception as exc:result['held']+=1;mail_code=exc.code if isinstance(exc,ConnectionError) else 'MAIL_CONNECTION'
        configured_member=os.getenv('SMARTNF_BUSINESS_MAIL_MEMBER','')
        if configured_member.isdecimal() and int(configured_member)>0:
            db=connect(root,int(configured_member))
            try:
                with documents.immediate(db):db.execute('INSERT INTO connection_health VALUES(?,?,?) ON CONFLICT(kind) DO UPDATE SET code=excluded.code,updated=excluded.updated',('mail',mail_code,time.time()))
            finally:db.close()
    root=Path(root)
    if enabled('SMARTNF_BUSINESS_ERP_ENABLED') and root.is_dir():
        for folder in list(root.iterdir())[:1000]:
            if folder.name.isdecimal() and int(folder.name)>0 and not folder.is_symlink() and (folder/'documents.sqlite').is_file():
                try:result['erpChecked']+=int(erp_step(root,int(folder.name)))
                except Exception:result['held']+=1
                if result['erpChecked']>=3:break
    return result

if __name__=='__main__':
    import sys
    try:
        root=Path(os.getenv('SMARTNF_DOCUMENT_DIR','data/business-documents'))
        if len(sys.argv)>1 and sys.argv[1] in ('mail-info','mail-reset'):
            # Read only this connector's settings; never execute or print the dotenv file.
            path=Path('.env.local')
            if path.is_file():
                for line in path.read_text(encoding='utf-8-sig').splitlines():
                    if '=' not in line:continue
                    key,value=line.split('=',1)
                    if not key.startswith('SMARTNF_BUSINESS_MAIL_') and key!='SMARTNF_DOCUMENT_DIR':continue
                    if len(value)>=2 and value[0]==value[-1] and value[0] in '\"\'':value=value[1:-1]
                    os.environ[key]=value
            root=Path(os.getenv('SMARTNF_DOCUMENT_DIR','data/business-documents'))
            if sys.argv[1]=='mail-info':result=mail_info()
            else:
                import argparse
                parser=argparse.ArgumentParser();parser.add_argument('action');parser.add_argument('--validity',required=True);parser.add_argument('--start-uid',type=int,required=True);args=parser.parse_args();result=reset_mail(root,args.validity,args.start_uid)
        else:result=work(root) if sys.argv[1:] == ['worker'] else handle(root,int(sys.argv[1]),sys.argv[2],json.load(sys.stdin))
    except Exception as exc:result={'error':str(exc) if isinstance(exc,ConnectionError) else '연동 요청을 처리하지 못했습니다. 작업 업체·권한·설정과 전송 상태를 확인하세요.','code':getattr(exc,'code','CONNECTION_REVIEW')}
    print(json.dumps(result,ensure_ascii=False))
