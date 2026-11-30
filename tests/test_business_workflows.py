import base64
from datetime import date, timedelta
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
from test_business_trade import TradeFlow
import trade
import trade_payments as pg
import trade_jobs as jobs
import trade_integrations as integrations
import trade_store as store
import storage_admin as backup
import documents

class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.f=TradeFlow(methodName='test_purchase_to_settlement');self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.path=self.f.root/'trade.db'
    def test_purchase_approval_permissions_freeze_and_replay(self):
        f=self.f;f.buy('approvalPolicy',enabled=1,finance_above=10000,allow_self=0)
        with self.assertRaises(ValueError):f.buy('order',sku=f.sku,packs=2)
        key=f.buy('purchaseRequest',sku=f.sku,packs=2)['id']
        with self.assertRaises(ValueError):f.buy('reviewPurchase',id=key,decision='APPROVED',reason='검토')
        f.buy('staffUpdate',member=3,role='APPROVER')
        with self.assertRaises(ValueError):f.call(3,'reviewPurchase',org=f.buyer,id=key,decision='APPROVED',reason='고액')
        f.buy('staffUpdate',member=3,role='FINANCE')
        f.call(3,'reviewPurchase',org=f.buyer,id=key,decision='APPROVED',reason='예산 확인')
        result=f.buy('placeApprovedOrder',id=key,requestId='once');self.assertEqual(result,f.buy('placeApprovedOrder',id=key,requestId='once'))
        with self.assertRaises(ValueError):f.buy('placeApprovedOrder',id=key)
        key=f.buy('purchaseRequest',sku=f.sku,packs=1)['id'];f.call(3,'reviewPurchase',org=f.buyer,id=key,decision='APPROVED',reason='확인')
        with pg.transaction(self.path) as db:db.execute('UPDATE sku SET price=10000 WHERE id=?',(f.sku,))
        with self.assertRaisesRegex(ValueError,'변경'):f.buy('placeApprovedOrder',id=key)
    def test_join_and_last_administrator(self):
        f=self.f;request=f.call(4,'joinOrg',org=f.buyer)['id']
        with self.assertRaises(ValueError):f.call(4,'dashboard',org=f.buyer)
        f.buy('reviewJoin',id=request,decision='APPROVED',role='BUY')
        self.assertTrue(f.call(4,'dashboard',org=f.buyer))
        with self.assertRaises(ValueError):f.call(4,'staffUpdate',org=f.buyer,member=4,role='ADMIN')
        with self.assertRaises(ValueError):f.buy('revokeStaff',member=2)
        f.buy('revokeStaff',member=4)
        with self.assertRaises(ValueError):f.call(4,'dashboard',org=f.buyer)
    def test_partial_shipping_and_shortage_release(self):
        f=self.f;f.stock();oid=f.buy('order',sku=f.sku,packs=2)['id'];f.sell('approve',id=oid);f.buy('pay',id=oid)
        f.sell('ship',id=oid,qty=700)
        self.assertEqual(f.buy('dashboard')['거래'][0]['state'],'PARTIAL_SHIPPED')
        shipment=f.buy('dashboard')['출고'][0]['id'];f.buy('receive',id=oid,shipment=shipment,place=f.dest,qty=700)
        claim=f.buy('requestChange',id=oid,kind='SHORTAGE',qty=1300,reason='잔여 미납 합의')['id']
        f.sell('resolveClaim',id=claim,decision='ACCEPT',resolution='미납 확정')
        stock=sum(r['qty'] for r in f.sell('dashboard')['재고']);self.assertEqual(stock,1300)
        with self.assertRaises(ValueError):f.sell('ship',id=oid)
    def test_partial_shipping_same_lot_from_multiple_warehouses(self):
        f=self.f;lot=f.stock();second=f.sell('warehouse',name='보조',zone='냉장')['id']
        f.sell('transfer',lot=lot,place=f.out,toPlace=second,qty=1000,reference='창고 분리')
        oid=f.buy('order',sku=f.sku,packs=2)['id'];f.sell('approve',id=oid);f.buy('pay',id=oid)
        f.sell('ship',id=oid,qty=1500);f.sell('ship',id=oid,qty=500)
        self.assertEqual(sum(r['qty'] for r in f.buy('dashboard')['출고']),2000)
        self.assertEqual(f.buy('dashboard')['거래'][0]['state'],'SHIPPED')
    def test_evidence_and_dispute_isolation(self):
        f=self.f;oid=f.buy('order',sku=f.sku,packs=1)['id'];raw=base64.b64encode(b'%PDF-1.4\nhello').decode()
        proof=f.buy('evidenceUpload',id=oid,kind='검수',name='../proof.pdf',content=raw)['id']
        self.assertEqual(f.sell('evidenceDownload',id=proof)['name'],'proof.pdf')
        stranger=f.call(5,'register',name='다른 업체')['id']
        with self.assertRaises(ValueError):f.call(5,'evidenceDownload',org=stranger,id=proof)
        dispute=f.buy('openDispute',id=oid,reason='규격 확인')['id']
        with self.assertRaises(ValueError):f.sell('approve',id=oid)
        f.buy('proposeDispute',id=dispute,resolution='규격 확인 완료 후 진행')
        with self.assertRaises(ValueError):f.buy('acceptDispute',id=dispute)
        f.sell('acceptDispute',id=dispute);f.sell('approve',id=oid)
    def test_meal_units_stock_and_once(self):
        f=self.f;f.stock();due=(date.today()+timedelta(days=10)).isoformat()
        batch=f.buy('mealBatch',people=10,delivery=due,items=[dict(sku=f.sku,perPerson='0.1',unit='kg'),dict(sku=f.sku,perPerson='50',unit='g')])
        item=batch['소요량'][0];self.assertEqual((item['needed'],item['shortage'],item['packs']),(1500,1500,2))
        created=f.buy('mealPurchases',id=batch['id'],requestId='meal-once');self.assertEqual(len(created['구매 요청']),1)
        self.assertEqual(created,f.buy('mealPurchases',id=batch['id'],requestId='meal-once'))
        with self.assertRaises(ValueError):f.buy('mealBatch',people=2,delivery=due,items=[dict(sku=f.sku,perPerson=1,unit='ml')])
    def test_labels_and_lot_scope(self):
        f=self.f;lot=f.stock();self.assertEqual(f.sell('scan',barcode=lot)['로트']['id'],lot)
        label=f.sell('barcodeLabel',barcode=lot);self.assertIn(b'<svg',base64.b64decode(label['svg']))
        with self.assertRaises(ValueError):f.buy('lotTrace',barcode=lot)
        self.assertTrue(f.sell('lotTrace',barcode=lot)['내 재고 이동'])
    def test_campaign_deadline_and_prepaid_cancel(self):
        f=self.f;f.stock();today=date.today().isoformat();due=(date.today()+timedelta(days=20)).isoformat()
        campaign=f.sell('campaign',sku=f.sku,target=2,capacity=5,deadline=today,delivery=due)['id']
        f.sell('campaignTerms',id=campaign,prepay=1,cancel_terms='목표 미달 전액 취소')
        with self.assertRaises(ValueError):f.buy('pledge',id=campaign,qty=1)
        f.buy('pledge',id=campaign,qty=1,agree_prepay=1)
        oid=f.buy('dashboard')['거래'][0]['id'];f.sell('approve',id=oid);f.buy('pay',id=oid)
        with self.assertRaises(ValueError):f.sell('ship',id=oid)
        f.sell('close',id=campaign);result=jobs.run(self.path);self.assertEqual(result['cancelled'],1)
        self.assertEqual(f.buy('dashboard')['거래'][0]['state'],'CANCELLED')
        self.assertEqual(jobs.run(self.path)['cancelled'],0)
    def test_document_failure_retry_and_rule_rows(self):
        root=self.f.root
        with patch.object(documents,'extract',side_effect=FileNotFoundError):
            doc=documents.handle(root,2,'upload',dict(name='image.png',content=base64.b64encode(b'image').decode()))['id']
        failed=documents.handle(root,2,'get',dict(id=doc));self.assertEqual(failed['state'],'FAILED_EXTRACTION')
        source='거래처\t품목\tSKU\t수량\t단가\t세금\t합계\n산지\t양송이\t'+self.f.sku+'\t2\t9000\t0\t18000'
        with patch.object(documents,'extract',return_value=source):documents.handle(root,2,'retryExtraction',dict(id=doc,version=1))
        got=documents.handle(root,2,'get',dict(id=doc));self.assertEqual((got['state'],got['version'],len(got['rows'])),('REVIEW',2,1))
        with self.assertRaises(ValueError):documents.handle(root,2,'approve',dict(id=doc,version=1,rows=got['rows']))
        documents.handle(root,2,'approve',dict(id=doc,version=2,rows=got['rows']))
    def test_encrypted_backup_roundtrip_and_nonempty_guard(self):
        with patch.dict(os.environ,SMARTNF_BACKUP_KEY='11'*32):
            with pg.transaction(self.path) as db:data=backup.export_data(db)
            file=self.f.root/'backup.snfbak';backup.write_backup(data,file)
            self.assertNotIn(self.f.buyer.encode(),file.read_bytes())
            restored=backup.read_backup(file)
            with pg.transaction(self.f.root/'restore.db') as db:backup.import_data(db,restored)
            with pg.transaction(self.f.root/'restore.db') as db:
                with self.assertRaises(ValueError):backup.import_data(db,restored)
            with patch.dict(os.environ,SMARTNF_BACKUP_KEY='22'*32):
                with self.assertRaises(Exception):backup.read_backup(file)
    def test_mysql_translation_preserves_column_names_and_literals(self):
        sql="INSERT INTO stock VALUES(?,?,?,0) ON CONFLICT(org,place,lot) DO UPDATE SET qty=excluded.qty"
        translated=store.translate(sql,store.metadata())
        self.assertIn('`b2b_stock`(`org`,`place`,`lot`,`qty`)',translated)
        self.assertIn('ON DUPLICATE KEY UPDATE',translated);self.assertNotIn('b2b_org',translated)
        self.assertEqual(store.translate("SELECT org FROM stock WHERE reason='from org ?' AND lot=?",store.metadata()),"SELECT org FROM `b2b_stock` WHERE reason='from org ?' AND lot=%s")
    def test_payout_jwe_and_live_key_rejection(self):
        with patch.dict(os.environ,SMARTNF_TOSS_PAYOUT_SECRET_KEY='live_sk_no',SMARTNF_TOSS_PAYOUT_SECURITY_KEY='11'*32):
            with self.assertRaises(ValueError):integrations.PayoutGateway()
        with patch.dict(os.environ,SMARTNF_TOSS_PAYOUT_SECRET_KEY='test_sk_example',SMARTNF_TOSS_PAYOUT_SECURITY_KEY='11'*32):
            gateway=integrations.PayoutGateway();payload=[{'amount':{'currency':'KRW','value':1000}}];encrypted=gateway.encrypt(payload)
            self.assertEqual(gateway.decrypt(encrypted),payload)
            with self.assertRaises(Exception):gateway.decrypt(encrypted[:-4]+'abcd')
    def test_tracking_minimum_data_and_rate_limit(self):
        f=self.f;f.stock();oid=f.buy('order',sku=f.sku,packs=1)['id'];f.sell('approve',id=oid);f.buy('pay',id=oid);f.sell('ship',id=oid)
        shipment=f.buy('dashboard')['출고'][0]['id'];delivery=f.sell('deliveryRegister',shipment=shipment,carrier='04',tracking='1234567890')['id']
        seen=[]
        def remote(body):seen.append(body);return dict(result='Y',invoiceNo='1234567890',level=3,complete=False,receiverName='비공개',trackingDetails=[dict(timeString='2026-11-19 14:00',kind='이동',where='허브',telno='비공개')])
        self.assertTrue(integrations.carrier_one(self.path,delivery,remote));self.assertFalse(integrations.carrier_one(self.path,delivery,remote));self.assertEqual(len(seen),1)
        self.assertNotIn('비공개',json.dumps(f.buy('workflowDashboard'),ensure_ascii=False))

    def pg_settled(self):
        from test_business_payments import PaymentTests
        payment=PaymentTests(methodName='test_prepare_capture_and_retry');payment.setUp();self.addCleanup(payment.doCleanups)
        f=payment.flow;p=payment.prepare();payment.confirm(p);f.sell('ship',id=payment.order)
        for shipment in f.buy('dashboard')['출고']:f.buy('receive',id=payment.order,shipment=shipment['id'],place=f.dest,qty=shipment['qty'])
        f.invoice(payment.order,2);f.buy('settle',id=payment.order)
        return payment
    def test_post_settlement_return_keeps_revisions_and_delta(self):
        p=self.pg_settled();f=p.flow;oid=p.order
        claim=f.buy('requestChange',id=oid,kind='RETURN',qty=1000,reason='정산 후 반품')['id'];f.sell('resolveClaim',id=claim,decision='ACCEPT',resolution='수령 확인')
        f.invoice(oid,1);p.pg('refund',id=oid);f.buy('settle',id=oid)
        dashboard=f.buy('workflowDashboard');statements=dashboard['정산 명세']
        self.assertEqual(sorted(s['payable'] for s in statements),[9000,18000])
        self.assertEqual(sorted(r['state'] for r in dashboard['지급 요청']),['DRAFT','SUPERSEDED'])
        self.assertEqual(sum(r['amount'] for r in f.buy('dashboard')['정산원장'] if r['kind']=='PG 정산 예정'),9000)
    def test_unknown_payout_is_held_and_reconciled_without_resubmission(self):
        p=self.pg_settled();f=p.flow;path=f.root/'trade.db';request=f.buy('workflowDashboard')['지급 요청'][0]
        f.sell('payoutProfile',seller_ref='seller-test')
        with self.assertRaises(ValueError):f.buy('payoutApprove',id=request['id'],_siteAdmin=False)
        f.buy('payoutApprove',id=request['id'],_siteAdmin=True)
        with self.assertRaises(ValueError):f.buy('requestChange',id=p.order,kind='RETURN',qty=1000,reason='보류')
        class Provider:
            def __init__(self):self.posts=0
            def request(self,method,path,payload=None,idem=None):
                if path.startswith('/v2/sellers/'):return {'id':'seller-test','status':'APPROVED'}
                if method=='POST':self.posts+=1;raise TimeoutError()
                return dict(id='external1',refPayoutId=request['id'],destination='seller-test',amount=dict(currency='KRW',value=18000),status='COMPLETED')
        provider=Provider()
        integrations.process_outboxes(path,payout_gateway=provider);integrations.process_outboxes(path,payout_gateway=provider)
        self.assertEqual(provider.posts,1);self.assertEqual(f.buy('workflowDashboard')['지급 요청'][0]['state'],'REVIEW')
        f.buy('payoutReconcile',id=request['id'],external_ref='external1',_siteAdmin=True)
        integrations.process_outboxes(path,payout_gateway=provider)
        self.assertEqual(f.buy('workflowDashboard')['지급 요청'][0]['state'],'COMPLETED');self.assertEqual(provider.posts,1)
        claim=f.buy('requestChange',id=p.order,kind='RETURN',qty=1000,reason='지급 후 반품')['id'];f.sell('resolveClaim',id=claim,decision='ACCEPT',resolution='수령 확인')
        f.invoice(p.order,1);p.pg('refund',id=p.order);f.buy('settle',id=p.order)
        self.assertEqual(sorted(r['amount'] for r in f.buy('workflowDashboard')['지급 요청']),[-9000,18000])
        self.assertIn('RECOVERABLE',[r['state'] for r in f.buy('workflowDashboard')['지급 요청']])
    def test_multisku_invoice_allocates_each_row_once(self):
        f=self.f;second=f.sell('catalog',name='후추',origin='국내',unit='g',pack=100,price=3000,allergens='없음',protein=1,sodium=0)['id'];f.stock()
        f.sell('stock',sku=second,place=f.out,producerLot='B',expires='2099-01-01',qty=500)
        orders=[]
        for sku in (f.sku,second):
            oid=f.buy('order',sku=sku,packs=1)['id'];f.sell('approve',id=oid);f.buy('pay',id=oid);f.sell('ship',id=oid)
            shipment=next(s for s in f.buy('dashboard')['출고'] if s['ord']==oid);f.buy('receive',id=oid,shipment=shipment['id'],place=f.dest,qty=shipment['qty']);orders.append(oid)
        doc=documents.handle(f.root,2,'upload',dict(name='multi.txt',content=base64.b64encode(b'first\nsecond').decode()))['id']
        document_rows=[dict(supplier='산지',item=name,sku=sku,qty=1,unitPrice=price,tax=0,total=price,line=i+1)for i,(name,sku,price) in enumerate([('양송이',f.sku,9000),('후추',second,3000)])]
        documents.handle(f.root,2,'approve',dict(id=doc,version=1,rows=document_rows))
        for oid in orders:self.assertEqual(f.buy('invoice',id=oid,doc=doc)['청구 차이'],0)
        with pg.transaction(self.path) as db:self.assertEqual(db.execute('SELECT count(*) FROM invoice_allocation').fetchone()[0],2)

