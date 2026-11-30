"""Integrated business behavior using isolated stores and synthetic external systems."""
import base64
from contextlib import ExitStack
import io
import json
import os
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch
import urllib.error
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import business_connections as connections
import documents
import document_extract as extraction
import test_business_trade

class Gateway:
    def __init__(self,org):self.org=org;self.target='test-target';self.records={};self.posts=0;self.lost=False;self.bad=False
    def post(self,payload):
        self.posts+=1;self.records[payload['idempotencyKey']]=payload.copy()
        if self.lost:raise TimeoutError('private credential must stay hidden')
        return {'accepted':True}
    def get(self,key):
        row=self.records.get(key)
        return {**row,'payloadHash':'wrong'} if row and self.bad else row

class IntegrationTests(unittest.TestCase):
    def setUp(self):
        self.f=test_business_trade.TradeFlow();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.root=self.f.root;self.g=Gateway(self.f.buyer)
        patcher=patch.dict(os.environ,SMARTNF_TRADE_DB=str(self.root/'trade.db'));patcher.start();self.addCleanup(patcher.stop)
    def upload(self,supplier='별칭 산지'):
        text=f'거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n{supplier}\t양송이\t\t2\t포장\t9000\t0\t18000'
        return documents.handle(self.root,2,'upload',{'name':'invoice.txt','content':base64.b64encode(text.encode()).decode()})['id']
    def approved(self):
        key=self.upload();view=documents.handle(self.root,2,'get',{'id':key});row={**view['rows'][0],'sku':self.f.sku,'mappedSupplier':'산지'}
        documents.handle(self.root,2,'approve',{'id':key,'version':view['version'],'rows':[row],'org':self.f.buyer,'_reviewContract':True,'acknowledged':True})
        return documents.handle(self.root,2,'get',{'id':key})
    def mappings(self):
        for kind,local,external in [('sku',self.f.sku,'ERP-MUSHROOM'),('supplier',self.f.seller,'ERP-FARM'),('unit','pack','BOX')]:
            connections.handle(self.root,2,'mapErp',{'org':self.f.buyer,'kind':kind,'local':local,'external':external})
    def queue(self,view):
        self.mappings();return connections.queue_erp(self.root,2,self.f.buyer,{'doc':view['id'],'version':view['version'],'consent':True},self.g)
    def unlock(self):
        with connections.connect(self.root,2) as db:db.execute('UPDATE erp_delivery SET lease=0');db.commit()
    def status(self):return connections.handle(self.root,2,'status',{'org':self.f.buyer})

    def test_mapping_keeps_source_supplier_and_requires_explicit_selection(self):
        key=self.upload();proposal=self.f.buy('documentMap',doc=key,version=1)['품목 제안'][0]
        self.assertEqual(proposal['match'],'SUPPLIER_REVIEW');self.assertFalse(proposal['candidates'][0]['supplierMatches'])
        self.assertEqual(proposal['row']['supplier'],'별칭 산지');self.assertEqual(proposal['row']['sku'],'')
        view=self.approved();self.assertEqual(view['rows'][0]['supplier'],'별칭 산지');self.assertEqual(view['rows'][0]['mappedSupplier'],'산지')

    def test_wrong_linked_supplier_cannot_be_approved(self):
        key=self.upload();row=documents.handle(self.root,2,'get',{'id':key})['rows'][0];row.update(sku=self.f.sku,mappedSupplier='다른 업체')
        with self.assertRaises(ValueError):documents.handle(self.root,2,'approve',{'id':key,'version':1,'rows':[row],'org':self.f.buyer,'_reviewContract':True,'acknowledged':True})

    def test_known_sku_proposes_catalog_name_when_ocr_name_is_wrong_without_changing_source(self):
        text=f'거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n산지\t양송이 119\t{self.f.sku}\t2\t포장\t9000\t0\t18000'
        key=documents.handle(self.root,2,'upload',{'name':'ocr.txt','content':base64.b64encode(text.encode()).decode()})['id']
        proposal=self.f.buy('documentMap',doc=key,version=1)['품목 제안'][0]
        self.assertEqual(proposal['match'],'NAME_REVIEW');self.assertEqual(proposal['candidates'][0]['id'],self.f.sku);self.assertFalse(proposal['candidates'][0]['nameMatches'])
        unchanged=documents.handle(self.root,2,'get',{'id':key});self.assertEqual(unchanged['rows'][0]['item'],'양송이 119');self.assertEqual(unchanged['source'],text)
        row=unchanged['rows'][0]
        with self.assertRaisesRegex(ValueError,'등록 상품명'):documents.handle(self.root,2,'approve',{'id':key,'version':1,'rows':[row],'org':self.f.buyer,'_reviewContract':True,'acknowledged':True})
        unchanged=documents.handle(self.root,2,'get',{'id':key});self.assertEqual(unchanged['state'],'REVIEW');self.assertEqual(unchanged['version'],1)
        row['item']='양송이';documents.handle(self.root,2,'approve',{'id':key,'version':1,'rows':[row],'org':self.f.buyer,'_reviewContract':True,'acknowledged':True})
        approved=documents.handle(self.root,2,'get',{'id':key});self.assertEqual(approved['state'],'APPROVED');self.assertEqual(approved['source'],text)
        self.assertEqual((approved['rows'][0]['qty'],approved['rows'][0]['unitPrice'],approved['rows'][0]['total']),('2','9000','18000'))

    def test_registered_name_comparison_tolerates_spacing_case_and_fullwidth_characters(self):
        self.assertEqual(documents.normalize_name(' 양송이 １ＫＧ '),documents.normalize_name('양송이1kg'))
        self.assertNotEqual(documents.normalize_name('양송이119'),documents.normalize_name('양송이1kg'))

    def test_registered_sample_has_real_supplier_sku_and_price(self):
        sample=documents.handle(self.root,2,'sample',{'org':self.f.buyer});text=base64.b64decode(sample['content']).decode('utf-8-sig');rows=extraction.structured_rows(text)
        self.assertEqual((rows[0]['supplier'],rows[0]['sku'],rows[0]['total']),('산지',self.f.sku,'18000'))
        with self.assertRaises(ValueError):documents.handle(self.root,8,'sample',{'org':self.f.buyer})
    def test_catalog_image_and_scanned_pdf_are_actual_ocr_inputs(self):
        if not extraction.capabilities()['ocr']['ready']:self.skipTest('한국어 OCR 도구·언어팩 미설치')
        for kind in ('png','pdf'):
            sample=documents.handle(self.root,2,'sample',{'org':self.f.buyer,'format':kind});file=self.root/('sample.'+kind);file.write_bytes(base64.b64decode(sample['content']))
            result=extraction.extract_document(file);self.assertIn('OCR',result['engines']);self.assertIn('9000',result['source']);self.assertIn('18000',result['source']);self.assertIn('양송이',result['source'])

    def test_cart_price_check_atomicity_and_duplicate_request(self):
        second=self.f.sell('catalog',name='후추',origin='국내',unit='g',pack=100,price=3000,allergens='없음',protein=0,sodium=0)['id']
        items=[{'sku':self.f.sku,'packs':2},{'sku':second,'packs':1}];preview=self.f.buy('cartPreview',items=items)
        self.assertEqual(preview['amount'],21000)
        placed=self.f.buy('cartPlace',items=items,signature=preview['signature'],confirmed=True,requestId='cart-once')
        self.assertEqual(placed,self.f.buy('cartPlace',items=items,signature=preview['signature'],confirmed=True,requestId='cart-once'))
        self.assertEqual(len(self.f.buy('dashboard')['거래']),2)
        with self.assertRaises(ValueError):self.f.buy('cartPreview',items=[items[0],items[0]])
        with self.assertRaises(ValueError):self.f.buy('cartPlace',items=items,signature='tampered',confirmed=True)

    def test_cart_uses_internal_approval_and_rejects_price_change(self):
        self.f.buy('approvalPolicy',enabled=1,finance_above=1000000,allow_self=0)
        items=[{'sku':self.f.sku,'packs':1}];preview=self.f.buy('cartPreview',items=items)
        r=self.f.buy('cartPlace',items=items,signature=preview['signature'],confirmed=True)
        self.assertEqual(r['mode'],'APPROVAL');self.assertEqual(len(self.f.buy('dashboard')['거래']),0)
        self.f.sell('catalogEdit',sku=self.f.sku,name='양송이',origin='국내',unit='g',pack=1000,price=9500,allergens='없음',protein=3,sodium=5)
        with self.assertRaises(ValueError):self.f.buy('cartPlace',items=items,signature=preview['signature'],confirmed=True)

    def test_cart_failure_rolls_back_all_orders(self):
        # The second row points to a forged approval, after the first row would be created.
        # Reusing a quote twice across different SKUs is also prohibited by normal order validation.
        items=[{'sku':self.f.sku,'packs':1},{'sku':'not-present','packs':1}]
        with self.assertRaises(ValueError):self.f.buy('cartPlace',items=items,signature='anything',confirmed=True)
        self.assertEqual(len(self.f.buy('dashboard')['거래']),0)

    def test_second_order_failure_rolls_back_the_first_order_and_its_notices(self):
        import trade
        second=self.f.sell('catalog',name='후추',origin='국내',unit='g',pack=100,price=3000,allergens='없음',protein=0,sodium=0)['id']
        items=[{'sku':self.f.sku,'packs':1},{'sku':second,'packs':1}];preview=self.f.buy('cartPreview',items=items);original=trade.order;calls=[]
        def fail_second(*args,**kwargs):
            calls.append(1)
            if len(calls)==2:raise ValueError('두 번째 발주 실패')
            return original(*args,**kwargs)
        before=self.f.buy('notifications')['unread']
        with patch.object(trade,'order',side_effect=fail_second),self.assertRaises(ValueError):self.f.buy('cartPlace',items=items,signature=preview['signature'],confirmed=True,requestId='failed-cart')
        self.assertEqual(len(calls),2);self.assertEqual(self.f.buy('dashboard')['거래'],[]);self.assertEqual(self.f.buy('notifications')['unread'],before)

    def test_finance_mapping_is_shared_with_other_members_of_the_company(self):
        self.f.buy('staff',member=4,role='FINANCE')
        connections.handle(self.root,4,'mapErp',{'org':self.f.buyer,'kind':'sku','local':self.f.sku,'external':'SHARED-CODE'})
        self.assertEqual(connections.handle(self.root,2,'status',{'org':self.f.buyer})['mappings'][0]['external_id'],'SHARED-CODE')

    def test_erp_queue_once_and_exact_readback(self):
        view=self.approved();job=self.queue(view);again=connections.queue_erp(self.root,2,self.f.buyer,{'doc':view['id'],'version':view['version'],'consent':True},self.g)
        self.assertEqual(job['id'],again['id']);connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.g.posts,1);self.assertEqual(self.status()['deliveries'][0]['state'],'VERIFIED')
        self.assertFalse(connections.erp_step(self.root,2,self.g))

    def test_erp_lost_response_only_reconciles_no_second_post(self):
        self.queue(self.approved());self.g.lost=True;connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.status()['deliveries'][0]['state'],'REVIEW');self.unlock();connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.g.posts,1);self.assertEqual(self.status()['deliveries'][0]['state'],'VERIFIED')

    def test_erp_readback_mismatch_never_overwrites(self):
        self.queue(self.approved());self.g.bad=True;connections.erp_step(self.root,2,self.g);self.unlock();connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.g.posts,1);self.assertEqual(self.status()['deliveries'][0]['error'],'ERP_READBACK')

    def test_manual_erp_retry_requires_missing_confirmation_and_retains_same_key(self):
        job=self.queue(self.approved());self.g.bad=True;connections.erp_step(self.root,2,self.g);self.g.records.clear();self.unlock()
        data={'org':self.f.buyer,'id':job['id']}
        with patch.object(connections,'ErpGateway',return_value=self.g):
            with self.assertRaises(ValueError):connections.handle(self.root,2,'retryErp',data)
            self.unlock();self.assertEqual(connections.handle(self.root,2,'retryErp',{**data,'confirmedMissing':True})['state'],'QUEUED')
        self.assertEqual(self.g.posts,1);self.g.bad=False;connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.status()['deliveries'][0]['state'],'VERIFIED');self.assertEqual(self.g.posts,2)
        with connections.connect(self.root,2) as db:self.assertEqual(len(self.g.records),1)

    def test_manual_erp_readback_holds_a_lease_and_cannot_overwrite_newer_work(self):
        job=self.queue(self.approved());self.g.lost=True;connections.erp_step(self.root,2,self.g);self.unlock();original=self.g.get
        def takeover(key):
            self.assertFalse(connections.erp_step(self.root,2,self.g))
            with connections.connect(self.root,2) as db:
                db.execute("UPDATE erp_delivery SET attempts=attempts+1,state='REVIEW' WHERE id=?",(job['id'],));db.commit()
            return original(key)
        with patch.object(connections,'ErpGateway',return_value=self.g),patch.object(self.g,'get',side_effect=takeover),self.assertRaises(ValueError):
            connections.handle(self.root,2,'retryErp',{'org':self.f.buyer,'id':job['id']})
        self.assertEqual(self.status()['deliveries'][0]['state'],'REVIEW');self.assertEqual(self.g.posts,1)

    def test_erp_worker_checks_revoked_membership_before_any_network_write(self):
        self.f.buy('staff',member=4,role='FINANCE');self.mappings();view=self.approved()
        # An approved document belongs to its owner, so use the owner's grant check to
        # simulate revocation at the worker boundary after a queue was accepted.
        self.queue(view)
        with patch.object(connections,'access',side_effect=ValueError('revoked')):connections.erp_step(self.root,2,self.g)
        self.assertEqual(self.g.posts,0);self.assertEqual(self.status()['deliveries'][0]['state'],'REVIEW')

    def test_erp_access_revocation_and_target_change_stop_network_writes(self):
        self.queue(self.approved());self.g.target='changed';connections.erp_step(self.root,2,self.g);self.assertEqual(self.g.posts,0)
        outsider=self.f.call(9,'register',name='제삼업체')['id']
        with self.assertRaises(ValueError):connections.handle(self.root,9,'status',{'org':self.f.buyer})
        self.assertEqual(connections.handle(self.root,9,'status',{'org':outsider})['deliveries'],[])

    def test_erp_requires_approved_version_consent_and_explicit_mapping(self):
        view=self.approved()
        with self.assertRaises(ValueError):connections.queue_erp(self.root,2,self.f.buyer,{'doc':view['id'],'version':view['version'],'consent':True},self.g)
        self.mappings()
        for extra in [{'consent':False},{'version':1}]:
            with self.assertRaises(ValueError):connections.queue_erp(self.root,2,self.f.buyer,{'doc':view['id'],'version':view['version'],'consent':True,**extra},self.g)

    def test_company_shared_approved_doc_is_readonly_and_revocable(self):
        view=self.approved();self.f.buy('staff',member=4,role='STORE')
        payload={'org':self.f.buyer,'doc':view['id'],'version':view['version'],'consent':True}
        connections.handle(self.root,2,'shareDocument',payload)
        shared=connections.handle(self.root,4,'sharedDocuments',{'org':self.f.buyer})['documents'][0]
        detail=connections.handle(self.root,4,'sharedDocument',{'org':self.f.buyer,**shared})
        self.assertTrue(detail['readonly']);self.assertEqual(detail['rows'][0]['sku'],self.f.sku)
        with self.assertRaises(ValueError):documents.handle(self.root,4,'get',{'id':view['id']})
        connections.handle(self.root,2,'unshareDocument',{'org':self.f.buyer,**shared})
        with self.assertRaises(ValueError):connections.handle(self.root,4,'sharedDocument',{'org':self.f.buyer,**shared})

    def test_company_share_cannot_expose_an_unapproved_or_other_company_doc(self):
        key=self.upload()
        with self.assertRaises(ValueError):connections.handle(self.root,2,'shareDocument',{'org':self.f.buyer,'doc':key,'version':1,'consent':True})
        view=self.approved();connections.handle(self.root,2,'shareDocument',{'org':self.f.buyer,'doc':view['id'],'version':view['version'],'consent':True})
        with self.assertRaises(ValueError):connections.handle(self.root,1,'sharedDocument',{'org':self.f.seller,'owner':2,'doc':view['id'],'version':view['version']})
        other=self.f.call(2,'register',name='다른 소속 업체')['id']
        with self.assertRaises(ValueError):connections.handle(self.root,2,'shareDocument',{'org':other,'doc':view['id'],'version':view['version'],'consent':True,'legacyAcknowledged':True})

    def test_report_separates_unpaid_and_mock_from_external_payout(self):
        self.f.buy('order',sku=self.f.sku,packs=2)
        report=self.f.buy('report',start='2000-01-01',end='2099-01-01')
        self.assertEqual(report['내역'][0]['주문미결제금액'],18000)
        self.assertEqual(report['내역'][0]['공급자지급완료금액'],0)
    def test_refund_adjusted_settlement_is_not_reported_as_unpaid(self):
        f=self.f;f.stock();order=f.buy('order',sku=f.sku,packs=2)['id'];f.sell('approve',id=order);f.buy('pay',id=order);f.sell('ship',id=order)
        shipment=f.buy('dashboard')['출고'][0]['id'];f.buy('receive',id=order,shipment=shipment,place=f.dest,qty=1000)
        claim=f.buy('requestChange',id=order,kind='SHORTAGE',qty=1000,reason='잔여 수량 미납 합의')['id'];f.sell('resolveClaim',id=claim,decision='ACCEPT',resolution='미납 확정')
        f.invoice(order,1);f.buy('settle',id=order)
        row=f.buy('report',start='2000-01-01',end='2099-01-01')['내역'][0]
        self.assertEqual((row['정산금액'],row['순결제금액'],row['주문미결제금액'],row['공급자미지급예정금액']),(9000,9000,0,0))


