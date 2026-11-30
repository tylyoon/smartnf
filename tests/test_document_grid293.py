"""Recover a wholly omitted ruled table, preserve originals and abstain on ambiguity."""
import copy
import hashlib
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_extract as extract

FIX=Path(__file__).parent/'fixtures/document289'


class Grid293Tests(unittest.TestCase):
    def test_real_ruled_table_recovers_three_rows_without_changing_original_bytes(self):
        path=FIX/'new-grid.png';before=hashlib.sha256(path.read_bytes()).digest();meta=extract.extract_document(path);rows=extract.structured_rows(meta['source'])
        self.assertEqual(len(rows),3)
        expected=[('감자2kg','4','2500','0','10000'),('파프리카500g','3','1800','540','5940'),('두부300g','2','2200','440','4840')]
        for actual,wanted in zip(rows,expected):
            self.assertEqual((actual['item'].replace(' ',''),actual['qty'],actual['unitPrice'],actual['tax'],actual['total']),wanted)
            self.assertEqual(actual['supplier'].replace(' ',''),'푸른식자재');self.assertEqual(actual['quantityUnit'],'pack');self.assertEqual(actual['sku'],'')
        recovered=[line['ocrTableRecovery'] for line in meta['lines'] if 'ocrTableRecovery' in line]
        self.assertTrue(recovered);self.assertTrue(all(r['primaryWordsInRegion']==0 and r['additionalPasses']==1 for r in recovered));self.assertEqual(hashlib.sha256(path.read_bytes()).digest(),before)

    def test_partial_primary_table_is_not_replaced_by_an_alternate_reading(self):
        groups={'old':[dict(text='기존 품목',left='150',top='420',width='80',height='30')]};before=copy.deepcopy(groups)
        with patch.object(extract,'run',side_effect=AssertionError('no second pass')):self.assertIsNone(extract.recover_missing_grid(FIX/'new-grid.png',groups))
        self.assertEqual(groups,before)

    def test_existing_readable_header_and_unruled_receipt_do_not_trigger_grid_ocr(self):
        with patch.object(extract,'run',side_effect=AssertionError('no second pass')):
            self.assertIsNone(extract.recover_missing_grid(FIX/'new-grid.png',{'header':[{'text':'품목 수량 단가 합계'}]}))
            self.assertIsNone(extract.recover_missing_grid(FIX/'new-receipt.jpg',{}))

    def test_failed_roi_reading_keeps_primary_groups(self):
        groups={}
        with patch.object(extract,'run',side_effect=extract.ExtractionError('OCR_TIMEOUT','timeout')):self.assertIsNone(extract.recover_missing_grid(FIX/'new-grid.png',groups))
        self.assertEqual(groups,{})

    def test_unreadable_header_is_not_fabricated_from_grid_positions(self):
        groups={};tsv='level\tpage_num\tblock_num\tpar_num\tline_num\tleft\ttop\twidth\theight\tconf\ttext\n5\t1\t1\t1\t1\t0\t0\t50\t20\t30\t불명확\n'
        with patch.object(extract,'run',return_value=tsv):self.assertIsNone(extract.recover_missing_grid(FIX/'new-grid.png',groups))
        self.assertEqual(groups,{})

    def test_spaced_pack_and_explicit_tax_column_are_read_but_missing_tax_is_not_zero(self):
        source='공 급 업 체 : 푸 른 식자재\n품 목 명\t수량\t포 장 단가\t별 도 세금\t합계\n두부 300g\t2 포 장\t2200\t\t4840'
        row=extract.structured_rows(source)[0];self.assertEqual((row['qty'],row['quantityUnit']),('2','pack'));self.assertEqual(row['tax'],'');self.assertEqual(row['supplier'],'푸 른 식자재')

    def test_multiple_different_labeled_suppliers_abstain(self):
        source='공급업체: 첫 업체\n공급업체: 다른 업체\n품목\t수량\t단가\t합계\n두부\t2포장\t2200\t4400'
        self.assertEqual(extract.structured_rows(source)[0]['supplier'],'')

    def test_explicit_row_supplier_is_never_overwritten_by_a_document_label(self):
        source='공급업체: 첫 업체\n거래처\t품목\t수량\t단가\t합계\n행 업체\t두부\t2포장\t2200\t4400'
        self.assertEqual(extract.structured_rows(source)[0]['supplier'],'행 업체')
