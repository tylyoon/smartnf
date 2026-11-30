"""Independent original-media protocol, layout evidence, durable totals and approval gates."""
import base64
import copy
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_extract as extract
import document_review as review
import document_vision as vision
import documents as docs
from test_document_ai_response import network,answer

ROWS=[dict(supplier='테스트 농장',item='양송이 1kg',sku='S-MUSHROOM',qty='3',quantityUnit='pack',unitPrice='9000',tax='0',total='27000',line='2'),dict(supplier='테스트 농장',item='후추 100g 병',sku='S-PEPPER',qty='2',quantityUnit='pack',unitPrice='3000',tax='600',total='6600',line='3')]
SOURCE='거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n테스트 농장\t양송이 1kg\tS-MUSHROOM\t3\t포장\t9000\t0\t27000\n테스트 농장\t후추 100g 병\tS-PEPPER\t2\t포장\t3000\t600\t6600\n공급가액 합계 33,000원\n별도세금 합계 600원\n배송비 0원\n총 청구 합계 33,600원'

def visual():
    rows=[{k:v for k,v in r.items() if k!='line'} for r in ROWS]
    for r in rows:r.update(evidence=r['item']+' '+r['qty']+'포장 '+r['unitPrice']+' '+r['tax']+' '+r['total'],page=1,box=[100,100,150,900])
    return {'rows':rows,'totals':[dict(kind=k,amount=v,currency='KRW',evidence=k+' '+v+'원',page=1,box=[]) for k,v in [('subtotal','33000'),('tax','600'),('shipping','0'),('grandTotal','33600')]]}
def response(result):return answer([{'text':json.dumps(result)}])
def png():
    from PIL import Image
    out=io.BytesIO();Image.new('RGB',(100,100),'white').save(out,'PNG');return out.getvalue()

class Vision289Tests(unittest.TestCase):
    def test_original_bytes_not_ocr_text_are_sent_once_with_configured_model(self):
        raw=png()
        with network(response(visual())) as calls:result=vision.read(raw,'PRIVATE_NAME.png')
        self.assertEqual(len(calls),1);request=calls[0];body=json.loads(request.data);parts=body['contents'][0]['parts']
        self.assertEqual(base64.b64decode(parts[0]['inlineData']['data']),raw);self.assertEqual(parts[0]['inlineData']['mimeType'],'image/png');self.assertEqual(result,visual())
        self.assertNotIn('PRIVATE_NAME',json.dumps(body));self.assertIn('independently',parts[1]['text']);self.assertIn('gemini-test',request.full_url)
    def test_pdf_pages_and_original_mime_are_validated(self):
        from reportlab.pdfgen.canvas import Canvas
        out=io.BytesIO();c=Canvas(out);c.drawString(40,700,'page 1');c.showPage();c.drawString(40,700,'page 2');c.save()
        data=visual();data['rows'][0]['page']=2
        with network(response(data)) as calls:vision.read(out.getvalue(),'test.pdf')
        self.assertEqual(json.loads(calls[0].data)['contents'][0]['parts'][0]['inlineData']['mimeType'],'application/pdf')
    def test_invalid_media_does_not_contact_provider(self):
        for name,raw in [('file.svg',b'<svg/>'),('empty.png',b''),('large.png',b'x'*5_000_001)]:
            with network() as calls:
                with self.assertRaises(extract.ExtractionError):vision.read(raw,name)
                self.assertFalse(calls)
    def test_malformed_visual_rows_pages_and_boxes_are_rejected(self):
        for change in [{'page':True},{'page':2},{'box':[1,2,0,3]},{'box':[0,0,1001,20]},{'item':None},{'evidence':''},{'tax':float('nan')}]:
            data=visual();data['rows'][0].update(change)
            with self.subTest(change=change),self.assertRaises(extract.ExtractionError):vision.parse(response(data),1)
    def test_partial_or_thought_only_visual_output_is_not_accepted(self):
        for output in [answer([{'thought':True,'text':json.dumps(visual())}]),answer([{'text':json.dumps(visual())}],reason='MAX_TOKENS')]:
            with self.assertRaises(extract.ExtractionError):vision.parse(output,1)
    def test_summary_kind_and_amount_types_cannot_silently_change(self):
        data=visual();data['totals'][0]['kind']='discount'
        with self.assertRaises(extract.ExtractionError):vision.parse(response(data),1)
        data=visual();data['totals'][0]['amount']=33000
        with self.assertRaises(extract.ExtractionError):vision.parse(response(data),1)
    def test_unmatched_image_evidence_is_labelled_and_never_called_agreement(self):
        metadata=dict(source='unrelated OCR',lines=[dict(number=1,page=1,text='unrelated OCR')]);rows,comparison=vision.reconcile(visual(),metadata,[])
        self.assertEqual(comparison[0]['state'],'VISION_ONLY');self.assertEqual(metadata['lines'][1]['origin'],'GEMINI_VISION');self.assertEqual(rows[0]['sku'],'')
        self.assertEqual(comparison[0]['ocrText'],'')
        empty={'source':'','lines':[]};visual_rows,_=vision.reconcile(visual(),empty,[])
        for row in visual_rows:self.assertEqual(empty['source'].splitlines()[row['line']-1],empty['lines'][row['line']-1]['text'])
    def test_matching_local_row_is_compared_by_fields_and_values_are_not_repaired(self):
        data=visual();data['rows'][0]['total']='999'
        metadata=dict(source=SOURCE,lines=[dict(number=i,page=1,text=t) for i,t in enumerate(SOURCE.splitlines(),1)])
        rows,comparison=vision.reconcile(data,metadata,ROWS)
        self.assertEqual(rows[0]['total'],'999');self.assertEqual(comparison[0]['state'],'DIFFERENCE');self.assertTrue(any(d['field']=='total' for d in comparison[0]['differences']))