MAIL_ENV=dict(SMARTNF_BUSINESS_MAIL_ENABLED='true',SMARTNF_BUSINESS_MAIL_PROVIDER='gmail',SMARTNF_BUSINESS_MAIL_USER='synthetic@example.test',SMARTNF_BUSINESS_MAIL_PASSWORD='private-secret',SMARTNF_BUSINESS_MAIL_MEMBER='2',SMARTNF_BUSINESS_MAIL_START_UID='10')
class Mailbox:
    def __init__(self):self.seen=[];self.validity=b'100';self.fail=False;self.data=b'From: sample@example.test\r\nSubject: synthetic\r\nContent-Type: text/plain; charset=utf-8\r\n\r\ninvoice'
    def login(self,*args):return 'OK',[]
    def select(self,folder,readonly):assert readonly is True;return 'OK',[]
    def response(self,name):return name,[self.validity]
    def logout(self):pass
    def uid(self,*args):
        self.seen.append(args)
        if args[0]=='search':return 'OK',[b'9 10']
        if args[-1]=='(RFC822.SIZE)':return 'OK',[b'1 (RFC822.SIZE '+str(len(self.data)).encode()+b')']
        if self.fail:raise OSError('private-secret')
        return 'OK',[(b'BODY',self.data)]

class MailTests(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name);self.box=Mailbox()
        patcher=patch.dict(os.environ,MAIL_ENV);patcher.start();self.addCleanup(patcher.stop)
    def test_mail_peek_duplicate_control_and_no_ai_consent(self):
        self.assertEqual(connections.collect_mail(self.root,lambda host:self.box)['imported'],1)
        self.assertEqual(connections.collect_mail(self.root,lambda host:self.box)['imported'],0)
        self.assertIn(('fetch','10','(BODY.PEEK[])'),self.box.seen)
        with documents.connect(self.root,2) as db:self.assertEqual(db.execute('SELECT ai FROM doc_job').fetchone()[0],0)
    def test_failed_mail_can_be_requeued_without_changing_the_cursor(self):
        self.box.fail=True;connections.collect_mail(self.root,lambda host:self.box)
        with connections.connect(self.root,2) as db:db.execute("UPDATE mailbox_item SET state='RETRY'");db.commit()
        self.box.fail=False;self.assertEqual(connections.collect_mail(self.root,lambda host:self.box)['imported'],1)
        with connections.connect(self.root,2) as db:self.assertEqual(db.execute('SELECT last_uid FROM mailbox_cursor').fetchone()[0],10)
    def test_uidvalidity_change_holds_instead_of_reimporting(self):
        connections.collect_mail(self.root,lambda host:self.box);self.box.validity=b'101'
        with self.assertRaises(connections.ConnectionError) as e:connections.collect_mail(self.root,lambda host:self.box)
        self.assertEqual(e.exception.code,'MAIL_UIDVALIDITY_CHANGED')
    def test_metadata_check_never_downloads_mail_and_cursor_reset_requires_changed_identity(self):
        with patch.dict(os.environ,SMARTNF_BUSINESS_MAIL_ENABLED='false'):
            info=connections.mail_info(lambda host:self.box);self.assertEqual(info['UIDVALIDITY'],100);self.assertEqual(self.box.seen,[])
        connections.collect_mail(self.root,lambda host:self.box)
        with self.assertRaises(ValueError):connections.reset_mail(self.root,'100',10,lambda host:self.box)
        self.box.validity=b'101';self.assertTrue(connections.reset_mail(self.root,'101',20,lambda host:self.box)['reset'])
    def test_oversize_mail_is_recorded_without_body_download(self):
        self.box.data=b'x'*5_000_001;connections.collect_mail(self.root,lambda host:self.box)
        self.assertFalse(any(row[-1]=='(BODY.PEEK[])' for row in self.box.seen))
    def test_outlook_requires_oauth_and_sends_only_sasl_token_not_password(self):
        with patch.dict(os.environ,SMARTNF_BUSINESS_MAIL_PROVIDER='outlook',SMARTNF_BUSINESS_MAIL_OAUTH_TOKEN=''):
            with self.assertRaises(connections.ConnectionError):connections.mail_settings()
        auth=[]
        def authenticate(mechanism,callback):auth.append((mechanism,callback(b''),callback(b'error')))
        self.box.authenticate=authenticate
        with patch.dict(os.environ,SMARTNF_BUSINESS_MAIL_PROVIDER='outlook',SMARTNF_BUSINESS_MAIL_OAUTH_TOKEN='token-for-test'):
            connections.collect_mail(self.root,lambda host:self.box)
        self.assertEqual(auth[0][0],'XOAUTH2');self.assertIn(b'auth=Bearer token-for-test',auth[0][1]);self.assertNotIn(b'private-secret',auth[0][1]);self.assertEqual(auth[0][2],b'')
    def test_disabled_mail_and_erp_do_no_network_and_hide_credentials(self):
        with patch.dict(os.environ,SMARTNF_BUSINESS_MAIL_ENABLED='false',SMARTNF_BUSINESS_ERP_ENABLED='false'),patch.object(connections.socket,'getaddrinfo',side_effect=AssertionError('no DNS')):
            text=json.dumps(connections.readiness());self.assertNotIn('private-secret',text);self.assertEqual(connections.work(self.root)['mailImported'],0)

