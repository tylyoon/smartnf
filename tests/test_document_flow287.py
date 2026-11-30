"""Draft durability, ownership, CAS and conservative catalog proposals."""
import base64
import copy
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import documents as docs
from trade_workflows import product_proposals
from test_business_documents import SOURCE

class Flow287Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
        self.key=self.call('upload',name='invoice.txt',content=base64.b64encode(SOURCE.encode()).decode())['id']
        self.doc=self.call('get');self.rows=copy.deepcopy(self.doc['rows'])
    def call(self,action,**data):return docs.handle(self.root,1,action,{'id':getattr(self,'key',''),**data})
    def draft(self,**data):return self.call('saveDraft',version=1,rows=self.rows,org='BUY',**data)
    def test_draft_survives_reload_without_changing_approved_version_or_initial(self):
        self.rows[0]['item']='양송이 1kg';self.draft(draftRevision=0)
        loaded=self.call('get');self.assertEqual(loaded['version'],1);self.assertEqual(loaded['rows'],self.doc['rows']);self.assertEqual(loaded['draft']['rows'][0]['item'],'양송이 1kg');self.assertEqual(loaded['draft']['org'],'BUY')
        self.assertEqual(self.call('history',version=1)['rows'],self.doc['rows'])
    def test_idempotent_lost_response_and_stale_tab_cannot_overwrite(self):
        self.draft(draftRevision=0);self.assertTrue(self.draft(draftRevision=0)['unchanged'])
        self.rows[0]['qty']='3'
        with self.assertRaisesRegex(ValueError,'다른 화면'):self.draft(draftRevision=0)
        self.assertEqual(self.draft(draftRevision=1)['draftRevision'],2)
    def test_two_tabs_racing_allow_one_distinct_draft(self):
        def write(qty):
            rows=copy.deepcopy(self.rows);rows[0]['qty']=str(qty)
            try:return self.call('saveDraft',version=1,draftRevision=0,rows=rows)['draftRevision']
            except ValueError:return 'conflict'
        with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(write,[3,4]))
        self.assertEqual(sorted(map(str,results)),['1','conflict'])
    def test_other_member_cannot_read_or_save_or_preview(self):
        for action in ['get','saveDraft','preview']:
            with self.assertRaisesRegex(ValueError,'문서를 찾을'):docs.handle(self.root,2,action,{'id':self.key,'version':1,'rows':self.rows})
    def test_final_approval_requires_latest_draft_and_freezes_it(self):
        self.draft(draftRevision=0)
        with self.assertRaisesRegex(ValueError,'다른 화면'):self.call('approve',version=1,rows=self.rows)
        self.call('approve',version=1,draftRevision=1,rows=self.rows)
        approved=self.call('get');self.assertEqual(approved['state'],'APPROVED');self.assertIsNone(approved['draft'])
        with self.assertRaises(ValueError):self.call('saveDraft',version=2,rows=self.rows,draftRevision=0)
    def test_retry_archives_draft_and_stale_retry_cannot_discard_it(self):
        self.draft(draftRevision=0)
        with self.assertRaises(ValueError):self.call('retryExtraction',version=1,discardDraft=True,_queue=True)
        self.call('retryExtraction',version=1,draftRevision=1,discardDraft=True,_queue=True)
        self.assertEqual(self.call('history',version=2)['rows'],self.rows)
        self.assertEqual(self.call('get')['version'],3)
        with docs.connect(self.root,1) as db:self.assertEqual(db.execute('SELECT count(*) FROM doc_draft_history').fetchone()[0],1)
    def test_image_preview_returns_original_and_rejects_bad_pages(self):
        from PIL import Image
        from io import BytesIO
        output=BytesIO();Image.new('RGB',(80,60),'white').save(output,'PNG');raw=output.getvalue()
        key=self.call('upload',name='source.png',content=base64.b64encode(raw).decode(),_queue=True)['id']
        result=self.call('preview',id=key,page=1);self.assertEqual(base64.b64decode(result['content']),raw);self.assertEqual(result['mime'],'image/png')
        for page in [0,2,True,21,'1']:
            with self.assertRaises(ValueError):self.call('preview',id=key,page=page)
    def test_pdf_preview_rasterizes_page_and_rejects_other_pages(self):
        from reportlab.pdfgen.canvas import Canvas
        from io import BytesIO
        output=BytesIO();c=Canvas(output);c.drawString(40,800,'PRIVATE PAGE ONE');c.showPage();c.drawString(40,800,'PRIVATE PAGE TWO');c.save()
        key=self.call('upload',name='source.pdf',content=base64.b64encode(output.getvalue()).decode(),_queue=True)['id']
        result=self.call('preview',id=key,page=2);self.assertEqual(result['pages'],2);self.assertTrue(base64.b64decode(result['content']).startswith(b'\x89PNG'))
        with self.assertRaises(ValueError):self.call('preview',id=key,page=3)