class Money289Tests(unittest.TestCase):
    def test_separate_net_tax_and_grand_total_match_without_guessing(self):
        result=review.assess(ROWS,SOURCE);self.assertEqual(result['state'],'MATCH');self.assertEqual(result['calculated']['subtotal'],'33000');self.assertEqual(result['calculated']['grandTotal'],'33600')
    def test_literal_330008_is_never_trimmed_to_fit_rows(self):
        for value in ['330008원','330,008원']:
            result=review.assess(ROWS,SOURCE.replace('33,000원',value));self.assertEqual(result['state'],'REVIEW');self.assertEqual(result['declared']['subtotal'],'330008')
    def test_malformed_currency_remains_unknown_even_when_rows_sum_to_33000(self):
        result=review.assess(ROWS,SOURCE.replace('33,000원','33,0008'));self.assertNotIn('subtotal',result['declared']);self.assertEqual(result['state'],'REVIEW')
    def test_visual_and_ocr_summary_disagreement_is_visible(self):
        data=visual();data['totals'][0]['amount']='34000';result=review.assess(ROWS,SOURCE,{'vision':data});self.assertEqual(result['state'],'REVIEW');self.assertNotIn('subtotal',result['declared'])
    def test_explicit_manual_resolution_requires_reason_and_keeps_candidates(self):
        source=SOURCE.replace('33,000원','33,0008');confirmation={'subtotal':'33000','currency':'KRW'}
        self.assertEqual(review.assess(ROWS,source,review=confirmation)['state'],'REVIEW')
        confirmation['reason']='원본 이미지의 공급가액 합계33000원 직접 확인';result=review.assess(ROWS,source,review=confirmation)
        self.assertEqual(result['state'],'MATCH');self.assertIn('33,0008',result['candidates']['subtotal'][0]['evidence'])
    def test_missing_tax_is_not_filled_with_zero(self):
        rows=copy.deepcopy(ROWS);rows[1]['tax']='';result=review.assess(rows,SOURCE);self.assertEqual(result['state'],'REVIEW');self.assertFalse(result['review'])
    def test_shipping_and_signed_manual_adjustment_are_separate_from_item_amounts(self):
        source=SOURCE.replace('배송비 0원','배송비 1000원').replace('33,600원','34,100원');self.assertEqual(review.assess(ROWS,source)['state'],'REVIEW')
        result=review.assess(ROWS,source,review={'adjustment':'-500','reason':'원본 할인500원 확인'});self.assertEqual(result['state'],'MATCH');self.assertEqual(result['calculated']['grandTotal'],'34100')
    def test_foreign_currency_or_unknown_currency_requires_review(self):
        source=SOURCE.replace('원','USD');result=review.assess(ROWS,source);self.assertEqual(result['state'],'REVIEW')
        self.assertEqual(review.assess(ROWS,SOURCE,review={'currency':'USD'})['state'],'REVIEW')
    def test_no_printed_totals_is_reported_without_fabricating_declarations(self):
        result=review.assess(ROWS,'items only');self.assertEqual(result['state'],'NOT_PRINTED');self.assertEqual(result['declared'],{})
    def test_repeated_conflicting_page_totals_do_not_choose_by_arithmetic(self):
        result=review.assess(ROWS,SOURCE+'\n供給\n공급가액 합계 10,000원');self.assertEqual(result['state'],'REVIEW');self.assertNotIn('subtotal',result['declared'])
    def test_geometric_column_parser_keeps_explicit_quantity_unit_and_empty_tax(self):
        def line(number,texts):
            return dict(number=number,page=1,text=' '.join(texts),words=[dict(text=t,box=[i*100,number*30,40,20]) for i,t in enumerate(texts)])
        metadata={'lines':[line(1,['품목명','수량','단가','세금','합계']),line(2,['토마토','2포장','3000','','6000'])]}
        rows=review.layout_rows(metadata);self.assertEqual(rows[0]['qty'],'2');self.assertEqual(rows[0]['quantityUnit'],'pack');self.assertEqual(rows[0]['tax'],'');self.assertTrue(metadata['tableRegions'])

