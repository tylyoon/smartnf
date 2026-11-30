"""Document tests use temporary member inboxes; never touch the user's files."""
import base64
from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import urllib.error
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import documents as docs
import document_extract as extract
import test_business_trade

SOURCE='거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n테스트농장\t양송이\tS-DEMO279\t2\t포장\t9000\t0\t18000'

class DocumentTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);self.root=Path(temp.name)
    def call(self,action,member=1,**data):return docs.handle(self.root,member,action,data)
    def upload(self,name='invoice.txt',content=None,**extra):
        return self.call('upload',name=name,content=base64.b64encode((content or SOURCE.encode())).decode(),**extra)['id']
    def approved(self,source=SOURCE):
        key=self.upload(content=source.encode());view=self.call('get',id=key)
        self.call('approve',id=key,version=view['version'],rows=view['rows']);return key,self.call('get',id=key)
    def test_background_queue_survives_polling_and_preserves_initial_snapshot(self):
        key=self.upload(_queue=True);pending=self.call('get',id=key)
        self.assertEqual(pending['extraction']['state'],'QUEUED');self.assertEqual(pending['rows'],[])
        docs.work_pending(self.root);result=self.call('get',id=key)
        self.assertEqual(result['state'],'REVIEW');self.assertEqual(len(result['rows']),1)
        self.assertEqual(self.call('history',id=key,version=1)['rows'],result['rows'])
    def test_standalone_background_worker_extracts_and_resumes_input(self):
        import subprocess
        key=self.upload(_queue=True)
        worker=Path(__file__).resolve().parents[1]/'tools/business/document_jobs.py'
        environment={**os.environ,'SMARTNF_DOCUMENT_DIR':str(self.root)}
        completed=subprocess.run([sys.executable,str(worker)],capture_output=True,text=True,env=environment,timeout=30)
        self.assertEqual(completed.returncode,0);self.assertEqual(json.loads(completed.stdout)['extracted'],1)
        view=self.call('get',id=key);self.call('approve',id=key,version=view['version'],rows=view['rows']);self.call('send',id=key,_queue=True)
        completed=subprocess.run([sys.executable,str(worker)],capture_output=True,text=True,env=environment,timeout=30)
        self.assertEqual(json.loads(completed.stdout)['verified'],1);self.assertEqual(self.call('get',id=key)['state'],'SENT')
    def test_file_duplicate_is_single_job_even_concurrently(self):
        with ThreadPoolExecutor(max_workers=2) as pool:ids=list(pool.map(lambda _:self.upload(_queue=True),range(2)))
        self.assertEqual(ids[0],ids[1])
        with docs.connect(self.root,1) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM doc_job').fetchone()[0],1)
            self.assertEqual(db.execute('SELECT sum(duplicate) FROM uploads').fetchone()[0],1)
    def test_active_lease_cannot_be_stolen_and_expired_work_resumes(self):
        key=self.upload(_queue=True)
        with docs.connect(self.root,1) as db:
            db.execute("UPDATE doc_job SET state='RUNNING',lease=?,attempt=1 WHERE id=?",(time.time()+100,key));db.commit()
            self.assertFalse(docs.process_job(db,key))
            with self.assertRaises(ValueError):self.call('retryExtraction',id=key,version=1)
            db.execute('UPDATE doc_job SET lease=0 WHERE id=?',(key,));db.commit()
        docs.work_pending(self.root);self.assertEqual(self.call('get',id=key)['state'],'REVIEW')
    def test_cached_source_resumes_ai_phase_without_repeating_ocr(self):
        key=self.upload(_queue=True)
        metadata={'source':SOURCE,'lines':[{'number':i,'text':text,'page':1}for i,text in enumerate(SOURCE.splitlines(),1)],'engines':['OCR']}
        with docs.connect(self.root,1) as db:
            db.execute('INSERT INTO doc_extract VALUES(?,?,?)',(key,1,json.dumps(metadata)));db.commit()
        with patch.object(docs,'extract',side_effect=AssertionError('must reuse OCR')):docs.work_pending(self.root)
        self.assertEqual(self.call('get',id=key)['state'],'REVIEW')
    def test_stale_worker_result_is_fenced_by_token(self):
        key=self.upload(_queue=True)
        def steal(path):
            with docs.connect(self.root,1) as other:other.execute("UPDATE doc_job SET token='replacement',lease=? WHERE id=?",(time.time()+240,key));other.commit()
            return SOURCE
        with docs.connect(self.root,1) as db,patch.object(docs,'extract',side_effect=steal):self.assertFalse(docs.process_job(db,key))
        self.assertEqual(self.call('get',id=key)['state'],'EXTRACTING')
    def test_repeated_crash_stops_at_limit_and_keeps_original(self):
        key=self.upload(_queue=True)
        with docs.connect(self.root,1) as db:db.execute("UPDATE doc_job SET state='RUNNING',lease=0,attempt=3 WHERE id=?",(key,));db.commit()
        docs.work_pending(self.root);failed=self.call('get',id=key)
        self.assertEqual(failed['extraction']['error_code'],'RESTART_LIMIT');self.assertEqual(base64.b64decode(self.call('original',id=key)['content']),SOURCE.encode())
    def test_missing_ocr_has_actionable_failure_and_original_retry(self):
        key=self.upload(name='scan.png',content=b'bad image',_queue=True)
        with patch.object(docs,'extract',side_effect=extract.ExtractionError('OCR_NOT_READY','kor 언어팩을 설치하세요.')):docs.work_pending(self.root)
        failed=self.call('get',id=key);self.assertEqual(failed['extraction']['error_code'],'OCR_NOT_READY');self.assertIn('kor',failed['note'])
        with patch.object(docs,'extract',return_value=SOURCE):self.call('retryExtraction',id=key,version=1)
        self.assertEqual(self.call('get',id=key)['version'],2)
    def test_member_isolation_for_original_history_and_workers(self):
        key=self.upload()
        for action in ('get','history','original','processPending'):
            with self.assertRaises(ValueError):self.call(action,member=2,id=key,version=1)
    def test_missing_tax_and_unit_are_not_fabricated(self):
        source='품목\t수량\t단가\t합계\n후추\t2kg\t3000\t6000';rows=extract.structured_rows(source)
        self.assertEqual((rows[0]['tax'],rows[0]['qty'],rows[0]['quantityUnit']),('','2','kg'))
        problems=extract.issues(rows,source)[0]['warnings'];self.assertTrue(any('단위' in p for p in problems));self.assertTrue(any('세금' in p for p in problems))
    def test_explicit_label_fields_and_page_evidence(self):
        source='거래처:테스트농장 | 상품:양송이 | SKU:S-DEMO279 | 수량:2포장 | 단가:9,000원 | 세금:0원 | 합계:18,000원'
        rows=extract.structured_rows(source);self.assertEqual((rows[0]['qty'],rows[0]['unitPrice'],rows[0]['quantityUnit']),('2','9000','pack'))
        self.assertTrue(extract.issues(rows,source)[0]['evidence']['item']['matches'])
    def test_optimistic_save_and_immutable_approval_history(self):
        key=self.upload();before=self.call('get',id=key);rows=before['rows'];rows[0]['qty']='3';rows[0]['total']='27000'
        self.call('save',id=key,version=1,rows=rows)
        with self.assertRaises(ValueError):self.call('save',id=key,version=1,rows=rows)
        self.assertEqual(self.call('history',id=key,version=1)['rows'][0]['qty'],'2')
        self.call('approve',id=key,version=2,rows=rows);self.assertEqual(self.call('get',id=key)['version'],3)
        with self.assertRaises(ValueError):self.call('save',id=key,version=3,rows=rows)
        with self.assertRaises(ValueError):self.call('retryExtraction',id=key,version=3,discardDraft=True)
    def test_reextract_keeps_saved_draft_before_overwriting(self):
        key=self.upload();rows=self.call('get',id=key)['rows'];rows[0]['item']='직접 수정';self.call('save',id=key,version=1,rows=rows)
        with self.assertRaises(ValueError):self.call('retryExtraction',id=key,version=2)
        self.call('retryExtraction',id=key,version=2,discardDraft=True)
        self.assertEqual(self.call('history',id=key,version=2)['rows'][0]['item'],'직접 수정')
        self.assertEqual(self.call('get',id=key)['rows'][0]['item'],'양송이')
    def test_approval_requires_valid_arithmetic_and_finite_numbers(self):
        key=self.upload();rows=self.call('get',id=key)['rows']
        for invalid in ('NaN','Infinity','-1','900000000000000'):
            rows[0]['tax']=invalid
            with self.assertRaises((ValueError,ArithmeticError)):self.call('approve',id=key,version=1,rows=rows)
        rows[0]['tax']='0';rows[0]['total']='1'
        with self.assertRaises(ValueError):self.call('approve',id=key,version=1,rows=rows)
    def test_inbox_approval_contract_checks_org_role_sku_supplier_and_units(self):
        f=test_business_trade.TradeFlow(methodName='test_purchase_to_settlement');f.setUp();self.addCleanup(f.doCleanups)
        env=patch.dict(os.environ,SMARTNF_TRADE_DB=str(f.root/'trade.db'));env.start();self.addCleanup(env.stop)
        source=SOURCE.replace('테스트농장','산지').replace('S-DEMO279',f.sku)
        key=self.upload(content=source.encode());rows=self.call('get',id=key)['rows']
        with self.assertRaises(ValueError):self.call('approve',id=key,version=1,rows=rows,org=f.buyer,_reviewContract=True,acknowledged=True)
        f.buy('staffUpdate',member=1,role='FINANCE')
        rows[0]['quantityUnit']='kg'
        with self.assertRaises(ValueError):self.call('approve',id=key,version=1,rows=rows,org=f.buyer,_reviewContract=True,acknowledged=True)
        rows[0]['quantityUnit']='pack';rows[0]['supplier']='다른 공급자'
        with self.assertRaises(ValueError):self.call('approve',id=key,version=1,rows=rows,org=f.buyer,_reviewContract=True,acknowledged=True)
        rows[0]['supplier']='산지';self.call('approve',id=key,version=1,rows=rows,org=f.buyer,_reviewContract=True,acknowledged=True)
    def test_unapproved_send_rejected_and_version_conflict(self):
        key=self.upload()
        with self.assertRaises(ValueError):self.call('send',id=key)
        view=self.call('get',id=key);self.call('approve',id=key,version=1,rows=view['rows'])
        with self.assertRaises(ValueError):self.call('send',id=key,version=1,_reviewContract=True)
    def test_partial_readback_failure_preserves_success_then_resumes_without_duplicates(self):
        source=SOURCE+'\n테스트농장\t후추\tS-SECOND\t1\t포장\t3000\t0\t3000';key,approved=self.approved(source)
        record=f'{key}-{approved["version"]}-2'
        with docs.connect(self.root,1) as db:db.execute('INSERT INTO destination VALUES(?,?)',(record,'{"wrong":true}'));db.commit()
        self.call('send',id=key,_queue=True);docs.work_pending(self.root)
        partial=self.call('get',id=key);self.assertEqual(partial['input']['run']['state'],'PARTIAL');self.assertEqual([r['state'] for r in partial['input']['lines']],['VERIFIED','FAILED'])
        with docs.connect(self.root,1) as db:
            self.assertEqual(json.loads(db.execute('SELECT payload FROM destination WHERE record=?',(record,)).fetchone()[0]),{'wrong':True})
            db.execute('DELETE FROM destination WHERE record=?',(record,));db.commit()
        self.call('send',id=key,_queue=True);docs.work_pending(self.root)
        done=self.call('get',id=key);self.assertEqual(done['state'],'SENT');self.assertEqual([r['attempts'] for r in done['input']['lines']],[1,2])
        self.call('send',id=key)
        with docs.connect(self.root,1) as db:self.assertEqual(db.execute('SELECT count(*) FROM receipt').fetchone()[0],2)
    def test_tampered_approved_payload_is_not_transmitted(self):
        key,approved=self.approved()
        with docs.connect(self.root,1) as db:db.execute("UPDATE doc SET rows='[]' WHERE id=?",(key,));db.commit()
        with self.assertRaises(ValueError):self.call('send',id=key)
    def test_excel_formula_cells_stay_strings_and_readback_matches(self):
        key=self.upload();rows=self.call('get',id=key)['rows'];rows[0]['item']='=HYPERLINK("https://invalid")';self.call('approve',id=key,version=1,rows=rows)
        from openpyxl import load_workbook
        book=load_workbook(io.BytesIO(base64.b64decode(self.call('excel',id=key)['content'])),read_only=True)
        self.assertEqual(book.active['C2'].data_type,'s');book.close()
    def test_legacy_sent_document_can_be_retried_without_duplicate_records(self):
        key,approved=self.approved();self.call('send',id=key)
        with docs.connect(self.root,1) as db:db.execute('DELETE FROM input_line');db.execute('DELETE FROM input_run');db.commit()
        self.call('send',id=key)
        with docs.connect(self.root,1) as db:self.assertEqual(db.execute('SELECT count(*) FROM receipt').fetchone()[0],1)
    def test_ai_error_is_visible_and_uses_rule_proposals_without_auto_approval(self):
        with patch.object(extract,'gemini',side_effect=extract.ExtractionError('AI_AUTH','키 설정을 확인하세요.')):key=self.upload(ai=True)
        view=self.call('get',id=key);self.assertEqual(view['state'],'REVIEW');self.assertEqual(view['extraction']['error_code'],'AI_AUTH');self.assertEqual(len(view['rows']),1)
    def test_diagnostics_never_return_secret_or_private_command_path(self):
        with patch.dict(os.environ,GEMINI_API_KEY='do-not-expose-secret',GEMINI_DOCUMENT_MODEL='gemini-test',SMARTNF_TESSERACT_CMD='/private/absent'):
            value=self.call('health');self.assertNotIn('do-not-expose-secret',json.dumps(value));self.assertNotIn('/private',json.dumps(value));self.assertFalse(value['ocr']['ready']);self.assertTrue(value['ai']['configured'])
    def test_environment_does_not_open_or_create_a_document_database(self):
        with patch.object(docs,'connect',side_effect=AssertionError('readiness must not touch inbox storage')):
            self.assertIn('ocr',self.call('health'))
        self.assertFalse((self.root/'1').exists())
    def test_read_only_environment_still_requires_a_positive_member(self):
        with self.assertRaises(ValueError):self.call('health',member=0)
    def test_ai_probe_is_rate_limited(self):
        proposal={'item':'Pepper','qty':'2','unitPrice':'3000','tax':'0','total':'6000','line':3}
        with patch.object(extract,'gemini',return_value=[proposal]):self.assertTrue(self.call('probe')['ready'])
        self.assertEqual(self.call('probe')['code'],'AI_COOLDOWN')

    def test_numeric_evidence_compares_whole_value_not_substrings(self):
        row={'supplier':'농장','item':'후추','sku':'S1','qty':'2','unitPrice':'9','tax':'0','total':'18','line':1,'quantityUnit':'pack'}
        quality=extract.issues([row],'농장 후추 수량 2 단가 9000 세금 0 합계 18000')[0]
        self.assertFalse(quality['evidence']['unitPrice']['matches']);self.assertFalse(quality['evidence']['total']['matches'])
    def test_http_resume_only_queues_and_does_not_hold_request_during_ocr(self):
        key=self.upload(_queue=True)
        with patch.object(docs,'process_job',side_effect=AssertionError('must stay asynchronous')):self.assertTrue(self.call('processPending',id=key,_queue=True)['queued'])
    def test_gemini_schema_source_numbering_and_unknown_fields(self):
        proposal={'supplier':'농장','item':'후추','sku':'','qty':'2','unitPrice':'3000','tax':'','total':'6000','line':2,'quantityUnit':''}
        body=json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps([proposal])}]}}]}).encode()
        captured=[]
        class Response:
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,n):return body
        class Opener:
            def open(self,request,timeout):captured.append(request);return Response()
        with patch.dict(os.environ,GEMINI_API_KEY='test-secret',GEMINI_DOCUMENT_MODEL='gemini-test'),patch.object(extract.urllib.request,'build_opener',return_value=Opener()):
            rows=extract.gemini('거래명세\n후추 2 3000 6000')
        self.assertEqual(rows[0]['tax'],'');request=json.loads(captured[0].data)
        self.assertIn('responseSchema',request['generationConfig']);self.assertIn('2: 후추',request['contents'][0]['parts'][0]['text']);self.assertNotIn('test-secret',request['contents'][0]['parts'][0]['text'])
    def test_gemini_auth_failure_never_exposes_provider_error_body(self):
        class Opener:
            def open(self,*args,**kwargs):raise urllib.error.HTTPError('https://api',403,'Forbidden',{},io.BytesIO(b'private-provider-error'))
        with patch.dict(os.environ,GEMINI_API_KEY='test-secret',GEMINI_DOCUMENT_MODEL='gemini-test'),patch.object(extract.urllib.request,'build_opener',return_value=Opener()):
            with self.assertRaises(extract.ExtractionError) as result:extract.gemini('test')
        self.assertEqual(result.exception.code,'AI_AUTH');self.assertNotIn('private-provider',str(result.exception))

class RealExtractionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from PIL import Image,ImageDraw,ImageFont
        cls.temp=tempfile.TemporaryDirectory();cls.folder=Path(cls.temp.name)
        fontpath=next((p for p in [Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'),Path(os.getenv('WINDIR','C:/Windows'))/'Fonts/malgun.ttf'] if p.is_file()),Path('/missing-font'))
        if not fontpath.is_file():raise unittest.SkipTest('한국어 예시 이미지 생성용 CJK 글꼴 없음')
        image=Image.new('RGB',(2200,480),'white');draw=ImageDraw.Draw(image);font=ImageFont.truetype(str(fontpath),34)
        for y,values in [(60,['거래처','품목','SKU','수량','단위','단가','세금','합계']),(150,['테스트농장','양송이','S-DEMO279','2','포장','9000','0','18000'])]:
            for x,value in zip([40,300,600,1000,1170,1300,1540,1740],values):draw.text((x,y),value,font=font,fill='black')
        image.save(cls.folder/'receipt.png');image.save(cls.folder/'receipt.jpg',quality=95)
        from reportlab.pdfgen import canvas
        from reportlab.lib.utils import ImageReader
        c=canvas.Canvas(str(cls.folder/'scan.pdf'),pagesize=(1100,240));c.drawImage(ImageReader(image),0,0,width=1100,height=240);c.save()
        c=canvas.Canvas(str(cls.folder/'text.pdf'));c.drawString(40,750,'Supplier | Item | SKU | Qty | UnitPrice | Tax | Total');c.drawString(40,720,'Farm | Pepper | S-DEMO279 | 2 | 3000 | 0 | 6000');c.save()
        cls.ocr_ready=extract.capabilities()['ocr']['ready']
    @classmethod
    def tearDownClass(cls):cls.temp.cleanup()
    def check_ocr(self,name):
        if not self.ocr_ready:self.skipTest('실제 OCR 도구·선택 언어팩 미설치')
        result=extract.extract_document(self.folder/name);rows=extract.structured_rows(result['source'])
        self.assertIn('OCR',result['engines']);self.assertEqual((rows[0]['item'],rows[0]['qty'],rows[0]['unitPrice'],rows[0]['total']),('양송이','2','9000','18000'))
        self.assertTrue(result['lines'][1]['box']);self.assertEqual(result['lines'][1]['page'],1)
    def test_real_korean_png_ocr(self):self.check_ocr('receipt.png')
    def test_real_korean_jpeg_ocr(self):self.check_ocr('receipt.jpg')
    def test_real_scanned_pdf_ocr(self):self.check_ocr('scan.pdf')
    def test_text_pdf_uses_text_without_ocr(self):
        with patch.object(extract,'ocr',side_effect=AssertionError('text PDF must not invoke OCR')):result=extract.extract_document(self.folder/'text.pdf')
        self.assertEqual(result['engines'],['PDF_TEXT']);self.assertEqual(extract.structured_rows(result['source'])[0]['total'],'6000')
    def test_html_only_email_extracts_table_and_ignores_active_content(self):
        from email.message import EmailMessage
        html='<html><head><style>private css</style></head><body><script>private script</script><table>'+''.join('<tr>'+''.join('<td>'+value+'</td>' for value in line.split('\t'))+'</tr>'for line in SOURCE.splitlines())+'</table></body></html>'
        message=EmailMessage();message.set_content(html,subtype='html');path=self.folder/'html.eml';path.write_bytes(message.as_bytes())
        result=extract.extract_document(path);self.assertNotIn('private',result['source']);self.assertEqual(extract.structured_rows(result['source'])[0]['qty'],'2')
    def test_xlsx_and_email_attachments_preserve_source_context(self):
        from openpyxl import Workbook
        book=Workbook();sheet=book.active;sheet.title='거래명세';sheet.append(SOURCE.splitlines()[0].split('\t'));sheet.append(SOURCE.splitlines()[1].split('\t'));book.save(self.folder/'invoice.xlsx')
        result=extract.extract_document(self.folder/'invoice.xlsx');self.assertEqual(extract.structured_rows(result['source'])[0]['sku'],'S-DEMO279');self.assertEqual(result['lines'][1]['attachment'],'거래명세')
        from email.message import EmailMessage
        message=EmailMessage();message.set_content('Test invoice');message.add_attachment(SOURCE.encode(),maintype='text',subtype='plain',filename='invoice.txt');(self.folder/'invoice.eml').write_bytes(message.as_bytes())
        result=extract.extract_document(self.folder/'invoice.eml');self.assertTrue(any(line['attachment']=='invoice.txt' for line in result['lines']));self.assertEqual(len(extract.structured_rows(result['source'])),1)

if __name__=='__main__':unittest.main()