class Matching287Tests(unittest.TestCase):
    def setUp(self):
        self.catalog=[dict(id='S-ONE',name='양송이 1kg',supplierName='테스트 농장',pack=1000,unit='g',price=9000,active=True),dict(id='S-TWO',name='후추 100g 병',supplierName='테스트 농장',pack=100,unit='g',price=3000,active=True)]
        self.row=dict(item='양송이 1kg',supplier='테스트 농장',qty='3',quantityUnit='pack',unitPrice='9000',tax='0',total='27000',sku='')
    def propose(self,row=None,catalog=None):return product_proposals(catalog or self.catalog,[row or self.row])[0]
    def test_unique_exact_supplier_name_spec_can_link_without_changing_money(self):
        result=self.propose();self.assertEqual(result['autoLink'],'S-ONE');self.assertEqual(result['row'],self.row)
    def test_ocr_confusions_are_candidates_never_automatic_assignments(self):
        for wrong in ['양송이 118','양송이 119','후추 1008 병']:
            result=self.propose({**self.row,'item':wrong});self.assertIsNone(result['autoLink']);self.assertTrue(result['candidates'])
    def test_ambiguity_wrong_spec_supplier_unit_or_inactive_blocks_automatic_link(self):
        for catalog in [[*self.catalog,{**self.catalog[0],'id':'S-OTHER'}],[{**self.catalog[0],'pack':500}],[{**self.catalog[0],'active':False}]]:self.assertIsNone(self.propose(catalog=catalog)['autoLink'])
        for row in [{**self.row,'supplier':'다른 농장'},{**self.row,'quantityUnit':'kg'}]:self.assertIsNone(self.propose(row)['autoLink'])
    def test_unrelated_item_has_no_suggestions(self):self.assertEqual(self.propose({**self.row,'item':'세탁 세제'})['candidates'],[])

class UnitReread287Tests(unittest.TestCase):
    def test_size_is_changed_only_when_independent_image_reading_returns_a_unit(self):
        from PIL import Image
        import document_extract as extract
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'unit.png';Image.new('RGB',(100,50),'white').save(path)
            words=[dict(text='품목',left='1',top='1',width='10',height='10'),dict(text='118',left='20',top='1',width='30',height='10')]
            for reading,expected in [('118','118'),('wrong','118'),('1kg','1kg')]:
                groups={1:copy.deepcopy(words)}
                with patch.object(extract,'run',return_value=reading):extract.reread_units(path,groups)
                self.assertEqual(groups[1][1]['text'],expected)
                if reading=='1kg':self.assertEqual(groups[1][1]['ocrOriginal'],'118')
    def test_plain_numbers_without_a_product_or_spec_context_are_not_reread(self):
        from PIL import Image
        import document_extract as extract
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'numbers.png';Image.new('RGB',(100,50),'white').save(path)
            groups={1:[dict(text='118',left='1',top='1',width='20',height='10')]}
            with patch.object(extract,'run',side_effect=AssertionError('not a size context')):extract.reread_units(path,groups)

