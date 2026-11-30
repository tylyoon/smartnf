"""Image evidence recovery, page-local receipt parsing and ambiguous invoice gating."""
import copy
import base64
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_extract as extract
import document_local_ocr as local
import document_review as review
import documents

FIX=Path(__file__).parent/'fixtures/document289'

def meta(*pages):
    lines=[]
    for page,text in enumerate(pages,1):
        for value in text.splitlines():lines.append({'number':len(lines)+1,'page':page,'attachment':'','text':value})
    return {'source':'\n'.join(line['text'] for line in lines),'lines':lines}

def receipt(tax='540',supplier='푸른식자재'):
    return '공급업체: '+supplier+'\n파프리카 500g\n3 포장 단가 1800 세금 '+tax+' 합계 5940'

class Receipt296Tests(unittest.TestCase):
    def test_adjacent_name_and_detail_have_separate_evidence_lines(self):
        data=meta(receipt());rows=review.local_rows(data);self.assertEqual(len(rows),1)
        self.assertEqual((rows[0]['supplier'],rows[0]['item'],rows[0]['qty'],rows[0]['tax'],rows[0]['line']),('푸른식자재','파프리카 500g','3','540',3))
        evidence=extract.issues(rows,data['source'],data['lines'])[0]['evidence']
        self.assertEqual(evidence['item']['line'],2);self.assertTrue(evidence['item']['matches']);self.assertEqual(evidence['tax']['line'],3)

    def test_missing_tax_is_empty_and_not_repaired_from_arithmetic(self):
        data=meta(receipt(''));row=review.local_rows(data)[0];self.assertEqual(row['tax'],'')
        self.assertTrue(any('세금 확인' in w for w in extract.issues([row],data['source'],data['lines'])[0]['warnings']))

    def test_receipt_requires_explicit_unit_and_labels(self):
        for line in ['3 1800 540 5940','3 단가 1800 세금 540 합계 5940','3포장 합계 5940','3포장 단가 1800 합계 USD 5940']:
            self.assertEqual(review.local_rows(meta('파프리카\n'+line)),[])

    def test_summary_or_party_label_is_not_a_product_name(self):
        for name in ['배송비','공급업체: 농장','품목명','2026-11-23','거래명세서']:
            self.assertEqual(review.local_rows(meta(name+'\n3포장 단가 1800 세금 540 합계 5940')),[])

    def test_name_and_amount_cannot_cross_a_page_or_attachment(self):
        self.assertEqual(review.local_rows(meta('파프리카 500g','3포장 단가 1800 세금 540 합계 5940')),[])
        data=meta('파프리카 500g\n3포장 단가 1800 세금 540 합계 5940');data['lines'][1]['attachment']='other.txt'
        self.assertEqual(review.local_rows(data),[])

    def test_supplier_is_scoped_to_each_page(self):
        rows=review.local_rows(meta(receipt(supplier='첫 농장'),receipt(supplier='둘째 농장')))
        self.assertEqual([row['supplier'] for row in rows],['첫 농장','둘째 농장']);self.assertEqual([row['line'] for row in rows],[3,6])

    def test_conflicting_supplier_labels_stay_empty(self):
        rows=review.local_rows(meta('공급업체: 다른 업체\n'+receipt()));self.assertEqual(rows[0]['supplier'],'')

    def test_table_and_receipt_pages_are_both_retained(self):
        table='거래처\t품목\t수량\t단위\t단가\t세금\t합계\n첫 농장\t감자\t2\t포장\t1000\t0\t2000'
        rows=review.local_rows(meta(table,receipt()));self.assertEqual(len(rows),2);self.assertEqual([r['item'] for r in rows],['감자','파프리카 500g'])

    def test_table_header_does_not_leak_into_another_page(self):
        table='거래처\t품목\t수량\t단가\t세금\t합계\n첫 농장\t감자\t2포장\t1000\t0\t2000'
        rows=review.local_rows(meta(table,'다른 농장\t메모\t999\t999\t999\t999'));self.assertEqual(len(rows),1)

    def test_numeric_row_order_and_original_text_remain_unchanged(self):
        data=meta(receipt(),receipt('440'));before=data['source'];rows=review.local_rows(data)
        self.assertEqual([r['tax'] for r in rows],['540','440']);self.assertEqual(data['source'],before)