class Document289Tests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=Path(t.name)
        self.key=self.call('upload',name='invoice.txt',content=base64.b64encode(SOURCE.encode()).decode())['id'];self.rows=self.call('get')['rows']
    def call(self,action,**data):return docs.handle(self.root,1,action,{'id':getattr(self,'key',''),**data})
    def test_server_blocks_approval_on_document_total_mismatch(self):
        rows=copy.deepcopy(self.rows);rows[0].update(qty='4',total='36000')
        with self.assertRaisesRegex(ValueError,'문서 금액'):self.call('approve',version=1,rows=rows)
        self.assertEqual(self.call('get')['state'],'REVIEW')
    def test_summary_only_edits_are_durable_and_cas_protected(self):
        r=self.call('saveDraft',version=1,draftRevision=0,rows=self.rows,moneyReview={'currency':'KRW'});self.assertEqual(r['draftRevision'],1)
        r=self.call('saveDraft',version=1,draftRevision=1,rows=self.rows,moneyReview={'currency':'KRW','reason':'원본 확인'});self.assertEqual(r['draftRevision'],2)
        self.assertEqual(self.call('get')['money']['review']['reason'],'원본 확인')
        with self.assertRaisesRegex(ValueError,'다른 화면'):self.call('approve',version=1,draftRevision=1,rows=self.rows)
    def test_approved_summary_is_frozen_and_tampering_blocks_export(self):
        self.call('approve',version=1,rows=self.rows);result=self.call('get');self.assertEqual(result['money']['state'],'MATCH')
        with docs.connect(self.root,1) as db:db.execute("UPDATE doc_money SET payload='{}' WHERE id=?",(self.key,));db.commit()
        with self.assertRaisesRegex(ValueError,'집계 이력'):self.call('excel',version=2)
    def test_image_requires_consent_and_sends_original_when_consented(self):
        raw=png();metadata=dict(source=SOURCE,lines=[dict(number=i,page=1,text=t) for i,t in enumerate(SOURCE.splitlines(),1)],engines=['OCR'])
        for consent in [False,True]:
            with tempfile.TemporaryDirectory() as folder,patch.object(docs,'extract',return_value=docs.RichText(copy.deepcopy(metadata))),patch.object(vision,'read',return_value=visual()) as reader:
                key=docs.handle(Path(folder),1,'upload',dict(name='original.png',content=base64.b64encode(raw).decode(),ai=consent))['id'];result=docs.handle(Path(folder),1,'get',dict(id=key))
            self.assertEqual(reader.call_count,int(consent))
            if consent:self.assertEqual(reader.call_args.args,(raw,'original.png'));self.assertEqual(result['analysis']['vision']['mode'],'ORIGINAL_MEDIA')
    def test_visual_failure_preserves_ocr_and_does_not_make_a_paid_text_retry(self):
        metadata=dict(source=SOURCE,lines=[dict(number=i,page=1,text=t) for i,t in enumerate(SOURCE.splitlines(),1)],engines=['OCR'])
        with patch.object(docs,'extract',return_value=docs.RichText(metadata)),patch.object(vision,'read',side_effect=extract.ExtractionError('AI_QUOTA','quota')),patch.object(extract,'gemini',side_effect=AssertionError('no paid retry')):
            key=self.call('upload',name='new.png',content=base64.b64encode(png()).decode(),ai=True)['id'];result=self.call('get',id=key)
        self.assertEqual(result['state'],'REVIEW');self.assertEqual(result['analysis']['vision']['state'],'FAILED');self.assertEqual(len(result['rows']),2)
    def test_original_visual_read_can_continue_when_local_ocr_fails(self):
        with patch.object(docs,'extract',side_effect=extract.ExtractionError('OCR_NOT_READY','missing')),patch.object(vision,'read',return_value=visual()):
            key=self.call('upload',name='no-ocr.png',content=base64.b64encode(png()).decode(),ai=True)['id'];result=self.call('get',id=key)
        self.assertEqual(result['state'],'REVIEW');self.assertEqual(len(result['rows']),2);self.assertEqual(result['analysis']['comparison'][0]['state'],'VISION_ONLY')

