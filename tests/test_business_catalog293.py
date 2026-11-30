"""Optional disclosures distinguish unknown from zero without changing old records."""
import unittest
import test_business_trade as fixture
import trade_store
import sqlite3


class Catalog293Tests(unittest.TestCase):
    def setUp(self):
        self.f=fixture.TradeFlow(methodName='test_purchase_to_settlement');self.f.setUp();self.addCleanup(self.f.doCleanups)

    def create(self,**extra):
        return self.f.sell('catalog',name='두부 300g',unit='g',pack=300,price=2420,shipping=1500,**extra)['id']

    def product(self,sku):return next(s for s in self.f.buy('dashboard')['상품'] if s['id']==sku)

    def test_minimal_catalog_stores_unknown_nutrition_as_null_and_disclosures_as_unknown(self):
        row=self.product(self.create());self.assertEqual((row['origin'],row['allergens']),('미확인','미확인'));self.assertIsNone(row['protein']);self.assertIsNone(row['sodium'])

    def test_explicit_zero_and_existing_known_values_remain_distinct_from_unknown(self):
        row=self.product(self.create(protein='0',sodium=0,origin='원산지 미확인',allergens='미확인'))
        self.assertEqual((row['protein'],row['sodium']),(0,0));self.assertEqual(self.product(self.f.sku)['protein'],3)

    def test_edit_can_clear_unknown_fields_without_changing_pack_or_price(self):
        sku=self.create(protein=5,sodium=100);self.f.sell('catalogEdit',sku=sku,name='두부 300g',unit='g',pack=300,price=2420,protein='',sodium=None,origin='',allergens='')
        row=self.product(sku);self.assertEqual((row['pack'],row['price']),(300,2420));self.assertIsNone(row['protein']);self.assertIsNone(row['sodium'])
        with self.assertRaises(ValueError):self.f.sell('catalogEdit',sku=sku,name='두부 500g',unit='g',pack=500,price=2420)

    def test_missing_nutrition_does_not_become_a_fabricated_improvement(self):
        sku=self.create(allergens='없음');result=self.f.buy('substitute',oldSku=self.f.sku,newSku=sku,avoid='대두')
        self.assertIsNone(result['동일 100단위당 단백질 변화(g)']);self.assertIsNone(result['나트륨 변화(mg)'])

    def test_unknown_allergen_labels_cannot_be_approved_as_a_safe_substitute(self):
        for label in ['', '미확인', '미확인(가상 검증용)', 'unknown']:
            sku=self.create(allergens=label);result=self.f.buy('substitute',oldSku=self.f.sku,newSku=sku,avoid='대두')
            self.assertEqual(result['상태'],'REVIEW')
            with self.assertRaises(ValueError):self.f.buy('acceptSub',id=result['id'])

    def test_invalid_nutrition_is_rejected_and_no_partial_product_is_left(self):
        before=len(self.f.sell('dashboard')['상품'])
        for value in ['-1','nan','0.5','text',True]:
            with self.assertRaises(ValueError):self.create(protein=value)
        self.assertEqual(len(self.f.sell('dashboard')['상품']),before)

    def test_known_zero_nutrition_comparison_is_still_numeric(self):
        sku=self.create(protein=0,sodium=0,allergens='없음');result=self.f.buy('substitute',oldSku=self.f.sku,newSku=sku,avoid='대두')
        self.assertEqual(result['동일 100단위당 단백질 변화(g)'],-3);self.assertEqual(result['나트륨 변화(mg)'],-5)

    def test_canonical_schema_already_allows_unknown_values_without_rewriting_flyway(self):
        columns={col[1]:col for col in trade_store.metadata()['sku']}
        self.assertEqual(columns['protein'][3],0);self.assertEqual(columns['sodium'][3],0)
        with sqlite3.connect(':memory:') as db:
            db.executescript(trade_store.definitions());db.execute('INSERT INTO sku(id,protein,sodium) VALUES(?,?,?)',('S-TEST',None,None))
            self.assertEqual(db.execute('SELECT protein,sodium FROM sku').fetchone(),(None,None))