class ErpProtocolTests(unittest.TestCase):
    def test_https_host_allowlist_and_private_dns_are_enforced(self):
        env=dict(SMARTNF_BUSINESS_ERP_ENABLED='true',SMARTNF_BUSINESS_ERP_URL='https://erp.example.test/api',SMARTNF_BUSINESS_ERP_HOSTS='erp.example.test',SMARTNF_BUSINESS_ERP_TOKEN='private-secret',SMARTNF_BUSINESS_ERP_ORG='B-ORG')
        with patch.dict(os.environ,env),patch.object(connections.socket,'getaddrinfo',return_value=[(None,None,None,None,('127.0.0.1',443))]):
            with self.assertRaises(connections.ConnectionError):connections.ErpGateway()
        for url in ['http://erp.example.test','https://other.example.test','https://user:pass@erp.example.test','https://erp.example.test/?key=secret']:
            with self.subTest(url=url),patch.dict(os.environ,{**env,'SMARTNF_BUSINESS_ERP_URL':url}):
                with self.assertRaises(connections.ConnectionError):connections.erp_settings(resolve=False)
    def test_http_404_is_not_proof_of_missing_without_the_contract_marker(self):
        gateway=object.__new__(connections.ErpGateway);gateway.url='https://erp.example.test';gateway.token='private-secret'
        class Opener:
            def __init__(self,body):self.body=body
            def open(self,*args,**kwargs):raise urllib.error.HTTPError('https://erp',404,'error',{},io.BytesIO(self.body))
        with patch.object(connections.urllib.request,'build_opener',return_value=Opener(b'not found private-secret')):
            with self.assertRaises(connections.ConnectionError):gateway.get('key')
        with patch.object(connections.urllib.request,'build_opener',return_value=Opener(b'{"code":"RECORD_NOT_FOUND","idempotencyKey":"key"}')):self.assertIsNone(gateway.get('key'))

if __name__=='__main__':unittest.main()