class Evidence289Tests(unittest.TestCase):
    def test_one_valid_original_image_summary_is_partial_not_two_reader_agreement(self):
        result=review.assess(ROWS,SOURCE.replace('33,000원','33,0008'),{'vision':visual()})
        self.assertEqual(result['state'],'PARTIAL');self.assertEqual(result['declared']['subtotal'],'33000');self.assertTrue(result['warnings']);self.assertFalse(result['issues'])
    def test_visual_amount_without_matching_literal_evidence_remains_unknown(self):
        data=visual();data['totals'][0]['evidence']='공급가액 33,0008';result=review.assess(ROWS,SOURCE.replace('33,000원','33,0008'),{'vision':data})
        self.assertEqual(result['state'],'REVIEW');self.assertNotIn('subtotal',result['declared'])
    def test_manual_note_without_printed_summary_is_not_a_verified_total(self):
        result=review.assess(ROWS,'items only',review={'reason':'원본 확인'})
        self.assertEqual(result['state'],'NOT_PRINTED')
    def test_currency_reread_never_drops_a_digit_without_two_matching_image_readings(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'crop.png';Image.new('RGB',(200,80),'white').save(path)
            def words():return {1:[dict(text='공급가액합계',left='1',top='1',width='40',height='20'),dict(text='33,0008',left='50',top='1',width='120',height='20')]}
            for readings,expected in [(['33,000원','33,000원'],'33000원'),(['33,000원','330,008원'],'33,0008'),(['330008','330008'],'33,0008')]:
                groups=words()
                with patch.object(extract,'run',side_effect=readings):extract.reread_currency(path,groups)
                self.assertEqual(groups[1][1]['text'],expected)
    def test_matching_document_grand_total_does_not_hide_a_different_subtotal(self):
        result=review.assess(ROWS,SOURCE.replace('33,000원','30,000원'))
        self.assertEqual(result['state'],'REVIEW');self.assertTrue(any(message.startswith('subtotal') for message in result['issues']))
    def test_export_reopens_and_keeps_frozen_document_totals_in_readable_and_raw_sheets(self):
        from openpyxl import load_workbook
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);key=docs.handle(root,1,'upload',dict(name='totals.txt',content=base64.b64encode(SOURCE.encode()).decode()))['id'];document=docs.handle(root,1,'get',dict(id=key));docs.handle(root,1,'approve',dict(id=key,version=1,rows=document['rows']))
            data=docs.handle(root,1,'excel',dict(id=key,version=2));book=load_workbook(io.BytesIO(base64.b64decode(data['content'])),read_only=True)
            values=dict(list(book['문서 금액'].values)[1:]);self.assertEqual(values['문서 공급가액 합계'],33000);self.assertEqual(values['문서 총 청구액'],33600)
            raw=dict(list(book['집계 원본 값'].values)[1:]);self.assertEqual(raw['문서 subtotal'],'33000');self.assertEqual(raw['문서 grandTotal'],'33600');book.close()
    def test_missing_shipping_is_not_presented_as_declared_zero(self):
        result=review.assess(ROWS,SOURCE.replace('배송비 0원\n',''));self.assertNotIn('shipping',result['declared']);self.assertEqual(result['calculated']['shipping'],'')
    def test_empty_visual_rows_do_not_erase_successful_local_rows(self):
        metadata=dict(source=SOURCE,lines=[dict(number=i,page=1,text=t) for i,t in enumerate(SOURCE.splitlines(),1)],engines=['OCR']);data=visual();data['rows']=[]
        with tempfile.TemporaryDirectory() as folder,patch.object(docs,'extract',return_value=docs.RichText(metadata)),patch.object(vision,'read',return_value=data):
            root=Path(folder);key=docs.handle(root,1,'upload',dict(name='rows.png',content=base64.b64encode(png()).decode(),ai=True))['id'];result=docs.handle(root,1,'get',dict(id=key))
        self.assertEqual(len(result['rows']),2);self.assertEqual(result['analysis']['vision']['state'],'PARTIAL');self.assertEqual(result['analysis']['comparison'][0]['state'],'OCR_ONLY')