class Invoice296Tests(unittest.TestCase):
    def test_repeated_final_totals_are_not_silently_combined(self):
        data=meta(receipt()+'\n총 청구 합계 5940원',receipt()+'\n총 청구 합계 5940원');rows=review.local_rows(data)
        result=review.assess(rows,data['source'],data);self.assertEqual(result['state'],'REVIEW')
        self.assertTrue(any('여러 페이지' in text for text in result['issues']));self.assertEqual(result['declared']['grandTotal'],'5940')

    def test_uncertain_final_label_cannot_be_reported_as_a_matching_total(self):
        data=meta(receipt()+'\n종 청구 합계 5940원');result=review.assess(review.local_rows(data),data['source'],data)
        self.assertEqual(result['state'],'REVIEW');self.assertNotIn('grandTotal',result['declared']);self.assertTrue(result['candidates']['grandTotal'][0]['ambiguous'])

    def test_uncertain_page_total_still_triggers_the_document_scope_check(self):
        data=meta(receipt()+'\n종 청구 합계 5940원',receipt()+'\n총 청구 합계 5940원')
        result=review.assess(review.local_rows(data),data['source'],data);self.assertTrue(any('여러 페이지' in text for text in result['issues']))

    def test_two_attachments_on_page_one_are_distinct_scopes(self):
        data=meta(receipt()+'\n총 청구 합계 5940원',receipt()+'\n총 청구 합계 5940원')
        for line in data['lines']:line['attachment']='first.txt' if line['page']==1 else 'second.txt';line['page']=1
        result=review.assess(review.local_rows(data),data['source'],data);self.assertEqual(result['state'],'REVIEW');self.assertTrue(any('여러 페이지' in text for text in result['issues']))

    def test_single_invoice_continued_on_second_page_can_match_one_final_total(self):
        data=meta(receipt(),receipt()+'\n공급가액 합계 10800원\n별도세금 합계 1080원\n배송비 0원\n총 청구 합계 11880원')
        result=review.assess(review.local_rows(data),data['source'],data);self.assertEqual(result['state'],'MATCH')

    def test_approval_cannot_bypass_repeated_final_scope_with_a_manual_total(self):
        data=meta(receipt()+'\n총 청구 합계 5940원',receipt()+'\n총 청구 합계 5940원');data['engines']=['TEXT']
        with tempfile.TemporaryDirectory() as folder,patch.object(documents,'extract',return_value=documents.RichText(data)):
            root=Path(folder);key=documents.handle(root,1,'upload',{'name':'two-invoices.txt','content':base64.b64encode(data['source'].encode()).decode()})['id']
            view=documents.handle(root,1,'get',{'id':key});self.assertEqual(len(view['rows']),2)
            rows=copy.deepcopy(view['rows'])
            for row in rows:row['sku']='S-SYNTHETIC296'
            with self.assertRaisesRegex(ValueError,'여러 페이지'):
                documents.handle(root,1,'approve',{'id':key,'version':view['version'],'rows':rows,'acknowledged':True,'moneyReview':{'grandTotal':'11880','currency':'KRW','reason':'원본 집계 확인 시험'}})
            after=documents.handle(root,1,'get',{'id':key});self.assertEqual(after['state'],'REVIEW');self.assertEqual(after['version'],view['version'])

    def test_reading_an_approved_document_does_not_reextract_or_change_its_rows(self):
        text='거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n농장\t감자\tS-DEMO296\t2\t포장\t1000\t0\t2000'
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);key=documents.handle(root,1,'upload',{'name':'approved.txt','content':base64.b64encode(text.encode()).decode()})['id']
            view=documents.handle(root,1,'get',{'id':key});documents.handle(root,1,'approve',{'id':key,'version':view['version'],'rows':view['rows']})
            before=documents.handle(root,1,'get',{'id':key})
            with patch.object(documents,'extract',side_effect=AssertionError('no repeat OCR')):after=documents.handle(root,1,'get',{'id':key})
            self.assertEqual(after['rows'],before['rows']);self.assertEqual(after['version'],before['version']);self.assertEqual(after['state'],'APPROVED')


