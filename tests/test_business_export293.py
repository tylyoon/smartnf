"""Readable export, exact source preservation and synthetic mail attachment ingestion."""
import base64
import json
from io import BytesIO
from pathlib import Path
import tempfile
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import unittest
from unittest.mock import patch
from email import policy
from email.parser import BytesParser
from openpyxl import load_workbook
import documents
import business_excel
import test_business_trade as fixture
from test_document289 import SOURCE


class Export293Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)

    def approved(self):
        key=documents.handle(self.root,1,'upload',dict(name='totals.txt',content=base64.b64encode(SOURCE.encode()).decode()))['id']
        view=documents.handle(self.root,1,'get',dict(id=key));documents.handle(self.root,1,'approve',dict(id=key,version=1,rows=view['rows']))
        return key,view

    def test_localized_export_has_numeric_amounts_readable_columns_and_exact_raw_sheet(self):
        key,before=self.approved();result=documents.handle(self.root,1,'excel',dict(id=key,version=2));book=load_workbook(BytesIO(base64.b64decode(result['content'])))
        sheet=book['검수 품목'];self.assertEqual(sheet['C1'].value,'품목명');self.assertEqual(sheet['F2'].value,9000);self.assertEqual(sheet['F2'].data_type,'n');self.assertEqual(sheet.freeze_panes,'A2');self.assertGreaterEqual(sheet.column_dimensions['D'].width,16)
        self.assertEqual(book['원본 값']['F2'].value,'9000');self.assertEqual(book['원본 값']['F2'].data_type,'s')
        self.assertEqual(sheet['J2'].value,'포장');self.assertEqual(json.loads(book['원본 값']['J2'].value),before['rows'][0])
        totals=dict(list(book['문서 금액'].values)[1:]);self.assertEqual(totals['문서 총 청구액'],33600)
        raw=dict(list(book['집계 원본 값'].values)[1:]);self.assertEqual(raw['문서 grandTotal'],'33600')
        self.assertEqual(documents.handle(self.root,1,'get',dict(id=key))['source'],before['source']);book.close()

    def test_long_decimal_is_not_rounded_to_excel_precision(self):
        self.assertEqual(business_excel.number('123456789012.123456'),'123456789012.123456');self.assertEqual(business_excel.number('0.5'),.5);self.assertEqual(business_excel.number('0'),0)

    def test_formula_like_product_name_is_text_on_display_and_raw_sheets(self):
        key=documents.handle(self.root,1,'upload',dict(name='invoice.txt',content=base64.b64encode(SOURCE.encode()).decode()))['id'];view=documents.handle(self.root,1,'get',dict(id=key));rows=view['rows'];rows[0]['item']='=HYPERLINK("https://invalid")'
        documents.handle(self.root,1,'approve',dict(id=key,version=1,rows=rows));result=documents.handle(self.root,1,'excel',dict(id=key,version=2));book=load_workbook(BytesIO(base64.b64decode(result['content'])))
        for name in ['검수 품목','원본 값']:self.assertEqual(book[name]['C2'].data_type,'s');self.assertEqual(book[name]['C2'].value,rows[0]['item'])
        book.close()

    def test_catalog_email_sample_contains_one_attachment_table_and_imports_without_ai(self):
        f=fixture.TradeFlow(methodName='test_purchase_to_settlement');f.setUp();self.addCleanup(f.doCleanups)
        with patch.dict(__import__('os').environ,{'SMARTNF_TRADE_DB':str(f.root/'trade.db')}):sample=documents.handle(f.root,2,'sample',dict(org=f.buyer,format='eml'))
        raw=base64.b64decode(sample['content']);mail=BytesParser(policy=policy.default).parsebytes(raw)
        self.assertEqual(sample['mime'],'message/rfc822');self.assertTrue(sample['name'].endswith('.eml'));self.assertEqual(len(list(mail.iter_attachments())),1)
        key=documents.handle(f.root,2,'upload',dict(name=sample['name'],content=sample['content'],ai=False))['id'];view=documents.handle(f.root,2,'get',dict(id=key));self.assertEqual(len(view['rows']),1);self.assertEqual(view['rows'][0]['sku'],f.sku);self.assertEqual(view['rows'][0]['total'],'18000')
        with documents.connect(f.root,2) as db:self.assertEqual(db.execute('SELECT ai FROM doc_job WHERE id=?',(key,)).fetchone()[0],0)
