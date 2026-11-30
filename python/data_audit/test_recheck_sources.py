import json,tempfile,unittest
from pathlib import Path
import recheck_sources as r

def fixture():
 data=[]
 for rid,name in r.RECIPES.items():data.append({'RCP_SEQ':rid,'RCP_NM':name,'RCP_PARTS_DTLS':'두부 100g','MANUAL01':'1. 준비한다.','MANUAL02':'2. 익힌다.'})
 return json.dumps({'COOKRCP01':{'total_count':len(data),'row':data,'RESULT':{'CODE':'INFO-000'}}},ensure_ascii=False).encode()
def health(cid):return b'<fixture/>',{'content_id':cid,'title':r.HEALTH[cid],'sections':[{'section_id':'101','title':'개요','html':'공통 자료'}]}

class RecheckTests(unittest.TestCase):
 def test_success_retains_duplicate_hold_and_does_not_release(self):
  with tempfile.TemporaryDirectory() as td:
   out=Path(td)/'new';summary=r.run(out,health,lambda *_:fixture(),{}, {},sleep=lambda _:None)
   self.assertTrue(summary['complete']);self.assertEqual(summary['calls']['health'],5);self.assertEqual(summary['calls']['recipe_pages'],1)
   self.assertEqual(len(summary['identical_health_section_groups'][0]),5)
   self.assertTrue(all(not x['automatic_release'] for x in summary['results']));self.assertFalse(summary['originals_modified']);self.assertFalse(summary['runtime_updated'])
   self.assertEqual(len(list(out.glob('recipe_*.raw.json'))),6)
   self.assertNotIn('html',(out/'summary.json').read_text())
 def test_recipe_issue_remains(self):
  raw=json.loads(fixture());raw['COOKRCP01']['row'][0]['RCP_PARTS_DTLS']='';del raw['COOKRCP01']['row'][1]['MANUAL01']
  with tempfile.TemporaryDirectory() as td:
   summary=r.run(Path(td)/'run',health,lambda *_:json.dumps(raw).encode(),{}, {},sleep=lambda _:None)
   issues={x['id']:x.get('remaining_issues') for x in summary['results'] if x['dataset']=='recipe'}
   self.assertIn('ingredients_missing',issues['33']);self.assertIn('step_number_gap',issues['36'])
 def test_health_auth_stop_and_recipe_error_are_partial(self):
  def fail(_):raise r.CheckError('HTTP_403')
  def bad_page(*_):raise r.CheckError('HTTP_429')
  with tempfile.TemporaryDirectory() as td:
   summary=r.run(Path(td)/'run',fail,bad_page,{}, {},sleep=lambda _:None)
   self.assertFalse(summary['complete']);self.assertFalse(summary['duplicate_check_complete']);self.assertEqual(summary['calls']['health'],1)
   self.assertEqual(len(summary['results']),11)
 def test_page_duplicates_stop_and_existing_folder_untouched(self):
  raw=json.loads(fixture());raw['COOKRCP01']['row'][1]=raw['COOKRCP01']['row'][0]
  with tempfile.TemporaryDirectory() as td:
   out=Path(td)/'run';summary=r.run(out,health,lambda *_:json.dumps(raw).encode(),{}, {},sleep=lambda _:None)
   self.assertIn('RECIPE_DUPLICATE_ID',summary['errors']);before=(out/'summary.json').read_bytes()
   with self.assertRaises(FileExistsError):r.run(out,health,lambda *_:fixture(),{}, {},sleep=lambda _:None)
   self.assertEqual((out/'summary.json').read_bytes(),before)
 def test_secret_error_redacted_and_quantity_kept(self):
  self.assertEqual(r.code(Exception('https://example/?TOKEN=private')),'REQUEST_OR_PROCESSING_FAILED')
  self.assertEqual(r.normalize({'RCP_SEQ':'1','RCP_NM':'두부','RCP_PARTS_DTLS':'두부 0.5g','INFO_WGT':'100'})['ingredients_raw'],'두부 0.5g')

if __name__=='__main__':unittest.main()