class UnitAgreement288Tests(unittest.TestCase):
    def word_fixture(self):
        return {1:[dict(text='상품',left='1',top='1',width='10',height='10'),dict(text='1008',left='20',top='1',width='30',height='10')]}
    def test_one_unit_reading_or_three_conflicting_units_does_not_change_text(self):
        import document_extract as extract
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'token.png';Image.new('RGB',(100,50),'white').save(path)
            for readings in [['100g','1008','1008'],['100g','100kg','100ml']]:
                groups=self.word_fixture()
                with patch.object(extract,'run',side_effect=readings):extract.reread_units(path,groups)
                word=groups[1][1];self.assertEqual(word['text'],'1008');self.assertTrue(word['unitReview']);self.assertEqual(word['unitReadings'],readings)
    def test_two_size_and_segmentation_readings_must_agree(self):
        import document_extract as extract
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'token.png';Image.new('RGB',(100,50),'white').save(path);groups=self.word_fixture()
            with patch.object(extract,'run',side_effect=['100g','100g']) as run:extract.reread_units(path,groups)
            word=groups[1][1];self.assertEqual(word['text'],'100g');self.assertFalse(word['unitReview']);self.assertEqual(word['ocrOriginal'],'1008');self.assertEqual(run.call_count,2)
    def test_original_png_and_pdf_both_recover_the_known_product_names(self):
        import document_extract as extract
        for name in ['virtual.png','virtual.pdf']:
            # Temporary directory prevents OCR render intermediates in the fixtures.
            import shutil
            with tempfile.TemporaryDirectory() as folder:
                path=Path(folder)/name;shutil.copyfile(Path(__file__).parent/'fixtures/document287'/name,path);meta=extract.extract_document(path)
            compact=extract.re.sub(r'\s+','',meta['source'])
            self.assertIn('양송이1kg',compact);self.assertIn('후추100g병',compact)
            corrections=[r for line in meta['lines'] for r in line.get('ocrCorrections',[])]
            self.assertTrue(corrections);self.assertTrue(all(len(r['readings'])>=2 for r in corrections))
    def test_unresolved_unit_is_a_visible_review_issue(self):
        import document_extract as extract
        row=dict(supplier='농장',item='상품 1008',sku='S-EXPLICIT',qty='2',quantityUnit='pack',unitPrice='3000',tax='0',total='6000',line='1')
        source='농장 상품 1008 S-EXPLICIT 2 포장 3000 0 6000'
        issues=extract.issues([row],source,[dict(text=source,ocrUncertainUnits=[dict(text='1008',readings=['100g','1008','1008'])])])
        self.assertTrue(any('단위 판독 불확실' in warning for warning in issues[0]['warnings']))
    def test_literal_numeric_product_codes_are_not_replaced_with_units(self):
        import document_extract as extract
        from PIL import Image,ImageDraw,ImageFont
        with tempfile.TemporaryDirectory() as folder:
            for value in ['118','1008']:
                image=Image.new('RGB',(200,90),'white');draw=ImageDraw.Draw(image);font=ImageFont.load_default(size=40);draw.text((10,10),value,fill='black',font=font)
                x,y,right,bottom=draw.textbbox((10,10),value,font=font);path=Path(folder)/(value+'.png');image.save(path)
                groups={1:[dict(text='상품코드',left='0',top='0',width='1',height='1'),dict(text=value,left=str(x),top=str(y),width=str(right-x),height=str(bottom-y))]}
                extract.reread_units(path,groups);self.assertEqual(groups[1][1]['text'],value);self.assertFalse(groups[1][1].get('unitReread',False))
    def test_money_after_pack_or_total_label_is_not_treated_as_a_size(self):
        import document_extract as extract
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'price.png';Image.new('RGB',(100,50),'white').save(path)
            for label in ['포장','합계','단가','금액','세금']:
                groups={1:[dict(text=label,left='1',top='1',width='10',height='10'),dict(text='9008',conf='40',left='20',top='1',width='30',height='10')]}
                with patch.object(extract,'run',side_effect=AssertionError('money must not be reread as a size')):extract.reread_units(path,groups)
                self.assertEqual(groups[1][1]['text'],'9008')
