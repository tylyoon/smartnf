import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
import uuid
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import trade_checkout as checkout
import trade_payments as pg
import trade_jobs
import storage_admin
import test_business_trade as fixture
import test_business_payments as payments_fixture


class CheckoutTests(unittest.TestCase):
    def setUp(self):
        self.flow=fixture.TradeFlow('test_purchase_to_settlement');self.flow.setUp();self.addCleanup(self.flow.doCleanups)
        self.path=self.flow.root/'trade.db';self.flow.stock()
        self.env=patch.dict(os.environ,SMARTNF_TOSS_CLIENT_KEY='test_gck_example',SMARTNF_TOSS_SECRET_KEY='test_gsk_example',SMARTNF_BACKUP_KEY='7'*64)
        self.env.start();self.addCleanup(self.env.stop);self.gateway=payments_fixture.TestGateway()
        self.oid=self.order()

    def order(self,packs=1):
        oid=self.flow.buy('order',sku=self.flow.sku,packs=packs)['id'];self.flow.sell('approve',id=oid);return oid

    def call(self,action,member=2,**d):
        d.setdefault('org',self.flow.buyer)
        return checkout.process(self.path,member,action,d,gateway=self.gateway)

    def plan(self,percent=30):
        p=self.call('planSet',member=1,org=self.flow.seller,id=self.oid,percent=percent,deposit_due='2090-01-01',balance_due='2090-01-02',revision=0)
        self.call('planAccept',id=self.oid,revision=p['revision'],confirmed=True)
        return p

    def prepare(self,ids=None,token=None):
        d={'orders':ids or [self.oid]};p=self.call('checkoutPreview',**d)
        return self.call('checkoutPrepare',**d,signature=p['signature'],confirmed=True,requestId=token or uuid.uuid4().hex)

    def capture(self,c,key=None):
        return self.call('checkoutConfirm',orderId=c['orderId'],paymentKey=key or uuid.uuid4().hex,amount=c['amount'])

    def record(self,oid=None):
        return next(o for o in self.flow.buy('dashboard')['거래'] if o['id']==(oid or self.oid))

    def sync_refunds(self):
        with pg.transaction(self.path) as db:
            records=[dict(r) for r in db.execute("SELECT * FROM checkout WHERE state='REFUNDING'")]
        for c in records:self.call('checkoutSync',orderId=c['pg_order'])

    def refund(self,oid=None,kind='CANCEL',amount=None):
        oid=oid or self.oid
        with pg.transaction(self.path) as db:
            s=checkout.summary(db,oid)
        return self.call('checkoutRefund',id=oid,kind=kind,amount=amount if amount is not None else s['captured']-s['refunded'],confirmed=True)

    def test_deposit_balance_exact_and_no_double_inventory_reservation(self):
        self.plan();c=self.prepare();self.assertEqual(c['amount'],2700);self.capture(c)
        self.assertEqual(self.record()['state'],'DEPOSIT_PAID')
        with self.assertRaises(ValueError):self.flow.sell('ship',id=self.oid)
        with self.assertRaises(ValueError):self.flow.buy('pay',id=self.oid)
        c=self.prepare();self.assertEqual(c['amount'],6300);self.capture(c)
        self.assertEqual((self.record()['paid'],self.record()['state']),(9000,'PAID'))
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)
        self.flow.sell('ship',id=self.oid)

    def test_unaccepted_terms_and_legacy_pg_bypass_rejected(self):
        self.call('planSet',member=1,org=self.flow.seller,id=self.oid,percent=30,deposit_due='2090-01-01',balance_due='2090-01-02',revision=0)
        for action in ('checkoutPreview','checkoutPrepare'):
            with self.assertRaises(ValueError):self.call(action,orders=[self.oid],requestId='a')
        with self.assertRaises(ValueError):pg.process(self.path,2,'prepare',{'org':self.flow.buyer,'id':self.oid})
        with self.assertRaises(ValueError):self.flow.buy('pay',id=self.oid)
        self.assertEqual(self.gateway.requests,[])

    def test_rounding_and_immutable_money_after_deposit(self):
        with pg.transaction(self.path) as db:db.execute('UPDATE orders SET price=1001 WHERE id=?',(self.oid,))
        self.plan(33);c=self.prepare();self.assertEqual(c['amount'],331);self.capture(c)
        self.assertEqual(self.prepare()['amount'],670)
        with self.assertRaises(ValueError):self.call('planSet',member=1,org=self.flow.seller,id=self.oid,percent=40,deposit_due='2090-01-01',balance_due='2090-01-02',revision=1)

    def test_bundle_atomic_capture_allocates_exact_order_and_shipping(self):
        second=self.order()
        with pg.transaction(self.path) as db:db.execute('UPDATE order_terms SET shipping=1500 WHERE id=?',(second,))
        c=self.prepare([self.oid,second]);self.assertEqual(c['amount'],19500);self.capture(c,'bundle')
        self.assertEqual(self.record()['paid'],9000);self.assertEqual(self.record(second)['paid'],10500)
        self.assertEqual(sum(1 for x in self.gateway.requests if x[0]=='POST'),1)
        self.capture(c,'bundle')
        self.assertEqual(sum(x['amount'] for x in self.flow.buy('dashboard')['정산원장']),19500)

    def test_duplicate_request_and_conflicting_selection_are_durable(self):
        preview=self.call('checkoutPreview',orders=[self.oid]);data=dict(orders=[self.oid],signature=preview['signature'],confirmed=True,requestId='stable')
        first=self.call('checkoutPrepare',**data);again=self.call('checkoutPrepare',**data);self.assertEqual(first['id'],again['id'])
        with self.assertRaises(ValueError):self.call('checkoutPrepare',**{**data,'signature':'changed'})
        with self.assertRaises(ValueError):self.call('checkoutPreview',orders=[self.oid,self.oid])

    def test_one_bad_order_rolls_back_all_stock_and_locks(self):
        second=self.order(packs=2);p=self.call('checkoutPreview',orders=[self.oid,second])
        with self.assertRaises(ValueError):self.call('checkoutPrepare',orders=[self.oid,second],signature=p['signature'],confirmed=True,requestId='overstock')
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)
        with pg.transaction(self.path) as db:self.assertEqual(db.execute('SELECT count(*) FROM checkout').fetchone()[0],0)

    def test_permission_and_amount_tampering_do_not_call_provider(self):
        with self.assertRaises(ValueError):self.call('checkoutPreview',member=1,orders=[self.oid])
        c=self.prepare()
        with self.assertRaises(ValueError):self.call('checkoutConfirm',orderId=c['orderId'],paymentKey='bad',amount=1)
        with self.assertRaises(ValueError):self.call('checkoutStatus',member=1,org=self.flow.seller,orderId=c['orderId'])
        self.assertEqual(self.gateway.requests,[])

    def test_timeout_after_capture_recovers_without_second_post(self):
        c=self.prepare();self.gateway.timeout_once=True
        with self.assertRaises(ValueError):self.capture(c,'committed')
        self.assertEqual(self.record()['state'],'CHECKOUT_PENDING')
        r=self.call('checkoutSync',orderId=c['orderId']);self.assertEqual(r['state'],'PAID')
        self.assertEqual(sum(x[0]=='POST' for x in self.gateway.requests),1)
        self.assertEqual(self.record()['paid'],9000)

    def test_unknown_result_never_causes_automatic_new_charge(self):
        c=self.prepare()
        with self.assertRaises(ValueError):self.call('checkoutSync',orderId=c['orderId'])
        self.assertEqual(sum(x[0]=='POST' for x in self.gateway.requests),0)
        with self.assertRaises(ValueError):self.flow.buy('cancel',id=self.oid)

    def test_order_specific_partial_refund_keeps_other_order_paid(self):
        second=self.order();c=self.prepare([self.oid,second]);self.capture(c)
        self.assertEqual(self.refund()['amount'],9000);self.sync_refunds()
        self.assertEqual(self.record()['state'],'CANCELLED');self.assertEqual(self.record(second)['state'],'PAID')
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)
        self.call('checkoutSync',orderId=c['orderId'])
        self.assertEqual(sum(r['amount'] for r in self.flow.buy('dashboard')['정산원장'] if r['kind']=='PG 테스트 환불'),-9000)

    def test_deposit_only_cancel_refunds_paid_amount_without_forfeiture(self):
        self.plan();self.capture(self.prepare());self.refund();self.sync_refunds()
        self.assertEqual(self.record()['state'],'CANCELLED');self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)
        self.assertEqual(sum(r['amount'] for r in self.flow.buy('dashboard')['정산원장']),0)

    def test_cancel_after_two_installments_refunds_both_exactly_once(self):
        self.plan();self.capture(self.prepare());self.capture(self.prepare());self.assertEqual(self.refund()['queued'],2);self.sync_refunds()
        self.assertEqual(self.record()['state'],'CANCELLED');self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)
        self.assertEqual(sum(r['amount'] for r in self.flow.buy('dashboard')['정산원장']),0)

    def test_refund_commit_timeout_reconciles_without_double_cancel(self):
        c=self.prepare();self.capture(c);self.refund();self.gateway.refund_timeout=True
        with self.assertRaises(ValueError):self.sync_refunds()
        self.call('checkoutSync',orderId=c['orderId']);self.assertEqual(self.record()['state'],'CANCELLED')
        self.assertEqual(sum(x[0]=='POST' and x[1].endswith('/cancel') for x in self.gateway.requests),1)

    def test_external_unallocated_refund_stays_review_and_blocks_shipping(self):
        c=self.prepare();self.capture(c,'external');self.gateway.payments['external'].update(balanceAmount=8000,status='PARTIAL_CANCELED')
        with self.assertRaises(ValueError):self.call('checkoutSync',orderId=c['orderId'])
        with self.assertRaises(ValueError):self.flow.sell('ship',id=self.oid)
        self.assertEqual(self.record()['checkout_funding']['refunded'],0)

    def test_release_and_reprepare_preserve_stock_conservation(self):
        for _ in range(2):
            c=self.prepare();self.call('checkoutRelease',orderId=c['orderId']);self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)
        self.capture(self.prepare());self.flow.sell('ship',id=self.oid)
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)

    def test_release_queries_remote_and_never_discards_uncertain_capture(self):
        c=self.prepare();self.gateway.timeout_once=True
        with self.assertRaises(ValueError):self.capture(c,'already-paid')
        with self.assertRaises(ValueError):self.call('checkoutRelease',orderId=c['orderId'])
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)
        self.call('checkoutSync',orderId=c['orderId']);self.assertEqual(self.record()['state'],'PAID')

    def test_deadline_rejects_new_charge_and_alerts_once_without_forfeit(self):
        self.plan();self.capture(self.prepare())
        with pg.transaction(self.path) as db:db.execute("UPDATE payment_plan SET balance_due='2000-01-01' WHERE ord=?",(self.oid,))
        with self.assertRaises(ValueError):self.prepare()
        checkout.maintenance(self.path,self.gateway);checkout.maintenance(self.path,self.gateway)
        notices=self.flow.buy('notifications')['notifications'];self.assertEqual(sum('기한이 지났습니다' in n['message'] for n in notices),1)
        self.assertEqual(self.record()['paid'],2700);self.assertEqual(self.record()['state'],'DEPOSIT_PAID')

    def test_partial_receipt_refund_and_settlement_preserve_per_order_accounting(self):
        with pg.transaction(self.path) as db:db.execute('UPDATE orders SET qty=2000 WHERE id=?',(self.oid,))
        self.capture(self.prepare());self.flow.sell('ship',id=self.oid)
        ship=self.flow.buy('dashboard')['출고'][0]['id'];self.flow.buy('receive',id=self.oid,shipment=ship,place=self.flow.dest,qty=1000)
        self.flow.invoice(self.oid,1);claim=self.flow.buy('requestChange',id=self.oid,kind='SHORTAGE',qty=1000,reason='부족')['id'];self.flow.sell('resolveClaim',id=claim,decision='ACCEPT',resolution='합의')
        with self.assertRaises(ValueError):self.flow.buy('settle',id=self.oid)
        self.refund(kind='ADJUST',amount=9000);self.sync_refunds();self.flow.buy('settle',id=self.oid)
        ledger=self.flow.buy('dashboard')['정산원장'];self.assertEqual(sum(x['amount'] for x in ledger if x['kind']=='PG 정산 예정'),9000)

    def test_schema35_backup_restores_installments_pending_refund_and_alerts(self):
        self.plan();self.capture(self.prepare());self.refund()
        with pg.transaction(self.path) as db:data=storage_admin.export_data(db)
        target=self.flow.root/'test.snfbak';storage_admin.write_backup(data,target)
        before=self.path.read_bytes();result=storage_admin.restore_drill(target)
        self.assertTrue(result['valuesMatched']);self.assertFalse(result['productionWritten']);self.assertEqual(before,self.path.read_bytes())

    def test_old34_backups_upgrade_with_new_tables_empty(self):
        with pg.transaction(self.path) as db:data=storage_admin.export_data(db)
        import sqlite3
        with sqlite3.connect(':memory:') as db:
            db.executescript(checkout.SCHEMA);additions={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        import trade_partner_metrics
        with sqlite3.connect(':memory:') as other:
            other.executescript(trade_partner_metrics.SCHEMA)
            additions.update(row[0] for row in other.execute("SELECT name FROM sqlite_master WHERE type='table'"))
        old={**data,'schema':34,'tables':{k:v for k,v in data['tables'].items() if k not in additions}}
        upgraded=storage_admin.normalize_backup(old);self.assertEqual(upgraded['schema'],37)
        self.assertTrue(all(upgraded['tables'][t]==[] for t in additions))

    def test_wrong_backup_key_fails_without_production_write(self):
        with pg.transaction(self.path) as db:data=storage_admin.export_data(db)
        path=self.flow.root/'check.snfbak';storage_admin.write_backup(data,path);before=self.path.read_bytes()
        with patch.dict(os.environ,SMARTNF_BACKUP_KEY='8'*64):
            with self.assertRaises(Exception):storage_admin.restore_drill(path)
        self.assertEqual(before,self.path.read_bytes())

    def test_stale_price_preview_and_revision_fail_before_reserving(self):
        p=self.call('checkoutPreview',orders=[self.oid])
        with pg.transaction(self.path) as db:db.execute('UPDATE orders SET price=10000 WHERE id=?',(self.oid,))
        with self.assertRaises(ValueError):self.call('checkoutPrepare',orders=[self.oid],signature=p['signature'],confirmed=True,requestId='stale')
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)
        self.plan()
        with self.assertRaises(ValueError):self.call('planAccept',id=self.oid,revision=9,confirmed=True)

    def test_missing_test_keys_never_reserve_and_live_keys_rejected(self):
        p=self.call('checkoutPreview',orders=[self.oid])
        with patch.dict(os.environ,SMARTNF_TOSS_CLIENT_KEY='live_gck_example',SMARTNF_TOSS_SECRET_KEY='live_gsk_example'):
            with self.assertRaises(ValueError):self.call('checkoutPrepare',orders=[self.oid],signature=p['signature'],confirmed=True,requestId='live')
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)

    def test_changed_roles_and_foreign_buyer_cannot_recover_or_refund(self):
        c=self.prepare();self.capture(c)
        self.flow.buy('staffUpdate',member=3,role='STORE')
        with self.assertRaises(ValueError):self.call('checkoutSync',member=3,orderId=c['orderId'])
        with self.assertRaises(ValueError):self.call('checkoutRefund',member=3,id=self.oid,kind='CANCEL',amount=9000,confirmed=True)
        stranger=self.flow.call(4,'register',name='다른 구매 업체')['id']
        with self.assertRaises(ValueError):self.call('checkoutPreview',member=4,org=stranger,orders=[self.oid])

    def test_full_and_deposit_can_share_one_pg_and_then_refund_independently(self):
        self.plan();second=self.order();c=self.prepare([self.oid,second]);self.assertEqual(c['amount'],11700);self.capture(c)
        self.assertEqual(self.record()['state'],'DEPOSIT_PAID');self.assertEqual(self.record(second)['state'],'PAID')
        self.refund();self.sync_refunds();self.assertEqual(self.record()['state'],'CANCELLED');self.assertEqual(self.record(second)['state'],'PAID')

    def test_refund_stale_amount_and_request_after_shipment_are_rejected(self):
        self.capture(self.prepare())
        with self.assertRaises(ValueError):self.refund(amount=1)
        self.flow.sell('ship',id=self.oid)
        with self.assertRaises(ValueError):self.refund()

    def test_retries_have_budget_backoff_and_deduplicated_alerts(self):
        c=self.prepare()
        for _ in range(6):
            with self.assertRaises(ValueError):self.call('checkoutSync',orderId=c['orderId'])
        before=len(self.gateway.requests);checkout.maintenance(self.path,self.gateway)
        self.assertEqual(len(self.gateway.requests),before)
        with pg.transaction(self.path) as db:
            record=db.execute('SELECT attempts,next_retry FROM checkout').fetchone();self.assertEqual(record['attempts'],6);self.assertGreater(record['next_retry'],time.time())
            self.assertEqual(db.execute("SELECT count(*) FROM operation_alert WHERE state='OPEN'").fetchone()[0],1)
        r=self.call('checkoutRetry',orderId=c['orderId']);self.assertEqual(r['attempts'],0)

    def test_campaign_deposit_counts_toward_goal_and_balance_gates_shipping(self):
        from datetime import date
        today=date.today().isoformat()
        campaign=self.flow.sell('campaign',sku=self.flow.sku,target=1,capacity=2,deadline=today,delivery='2090-01-02')['id']
        self.flow.sell('campaignTerms',id=campaign,prepay=1,cancel_terms='목표 미달 시 납입액 전액 환불',percent=30,deposit_due=today,balance_due='2090-01-02')
        self.flow.buy('pledge',id=campaign,qty=1,agree_prepay=True)
        with pg.transaction(self.path) as db:self.oid=db.execute('SELECT ord FROM campaign_order WHERE campaign=?',(campaign,)).fetchone()[0]
        self.flow.sell('approve',id=self.oid);self.capture(self.prepare())
        r=self.flow.sell('close',id=campaign);self.assertTrue(r['목표 달성'])
        with self.assertRaises(ValueError):self.flow.sell('ship',id=self.oid)
        self.capture(self.prepare());self.flow.sell('ship',id=self.oid)

    def test_unmet_campaign_cancels_actual_deposit_via_durable_refund(self):
        from datetime import date
        today=date.today().isoformat();campaign=self.flow.sell('campaign',sku=self.flow.sku,target=2,capacity=2,deadline=today,delivery='2090-01-02')['id']
        self.flow.sell('campaignTerms',id=campaign,prepay=1,cancel_terms='목표 미달 전액 환불',percent=30,deposit_due=today,balance_due='2090-01-02')
        self.flow.buy('pledge',id=campaign,qty=1,agree_prepay=True)
        with pg.transaction(self.path) as db:self.oid=db.execute('SELECT ord FROM campaign_order WHERE campaign=?',(campaign,)).fetchone()[0]
        self.flow.sell('approve',id=self.oid);self.capture(self.prepare());self.flow.sell('close',id=campaign)
        trade_jobs.run(self.path,self.gateway);trade_jobs.run(self.path,self.gateway)
        self.assertEqual(self.record()['state'],'CANCELLED')
        with pg.transaction(self.path) as db:self.assertEqual(db.execute('SELECT state FROM cancel_queue WHERE ord=?',(self.oid,)).fetchone()[0],'COMPLETED')

    def test_release_never_reverts_existing_deposit_or_duplicates_stock(self):
        self.plan();self.capture(self.prepare());c=self.prepare();self.call('checkoutRelease',orderId=c['orderId'])
        self.assertEqual(self.record()['state'],'DEPOSIT_PAID');self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)
        self.refund();self.sync_refunds();self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000)

    def test_reviewed_capture_webhook_requeries_allocations_without_double_credit(self):
        c=self.prepare();self.capture(c,'hook')
        event={'eventType':'PAYMENT_STATUS_CHANGED','data':{'orderId':c['orderId'],'paymentKey':'hook'}}
        with patch.dict(os.environ,SMARTNF_TOSS_WEBHOOK_TOKEN='a'*40):
            with self.assertRaises(ValueError):pg.process(self.path,0,'webhook',event,gateway=self.gateway)
            pg.process(self.path,0,'webhook',{**event,'hookToken':'a'*40},gateway=self.gateway)
        self.assertEqual(self.record()['paid'],9000)

    def test_campaign_internal_approval_preserves_published_installment_terms(self):
        from datetime import date
        today=date.today().isoformat();self.flow.buy('approvalPolicy',enabled=1,finance_above=1000000,allow_self=1)
        c=self.flow.sell('campaign',sku=self.flow.sku,target=1,capacity=2,deadline=today,delivery='2090-01-02')['id']
        self.flow.sell('campaignTerms',id=c,prepay=1,cancel_terms='전액 환불',percent=25,deposit_due=today,balance_due='2090-01-02')
        self.flow.buy('pledge',id=c,qty=1,agree_prepay=True)
        with pg.transaction(self.path) as db:req=db.execute('SELECT request FROM campaign_order WHERE campaign=?',(c,)).fetchone()[0]
        self.flow.buy('reviewPurchase',id=req,decision='APPROVED',reason='확인');self.oid=self.flow.buy('placeApprovedOrder',id=req)['id']
        self.flow.sell('approve',id=self.oid);self.assertEqual(self.prepare()['amount'],2250)

    def test_multi_seller_checkout_preserves_both_seller_allocations(self):
        other=self.flow.call(3,'register',name='다른 산지')['id']
        def other_call(op,**d):return self.flow.call(3,op,org=other,**d)
        sku=other_call('catalog',name='다른 상품',unit='g',pack=500,price=2000,shipping=500)['id'];place=other_call('warehouse',name='다른 창고',zone='냉장')['id']
        other_call('stock',sku=sku,place=place,producerLot='B',expires='2099-01-01',qty=500)
        second=self.flow.buy('order',sku=sku,packs=1)['id'];other_call('approve',id=second)
        c=self.prepare([self.oid,second]);self.assertEqual(c['amount'],11500);self.capture(c)
        self.assertEqual(self.record()['paid'],9000);self.assertEqual(self.record(second)['paid'],2500)
        self.refund();self.sync_refunds();self.assertEqual(self.record(second)['state'],'PAID')
        # Seller can see its own order funding, never the other seller's checkout receipt.
        view=self.call('checkoutList',member=3,org=other);self.assertEqual(len(view['orders']),1);self.assertEqual(view['checkouts'],[])

    def test_failed_prepare_can_be_cancelled_without_double_stock_restore(self):
        c=self.prepare();self.call('checkoutRelease',orderId=c['orderId']);self.flow.buy('cancel',id=self.oid)
        self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],2000);self.assertEqual(self.record()['state'],'CANCELLED')

    def test_remote_amount_mismatch_never_credits_ledger(self):
        c=self.prepare();self.gateway.payments['mismatch']={'paymentKey':'mismatch','orderId':c['orderId'],'totalAmount':9999,'balanceAmount':9999,'currency':'KRW','status':'DONE','method':'카드'}
        with self.assertRaises(ValueError):self.capture(c,'mismatch')
        self.assertEqual(self.record()['paid'],0);self.assertEqual(self.flow.buy('dashboard')['정산원장'],[])

    def test_pending_claim_prevents_any_new_refund(self):
        self.capture(self.prepare());self.flow.buy('requestChange',id=self.oid,kind='CANCEL',reason='취소 협의')
        with self.assertRaises(ValueError):self.refund()
        with pg.transaction(self.path) as db:self.assertEqual(db.execute("SELECT count(*) FROM checkout WHERE state='REFUNDING'").fetchone()[0],0)

    def test_operational_status_is_local_and_never_creates_provider_charge(self):
        import business_operations
        self.prepare();before=len(self.gateway.requests);r=business_operations.status(self.path)
        self.assertFalse(r['providerCalls']);self.assertTrue(r['databaseAccess']);self.assertEqual(before,len(self.gateway.requests))
        self.assertNotIn('test_gsk',json.dumps(r));self.assertNotIn('payment_key',json.dumps(r))

    def test_backup_with_documents_restores_into_isolated_directory_only(self):
        import documents
        root=self.flow.root/'mail-docs';documents.handle(root,2,'upload',{'name':'test.txt','content':base64.b64encode(b'isolated invoice').decode()})
        with pg.transaction(self.path) as db:data=storage_admin.export_data(db)
        data['documents']=storage_admin.export_documents(root);path=self.flow.root/'all.snfbak';storage_admin.write_backup(data,path)
        before=(root/'2/documents.sqlite').read_bytes();r=storage_admin.restore_drill(path)
        self.assertEqual(r['documents'],1);self.assertTrue(r['valuesMatched']);self.assertEqual(before,(root/'2/documents.sqlite').read_bytes())

    def test_flyway35_covers_new_tables_without_modifying_legacy_migration(self):
        import sqlite3,re
        sql=(Path(__file__).resolve().parents[1]/'src/main/resources/db/migration/V35__business_checkout_installments.sql').read_text()
        with sqlite3.connect(':memory:') as db:
            db.executescript(checkout.SCHEMA);tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertEqual(tables,set(re.findall(r'CREATE TABLE `b2b_(\w+)`',sql)))
        self.assertNotRegex(sql,r'DROP\s|DELETE\s|TRUNCATE\s')

    def test_release_rejects_mismatched_negative_provider_record(self):
        c=self.prepare()
        def wrong_record(*args,**kwargs):return {'paymentKey':'wrong','orderId':'other-order','totalAmount':9000,'balanceAmount':9000,'currency':'KRW','status':'ABORTED'}
        with patch.object(self.gateway,'request',side_effect=wrong_record):
            with self.assertRaises(ValueError):self.call('checkoutRelease',orderId=c['orderId'])
        self.assertEqual(self.record()['state'],'CHECKOUT_PENDING');self.assertEqual(self.flow.sell('dashboard')['재고'][0]['qty'],1000)


if __name__=='__main__':unittest.main()
