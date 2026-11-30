from datetime import date, datetime, timedelta
import sqlite3
import unittest
from unittest.mock import patch

import test_business_trade
import storage_admin
import trade_operations as ops
import trade_partner_metrics as metrics
import trade_payments


class PartnerMetricsTests(unittest.TestCase):
    def setUp(self):
        self.flow = test_business_trade.TradeFlow('test_purchase_to_settlement')
        self.flow.setUp()
        self.addCleanup(self.flow.doCleanups)
        self.today = datetime.now(metrics.KST).date()
        self.period = {'period': 'MONTH', 'periodStart': self.today.replace(day=1).isoformat()}
        self.scores = {name: 4 for name in metrics.RATINGS}

    def overview(self, side='BUY', **kwargs):
        f = self.flow
        actor = f.buy if side == 'BUY' else f.sell
        return actor('partnerOverview', side=side, **{**self.period, **kwargs})

    def delivered(self, quantity=2000, promised=True):
        f = self.flow
        f.stock()
        oid = f.buy('order', sku=f.sku, packs=2, delivery=(date.today() + timedelta(days=2)).isoformat())['id']
        if promised:
            f.sell('orderFreshness', id=oid, minDays=2)
            with self.assertRaises(ValueError):
                f.buy('orderFreshness', id=oid, minDays=3)
            f.buy('orderFreshness', id=oid, minDays=2)
            with self.assertRaises(ValueError):
                f.sell('orderFreshness', id=oid, minDays=1)
        f.sell('approve', id=oid)
        f.buy('pay', id=oid)
        f.sell('ship', id=oid, qty=quantity)
        shipment = next(s['id'] for s in f.buy('dashboard')['출고'] if s['ord'] == oid)
        did = f.sell('deliveryRegister', shipment=shipment, carrier='테스트', tracking='TEST')['id']
        f.sell('deliveryEvent', id=did, status='DELIVERED', description='도착')
        f.buy('receive', id=oid, shipment=shipment, place=f.dest, qty=quantity)
        return oid

    def test_period_targets_and_private_budgets(self):
        f = self.flow
        oid = self.delivered()
        start, end = metrics.bounds(self.today.replace(day=1), 1)
        f.buy('budget', start=start, end=end, amount=36000)
        f.buy('partnerGoal', **self.period, side='BUY', amount=30000)
        f.buy('partnerGoal', **self.period, side='BUY', partner=f.seller, amount=20000)
        f.sell('partnerGoal', **self.period, side='SELL', partner=f.buyer, amount=60000)
        buyer = self.overview(partner=f.seller)
        self.assertEqual([(r['goal'], r['actual'], r['rate']) for r in buyer['targets']],
                         [(30000,18000,60), (20000,18000,90)])
        self.assertIsNone(buyer['budget'])
        self.assertEqual(self.overview()['budget']['예산 잔액'], 18000)
        self.assertEqual(self.overview(side='SELL')['targets'][1]['goal'], 60000)
        qstart = self.today.replace(month=(self.today.month - 1) // 3 * 3 + 1, day=1).isoformat()
        f.buy('partnerGoal', period='QUARTER', periodStart=qstart, side='BUY', amount=36000)
        q = self.overview(period='QUARTER', periodStart=qstart)
        self.assertEqual(q['targets'][0]['rate'], 50)
        self.assertEqual(len(q['trend']), 6)
        self.assertEqual(buyer['feedback'][0]['id'], oid)
        self.assertIsNone(buyer['feedback'][0]['review'])

    def test_review_reply_metrics_and_unknown_records(self):
        f = self.flow
        oid = self.delivered()
        f.buy('orderInspection', id=oid, qualityOk=1, productOk=1, specOk=1)
        f.buy('orderReview', id=oid, **self.scores, issue='NONE', opinion='<b>고객 의견</b>', requestId='review')
        f.buy('orderReview', id=oid, **self.scores, issue='NONE', opinion='<b>고객 의견</b>', requestId='review')
        with self.assertRaises(ValueError):
            f.buy('orderReview', id=oid, **self.scores, issue='NONE')
        with patch.object(ops, 'now', return_value=(datetime.now(metrics.KST) + timedelta(hours=1)).isoformat()):
            f.sell('orderReviewReply', id=oid, reply='감사합니다.')
        with self.assertRaises(ValueError):
            f.sell('orderReviewReply', id=oid, reply='중복')
        data = self.overview()
        latest = data['trend'][-1]
        self.assertEqual((latest['orders'], latest['rated']), (1, 1))
        values = latest['metrics']
        self.assertEqual([values[k]['value'] for k in ('quality', 'freshness', 'delivery', 'accuracy')], [0, 100, 100, 100])
        self.assertAlmostEqual(values['response']['value'], 60, delta=0.1)
        self.assertIsNone(values['resolution']['value'])
        self.assertEqual((values['quality']['rating'], values['quality']['ratingCount']), (4, 1))
        self.assertEqual(data['feedback'][0]['reply']['reply'], '감사합니다.')
        self.assertIsNone(data['trend'][0]['metrics']['quality']['value'])

    def test_partial_delivery_only_eligible_after_shortage_resolution(self):
        f = self.flow
        oid = self.delivered(quantity=1000, promised=False)
        with self.assertRaises(ValueError):
            f.buy('orderReview', id=oid, **self.scores, issue='ACCURACY')
        claim = f.buy('requestChange', id=oid, kind='SHORTAGE', qty=1000, reason='부족분',
                      resolutionDue=(self.today + timedelta(days=1)).isoformat())['id']
        f.sell('resolveClaim', id=claim, decision='ACCEPT', resolution='부족분 합의·처리')
        f.buy('orderReview', id=oid, **self.scores, issue='ACCURACY')
        stats = self.overview()['trend'][-1]['metrics']
        self.assertEqual([stats[k]['value'] for k in ('accuracy', 'freshness', 'quality', 'resolution')], [0, None, None, 100])

    def test_confirmed_damage_and_old_records_without_deadline(self):
        f = self.flow
        oid = self.delivered()
        claim = f.buy('requestChange', id=oid, kind='DAMAGE', qty=1000, reason='파손 확인')['id']
        f.sell('resolveClaim', id=claim, decision='ACCEPT', resolution='반품 격리 완료')
        stats = self.overview()['trend'][-1]['metrics']
        self.assertEqual((stats['quality']['value'], stats['quality']['count']), (100, 1))
        self.assertIsNone(stats['resolution']['value'])
        self.assertIsNone(stats['quality']['rating'])

    def test_expired_unresolved_claim_is_counted_even_without_feedback(self):
        f = self.flow
        oid = self.delivered()
        due = self.today - timedelta(days=1)
        with patch.object(ops, 'now', return_value=(datetime.now(metrics.KST) - timedelta(days=2)).isoformat()):
            f.buy('requestChange', id=oid, kind='DAMAGE', qty=1000, reason='조치 대기', resolutionDue=due.isoformat())
        stats = self.overview()['trend'][-1]['metrics']
        self.assertEqual((stats['resolution']['value'], stats['resolution']['count']), (0, 1))
        self.assertIsNone(stats['quality']['value'])

    def test_order_and_company_authority(self):
        f = self.flow
        oid = self.delivered()
        other = f.call(3, 'register', name='외부 업체')['id']
        f.buy('staff', member=4, role='STORE')
        f.buy('staff', member=5, role='BUY')
        with self.assertRaises(ValueError):
            f.call(3, 'partnerOverview', org=f.buyer, side='BUY', **self.period)
        self.assertFalse(f.call(3, 'partnerOverview', org=other, side='BUY', **self.period)['feedback'])
        with self.assertRaises(ValueError):
            f.call(3, 'orderReview', org=other, id=oid, issue='NONE', **self.scores)
        store = f.call(4, 'partnerOverview', org=f.buyer, side='BUY', **self.period)
        self.assertEqual(store['targets'], [])
        with self.assertRaises(ValueError):
            f.call(4, 'orderReview', org=f.buyer, id=oid, issue='NONE', **self.scores)
        with self.assertRaises(ValueError):
            f.call(5, 'orderInspection', org=f.buyer, id=oid, qualityOk=1)
        with self.assertRaises(ValueError):
            f.buy('orderReviewReply', id=oid, reply='구매자 답변')
        with self.assertRaises(ValueError):
            f.sell('orderReview', id=oid, issue='NONE', **self.scores)
        with self.assertRaises(ValueError):
            f.buy('orderReview', id=oid, issue='NONE', **{**self.scores, 'quality':6})
        with self.assertRaises(ValueError):
            f.buy('partnerGoal', partner=other, amount=1, side='BUY', **self.period)

    def test_legacy_backup_and_new_feedback_round_trip(self):
        f = self.flow
        oid = self.delivered()
        f.buy('orderReview', id=oid, **self.scores, issue='NONE', opinion='검증')
        with trade_payments.transaction(f.root/'trade.db') as db:
            backup = storage_admin.export_data(db)
        with sqlite3.connect(':memory:') as old:
            old.executescript(metrics.SCHEMA)
            added = {r[0] for r in old.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        old = {'schema':35, 'tables':{k:v for k,v in backup['tables'].items() if k not in added}}
        self.assertEqual(storage_admin.normalize_backup(old)['tables']['order_review'], [])
        with trade_payments.transaction(f.root/'restore.db') as restored:
            storage_admin.import_data(restored, backup)
            self.assertEqual(restored.execute('SELECT opinion FROM order_review WHERE ord=?',(oid,)).fetchone()[0], '검증')