class ExpirationTests(unittest.TestCase):
    def setUp(self):
        from test_business_payments import PaymentTests
        self.f=PaymentTests(methodName='test_prepare_capture_and_retry');self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.prepared=self.f.prepare()
    def test_not_found_releases_and_done_recovers(self):
        p=self.prepared
        self.assertTrue(jobs.expire_prepared(self.f.db,p['id'],self.f.gateway,force=True))
        self.assertEqual(self.f.flow.buy('dashboard')['거래'][0]['state'],'APPROVED')
    def test_provider_failure_retains_reservation(self):
        class Failing:
            def request(self,*a,**k):raise pg.GatewayError(503)
        with self.assertRaises(Exception):jobs.expire_prepared(self.f.db,self.prepared['id'],Failing(),force=True)
        self.assertEqual(self.f.flow.buy('dashboard')['거래'][0]['state'],'PAYMENT_PENDING')
    def test_provider_capture_must_not_release(self):
        p=self.prepared
        class Captured:
            def request(self,*a,**k):return dict(paymentKey='key',orderId=p['orderId'],totalAmount=p['amount'],balanceAmount=p['amount'],currency='KRW',status='DONE',method='카드')
        self.assertFalse(jobs.expire_prepared(self.f.db,p['id'],Captured(),force=True))
        self.assertEqual(self.f.flow.buy('dashboard')['거래'][0]['state'],'PAID')

if __name__=='__main__':unittest.main()
