"""Currency notation is normalized without changing source evidence or amounts."""
import base64
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_review as review
import documents as docs
from test_document289 import ROWS,SOURCE,visual

class Currency291Tests(unittest.TestCase):
    def test_equivalent_won_notations_do_not_trigger_foreign_currency_error(self):
        aliases=['KRW','krw',' KRW ','원','원화','₩','￦','ＫＲＷ','Won','South Korean Won','KRW (원)','원(KRW)','KRW / ₩','KRW (South Korean Won)']
        for notation in aliases:
            with self.subTest(notation=notation):
                data=visual()
                for total in data['totals']:total['currency']=notation
                original=copy.deepcopy(data);result=review.assess(ROWS,SOURCE,{'vision':data})
                self.assertEqual(result['state'],'MATCH');self.assertFalse(result['issues']);self.assertEqual(data,original)
                candidate=next(v for v in result['candidates']['subtotal'] if v['origin']=='GEMINI_VISION')
                self.assertEqual(candidate['currency'],'KRW');self.assertEqual(candidate['currencyRaw'],notation)
                self.assertEqual(result['declared']['subtotal'],'33000')
    def test_other_currencies_and_mixed_codes_are_not_converted(self):
        for currency in ['USD','JPY','CNY','KPW','North Korean Won','KRW/USD','USD (KRW)','¥','$']:
            with self.subTest(currency=currency):
                data=visual();data['totals'][0]['currency']=currency
                result=review.assess(ROWS,SOURCE,{'vision':data})
                self.assertEqual(result['state'],'REVIEW');self.assertTrue(result['issues']);self.assertEqual(data['totals'][0]['amount'],'33000')
    def test_unknown_currency_is_not_inferred_from_matched_amounts(self):
        data=visual()
        for total in data['totals']:total['currency']=''
        result=review.assess(ROWS,SOURCE.replace('원',''),{'vision':data})
        self.assertEqual(result['state'],'REVIEW');self.assertTrue(any('통화' in message for message in result['issues']))
    def test_matching_currency_does_not_hide_a_money_difference(self):
        data=visual()
        for total in data['totals']:total['currency']='원'
        data['totals'][0].update(amount='34000',evidence='공급가액 34000원')
        result=review.assess(ROWS,SOURCE,{'vision':data});self.assertEqual(result['state'],'REVIEW');self.assertNotIn('subtotal',result['declared'])
    def test_cached_review_is_fixed_without_reextracting_or_changing_version(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);key=docs.handle(root,1,'upload',dict(name='invoice.txt',content=base64.b64encode(SOURCE.encode()).decode()))['id']
            with docs.connect(root,1) as db:
                metadata=json.loads(db.execute('SELECT payload FROM doc_extract WHERE id=? AND version=1',(key,)).fetchone()[0]);data=visual()
                for total in data['totals']:total['currency']='원'
                metadata['vision']=data;payload=docs.encoded(metadata);db.execute('UPDATE doc_extract SET payload=? WHERE id=? AND version=1',(payload,key));db.commit()
            with patch.object(docs,'extract',side_effect=AssertionError('no OCR retry')),patch.object(docs.vision,'read',side_effect=AssertionError('no API retry')):
                result=docs.handle(root,1,'get',dict(id=key))
            self.assertEqual(result['version'],1);self.assertEqual(result['money']['state'],'MATCH')
            with docs.connect(root,1) as db:self.assertEqual(db.execute('SELECT payload FROM doc_extract WHERE id=? AND version=1',(key,)).fetchone()[0],payload)
    def test_review_confirmation_uses_same_currency_normalization(self):
        result=review.assess(ROWS,SOURCE.replace('원',''),review={'currency':'원'})
        self.assertEqual(result['state'],'MATCH');self.assertEqual(result['review']['currency'],'원')