class Image296Tests(unittest.TestCase):
    def test_real_receipt_recovers_three_items_and_reads_zero_tax_from_image(self):
        path=FIX/'new-receipt.jpg';before=hashlib.sha256(path.read_bytes()).digest();data=extract.extract_document(path);rows=review.local_rows(data)
        self.assertEqual(len(rows),3);self.assertEqual([r['tax'] for r in rows],['0','540','440'])
        self.assertTrue(any(line.get('ocrFieldCorrections') for line in data['lines']));self.assertEqual(hashlib.sha256(path.read_bytes()).digest(),before)

    def test_faint_skewed_table_recovers_with_primary_evidence_retained(self):
        path=FIX/'new-faint.png';before=hashlib.sha256(path.read_bytes()).digest();data=extract.extract_document(path);rows=review.local_rows(data)
        self.assertEqual([r['total'] for r in rows],['10000','5940','4840']);self.assertTrue(any(line.get('ocrTableRecovery',{}).get('primaryRetained') for line in data['lines']))
        self.assertEqual(hashlib.sha256(path.read_bytes()).digest(),before)

    def test_unruled_receipt_and_existing_header_do_not_trigger_table_rereading(self):
        with patch.object(extract,'run',side_effect=AssertionError('no OCR call')):
            self.assertIsNone(local.recover_ruled_region(FIX/'new-receipt.jpg',{}))
            self.assertIsNone(local.recover_ruled_region(FIX/'new-faint.png',{'header':[{'text':'품목 수량 단가 합계'}]}))

    def test_recovery_timeout_does_not_remove_partial_primary_words(self):
        groups={'old':[dict(text='부분 판독',left='100',top='420',width='80',height='20')]};before=copy.deepcopy(groups)
        with patch.object(extract,'run',side_effect=extract.ExtractionError('OCR_TIMEOUT','timeout')):self.assertIsNone(local.recover_ruled_region(FIX/'new-faint.png',groups))
        self.assertEqual(groups,before)

    def tax_groups(self):
        data=meta(receipt(''));words=[dict(text=t,left=str(x),top='340',width=str(w),height='28',conf='30') for t,x,w in [('4',71,15),('포장',94,54),('단가',172,51),('2500',232,64),('세금',319,75),('합계',417,52),('10000',481,79)]]
        return {'row':words}

    def test_blank_or_disagreeing_tax_readings_cannot_fill_zero(self):
        for readings in [('', ''),('세금 0 합계','세금 8 합계'),('세금 합계','세금 합계')]:
            groups=self.tax_groups();before=copy.deepcopy(groups)
            with patch.object(extract,'run',side_effect=readings):local.reread_receipt_tax(FIX/'new-receipt.jpg',groups)
            self.assertEqual(groups,before)

    def test_tax_recovery_preserves_two_literal_readings_and_prior_text(self):
        groups=self.tax_groups()
        with patch.object(extract,'run',side_effect=['세금 0 합계','세금0 합계']):local.reread_receipt_tax(FIX/'new-receipt.jpg',groups)
        changed=next(w for w in groups['row'] if w.get('fieldReadings'));self.assertEqual(changed['fieldOriginal'],'세금 합계');self.assertEqual(len(changed['fieldReadings']),2)

    def test_real_table_tax_label_is_read_from_pixels_and_both_tax_values_are_kept(self):
        data=extract.extract_document(FIX.parent/'document287/virtual.png');rows=review.local_rows(data)
        self.assertEqual([row['tax'] for row in rows],['0','600']);self.assertEqual([compact['supplier'].replace(' ','') for compact in rows],['테스트농장','테스트농장'])

    def test_unknown_header_is_not_replaced_unless_two_literal_labels_agree(self):
        header=[dict(text=text,left=str(100+i*80),top='300',width='60',height='20',conf='20') for i,text in enumerate(['품목','수량','단가','BES','합계'])]
        groups={'header':header};before=copy.deepcopy(groups)
        with patch.object(extract,'run',side_effect=['별도세금','세금']):local.reread_tax_header(FIX/'new-grid.png',groups)
        self.assertEqual(groups,before)
        with patch.object(extract,'run',side_effect=['별도 세금','별도세금']):local.reread_tax_header(FIX/'new-grid.png',groups)
        self.assertEqual(header[3]['headerOriginal'],'BES');self.assertEqual(len(header[3]['headerReadings']),2)

    def test_summary_amount_needs_two_matching_explicit_won_readings(self):
        words=[dict(text=text,left=str(x),top='300',width=str(width),height='30',conf='40') for text,x,width in [('배송비',70,90),('1,5002!',1100,130)]]
        groups={'summary':words};before=copy.deepcopy(groups)
        with patch.object(extract,'run',side_effect=['1,500원','15,000원','미확인']):local.reread_summary_lines(FIX/'new-grid.png',groups)
        self.assertEqual(groups,before)
        with patch.object(extract,'run',side_effect=['1,500원','1,500원']):local.reread_summary_lines(FIX/'new-grid.png',groups)
        self.assertEqual(groups['summary'][1]['summaryOriginal'],'1,5002!');self.assertEqual(groups['summary'][1]['text'],'1,500원')

    def test_summary_label_recovery_does_not_change_the_original_amount(self):
        words=[dict(text=text,left=str(x),top='300',width=str(width),height='30',conf='40') for text,x,width in [('종 청구 합계',70,160),('22,280원',1100,130)]]
        groups={'summary':words}
        with patch.object(extract,'run',side_effect=['총 청구 합계','총 청구 합계']):local.reread_summary_lines(FIX/'new-grid.png',groups)
        self.assertEqual(groups['summary'][0]['labelOriginal'],'종 청구 합계');self.assertEqual(groups['summary'][1]['text'],'22,280원')

    def test_summary_tie_break_uses_the_agreed_reading_rather_than_first_value(self):
        words=[dict(text=text,left=str(x),top='300',width='100',height='30',conf='40') for text,x in [('배송비',70),('1,5002!',1100)]];groups={'summary':words}
        with patch.object(extract,'run',side_effect=['1.500원','1,500원','1,500원']):local.reread_summary_lines(FIX/'new-grid.png',groups)
        self.assertEqual(groups['summary'][1]['text'],'1,500원');self.assertEqual(len(groups['summary'][1]['summaryReadings']),3)

    def test_explicit_foreign_currency_does_not_use_won_image_recovery(self):
        words=[dict(text=text,left=str(x),top='300',width='100',height='30',conf='40') for text,x in [('배송비',70),('USD 1,500',1100)]];groups={'summary':words};before=copy.deepcopy(groups)
        with patch.object(extract,'run',side_effect=AssertionError('no KRW conversion')):local.reread_summary_lines(FIX/'new-grid.png',groups)
        self.assertEqual(groups,before)


if __name__=='__main__':unittest.main()
