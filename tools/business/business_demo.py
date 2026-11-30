"""Offline mail→review→trade→ERP→Excel→encrypted restore, in disposable stores only."""
import argparse
import base64
import copy
import json
import os
from pathlib import Path
import secrets
import tempfile
import uuid
from unittest.mock import patch
import business_connections as connections
import documents
import storage_admin
import trade
import trade_payments


class SimulatedMailbox:
    def __init__(self,raw):self.raw=raw;self.readonly=False;self.peek=False
    def login(self,*args):return 'OK',[]
    def select(self,name,readonly=False):self.readonly=readonly;return 'OK',[]
    def response(self,name):return name,[b'100']
    def logout(self):pass
    def uid(self,*args):
        if args[0]=='search':return 'OK',[b'10']
        if args[-1]=='(RFC822.SIZE)':return 'OK',[b'10 (RFC822.SIZE '+str(len(self.raw)).encode()+b')']
        if args[-1]!='(BODY.PEEK[])':raise AssertionError('Read-only message retrieval required')
        self.peek=True;return 'OK',[(b'BODY',self.raw)]


class SimulatedERP:
    def __init__(self,org):self.org=org;self.target='isolated-offline-erp';self.records={};self.posts=0
    def post(self,payload):self.posts+=1;self.records[payload['idempotencyKey']]=copy.deepcopy(payload);return {'accepted':True}
    def get(self,key):return copy.deepcopy(self.records.get(key))


