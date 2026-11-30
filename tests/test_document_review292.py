"""Review missing fields and conservative name/pack suggestions after PC feedback."""
import base64
import copy
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import documents as docs
import trade
from trade_workflows import product_proposals
from test_business_documents import SOURCE


class Review292Tests(unittest.TestCase):
    def setUp(self):
        self.row=dict(supplier='푸른식자재',item='두부 300g',sku='',qty='2',quantityUnit='pack',unitPrice='2200',tax='440',total='4840',line='2')
        self.sku=dict(id='S-TOFU',name='두부',supplierName='푸른식자재',pack=300,unit='g',price=2420,active=True)

    def propose(self,**overrides):
        return product_proposals([{**self.sku,**overrides}],[self.row])[0]

    def test_short_registered_name_with_matching_supplier_and_pack_is_a_manual_candidate(self):
        before=copy.deepcopy(self.row);result=self.propose()
        self.assertEqual([s['id'] for s in result['candidates']],['S-TOFU'])
        self.assertTrue(result['candidates'][0]['nameSpecMatches'])
        self.assertEqual(result['match'],'NAME_REVIEW');self.assertIsNone(result['autoLink'])
        self.assertEqual(self.row,before);self.assertEqual(result['row'],before)

    def test_existing_unique_exact_name_auto_link_still_requires_all_conditions(self):
        result=self.propose(name='두부 300g');self.assertEqual(result['autoLink'],'S-TOFU')
        for overrides in [dict(name='두부 300g',pack=500),dict(name='두부 300g',supplierName='다른 업체'),dict(name='두부 300g',active=False)]:
            self.assertIsNone(self.propose(**overrides)['autoLink'])

    def test_short_name_candidate_requires_same_supplier_pack_and_dimension(self):
        for overrides in [dict(pack=500),dict(unit='ml'),dict(supplierName='다른 업체'),dict(name='전혀 다른 재료')]:
            with self.subTest(overrides=overrides):self.assertEqual(self.propose(**overrides)['candidates'],[])

    def test_number_without_unit_and_similar_base_names_do_not_use_spec_fallback(self):
        self.row['item']='두부 3008';self.assertEqual(self.propose()['candidates'],[])
        self.row['item']='두부 300g';result=self.propose(name='연두부')
        self.assertTrue(all(not c.get('nameSpecMatches') for c in result['candidates']));self.assertIsNone(result['autoLink'])

    def test_equivalent_weight_units_can_suggest_but_never_auto_change_the_review(self):
        self.row['item']='두부 0.3kg';result=self.propose()
        self.assertTrue(result['candidates'][0]['nameSpecMatches']);self.assertIsNone(result['autoLink'])
        result=self.propose(active=False);self.assertFalse(result['candidates'][0]['active']);self.assertIsNone(result['autoLink'])

    def test_multiple_short_name_candidates_remain_explicit_choices(self):
        result=product_proposals([self.sku,{**self.sku,'id':'S-TOFU-2'}],[self.row])[0]
        self.assertEqual(len(result['candidates']),2);self.assertIsNone(result['autoLink'])

    def test_server_missing_field_error_names_the_row_and_exact_field(self):
        rows=[{**self.row,'item':'감자 2kg','sku':'S-POTATO'},{**self.row,'item':'파프리카 500g','sku':'S-PEPPER'},self.row]
        with self.assertRaisesRegex(ValueError,r'품목 3.*두부 300g.*상품 SKU'):docs.validate(rows,SOURCE)

    def test_mapped_supplier_does_not_hide_a_missing_source_supplier(self):
        row={**self.row,'sku':'S-TOFU','supplier':'','mappedSupplier':'푸른식자재'}
        with self.assertRaisesRegex(ValueError,r'품목 1.*원문 공급업체명'):docs.validate([row],SOURCE)

    def test_failed_approval_keeps_the_original_version_and_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);key=docs.handle(root,1,'upload',dict(name='invoice.txt',content=base64.b64encode(SOURCE.encode()).decode()))['id']
            before=docs.handle(root,1,'get',dict(id=key));rows=copy.deepcopy(before['rows']);rows[0]['sku']=''
            with self.assertRaisesRegex(ValueError,r'품목 1.*상품 SKU'):
                docs.handle(root,1,'approve',dict(id=key,version=1,rows=rows,_reviewContract=True,acknowledged=True,org='BUY'))
            after=docs.handle(root,1,'get',dict(id=key));self.assertEqual(after['state'],'REVIEW');self.assertEqual(after['version'],1);self.assertEqual(after['rows'],before['rows'])

    def test_confirmed_short_name_can_be_approved_without_renaming_the_catalog_or_source(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);path=root/'trade.sqlite'
            seller=trade.process(path,1,'register',{'name':'푸른식자재','requestId':'review292-seller'})['id']
            buyer=trade.process(path,1,'register',{'name':'검증급식소','requestId':'review292-buyer'})['id']
            sku=trade.process(path,1,'catalog',dict(org=seller,name='두부',origin='검증용',unit='g',pack=300,price=2420,allergens='미확인',protein=0,sodium=0,requestId='review292-catalog'))['id']
            source='거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n푸른식자재\t두부 300g\t\t2\t포장\t2200\t440\t4840\n공급가액 합계 4400원\n별도 세금 합계 440원\n배송비 0원\n총 청구 합계 4840원'
            key=docs.handle(root,1,'upload',dict(name='invoice.txt',content=base64.b64encode(source.encode()).decode()))['id']
            before=docs.handle(root,1,'get',dict(id=key));rows=copy.deepcopy(before['rows']);self.assertEqual(len(rows),1)
            rows[0].update(item='두부',sku=sku,mappedSupplier='푸른식자재')
            with patch.dict(os.environ,{'SMARTNF_TRADE_DB':str(path)}):
                docs.handle(root,1,'approve',dict(id=key,version=1,rows=rows,org=buyer,_reviewContract=True,acknowledged=True))
            after=docs.handle(root,1,'get',dict(id=key));self.assertEqual(after['state'],'APPROVED');self.assertEqual(after['source'],before['source'])
            self.assertEqual([after['rows'][0][k] for k in ('qty','unitPrice','tax','total')],['2','2200','440','4840'])
            catalog=trade.process(path,1,'dashboard',dict(org=buyer))['상품'];self.assertEqual(next(s for s in catalog if s['id']==sku)['name'],'두부')