def run(output=None):
    if output is not None and any((Path(output)/name).exists() for name in ('SmartNF_OFFLINE_MAIL.eml','SmartNF_OFFLINE_APPROVED.xlsx','simulation-result.json')):
        raise ValueError('이미 모의 시험 파일이 있습니다. 새 출력 폴더를 선택하세요.')
    attempted=[]
    def no_network(*args,**kwargs):attempted.append(True);raise AssertionError('Offline simulation must not use network')
    environment={k:v for k,v in os.environ.items() if not k.startswith(('SMARTNF_','GEMINI_','SPRING_','DB_','FLYWAY_'))}
    report={'mode':'OFFLINE_SIMULATION','realMailAccount':False,'realERP':False,'realPayment':False}
    with tempfile.TemporaryDirectory(prefix='smartnf-simulation-') as folder,patch.dict(os.environ,environment,clear=True),patch('socket.create_connection',side_effect=no_network),patch('socket.socket.connect',side_effect=no_network):
        root=Path(folder);database=root/'trade.sqlite';inbox=root/'inbox'
        os.environ.update(SMARTNF_BUSINESS_STORAGE='sqlite',SMARTNF_TRADE_DB=str(database),SMARTNF_DOCUMENT_DIR=str(inbox),SMARTNF_BACKUP_KEY=secrets.token_hex(32))
        def call(member,op,**payload):return trade.process(database,member,op,{'requestId':uuid.uuid4().hex,**payload})
        seller=call(1,'register',name='가상 공급업체')['id'];buyer=call(2,'register',name='가상 급식소')['id']
        sku=call(1,'catalog',org=seller,name='검증용 두부 300g',unit='g',pack=300,price=2420,shipping=0)['id']
        out=call(1,'warehouse',org=seller,name='가상 출고 창고',zone='검증')['id'];dest=call(2,'warehouse',org=buyer,name='가상 입고 창고',zone='검증')['id']
        sample=documents.handle(inbox,2,'sample',dict(org=buyer,format='eml'));mailbox=SimulatedMailbox(base64.b64decode(sample['content']))
        os.environ.update(SMARTNF_BUSINESS_MAIL_ENABLED='true',SMARTNF_BUSINESS_MAIL_PROVIDER='gmail',SMARTNF_BUSINESS_MAIL_USER='offline@example.test',SMARTNF_BUSINESS_MAIL_PASSWORD='simulation-only',SMARTNF_BUSINESS_MAIL_MEMBER='2',SMARTNF_BUSINESS_MAIL_START_UID='10')
        first=connections.collect_mail(inbox,lambda host:mailbox);second=connections.collect_mail(inbox,lambda host:mailbox)
        assert first['imported']==1 and second['imported']==0 and mailbox.readonly and mailbox.peek
        documents.work_pending(inbox,2);key=documents.handle(inbox,2,'list',{})['documents'][0]['id'];view=documents.handle(inbox,2,'get',dict(id=key));assert len(view['rows'])==1
        source=view['source'];documents.handle(inbox,2,'approve',dict(id=key,version=view['version'],rows=view['rows'],org=buyer,_reviewContract=True,acknowledged=True))
        approved=documents.handle(inbox,2,'get',dict(id=key));assert approved['state']=='APPROVED' and approved['source']==source
        denied=False
        try:documents.handle(inbox,1,'get',dict(id=key))
        except ValueError:denied=True
        assert denied
        report['mail']={'imported':1,'duplicateImported':0,'readOnly':True,'aiConsent':False}
        report['review']={'approvedVersion':approved['version'],'sourcePreserved':True,'otherMemberDenied':True}
        order=call(2,'order',org=buyer,sku=sku,packs=2,requestId='same-order')['id'];again=call(2,'order',org=buyer,sku=sku,packs=2,requestId='same-order')['id'];assert order==again
        call(1,'approve',org=seller,id=order);call(1,'stock',org=seller,sku=sku,place=out,producerLot='SIMULATED',expires='2099-12-31',qty=600)
        call(2,'pay',org=buyer,id=order);call(1,'ship',org=seller,id=order);shipment=call(2,'dashboard',org=buyer)['출고'][0]['id']
        call(2,'receive',org=buyer,id=order,shipment=shipment,place=dest,qty=600);invoice=call(2,'invoice',org=buyer,id=order,doc=key);assert invoice['청구 차이']==0
        call(2,'settle',org=buyer,id=order);call(2,'erp',org=buyer,id=order)
        report['trade']={'orders':1,'packs':2,'receivedBaseUnits':600,'invoiceDifference':0,'settled':True,'payment':'LOCAL_MOCK'}
        gateway=SimulatedERP(buyer)
        for kind,local,external in [('sku',sku,'SIM-TOFU'),('supplier',seller,'SIM-SUPPLIER'),('unit','pack','BOX')]:connections.handle(inbox,2,'mapErp',dict(org=buyer,kind=kind,local=local,external=external))
        job=connections.queue_erp(inbox,2,buyer,dict(doc=key,version=approved['version'],consent=True),gateway)
        duplicate=connections.queue_erp(inbox,2,buyer,dict(doc=key,version=approved['version'],consent=True),gateway);assert duplicate['duplicate']
        connections.erp_step(inbox,2,gateway)
        with connections.connect(inbox,2) as db:state=db.execute('SELECT state FROM erp_delivery WHERE id=?',(job['id'],)).fetchone()[0]
        assert state=='VERIFIED' and gateway.posts==1;report['erp']={'state':state,'writes':gateway.posts,'duplicatePrevented':True}
        excel=documents.handle(inbox,2,'excel',dict(id=key,version=approved['version']));report['excel']={'created':True,'bytes':len(base64.b64decode(excel['content']))}
        with trade_payments.transaction(database) as db:backup=storage_admin.export_data(db)
        backup['documents']=storage_admin.export_documents(inbox);encrypted=root/'roundtrip.snfbak';storage_admin.write_backup(backup,encrypted);restored=storage_admin.read_backup(encrypted)
        with trade_payments.transaction(root/'restored.sqlite') as db:storage_admin.import_data(db,restored)
        storage_admin.restore_documents(restored['documents'],root/'restored-inbox');reopened=documents.handle(root/'restored-inbox',2,'get',dict(id=key));assert reopened['rows']==approved['rows'] and reopened['source']==source
        report['backup']={'encryptedRoundtrip':True,'restoredDocumentValuesEqual':True};assert not attempted;report['networkAttempts']=0
        if output is not None:
            output=Path(output);output.mkdir(parents=True,exist_ok=True)
            for name,raw in [('SmartNF_OFFLINE_MAIL.eml',base64.b64decode(sample['content'])),('SmartNF_OFFLINE_APPROVED.xlsx',base64.b64decode(excel['content']))]:
                with (output/name).open('xb') as file:file.write(raw)
            with (output/'simulation-result.json').open('x',encoding='utf-8') as file:json.dump(report,file,ensure_ascii=False,indent=2)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',type=Path);args=parser.parse_args()
    try:print(json.dumps(run(args.output),ensure_ascii=False,indent=2))
    except Exception:print('모의 통합 시험을 완료하지 못했습니다. 새 출력 폴더와 프로젝트 의존성을 확인하세요. 실제 계정·운영 저장소는 사용하지 않습니다.');raise SystemExit(1)
