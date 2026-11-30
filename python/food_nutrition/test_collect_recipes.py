import json,tempfile,unittest
from pathlib import Path
from collect_recipes import collect,decode_response,StopCollection

def response(total,ids):return json.dumps({'COOKRCP01':{'total_count':str(total),'RESULT':{'CODE':'INFO-000'},'row':[{'RCP_SEQ':str(i),'RCP_NM':'음식'+str(i),'RCP_PARTS_DTLS':'두부 20g, 참깨 약간','INFO_WGT':'','MANUAL01':'1. 조리'} for i in ids]}}).encode()
class Tests(unittest.TestCase):
 def test_trial_and_missing_weight(self):
  with tempfile.TemporaryDirectory() as d:
   r=collect('not-a-real-key',Path(d)/'run',fetch=lambda a,b:response(7,range(1,6)));self.assertEqual(r['collected'],5);self.assertFalse(r['catalog_complete']);self.assertEqual(r['missing_portion_weight'],5)
 def test_full(self):
  with tempfile.TemporaryDirectory() as d:
   r=collect('not-a-real-key',Path(d)/'run',True,fetch=lambda a,b:response(3,range(1,4)));self.assertTrue(r['catalog_complete'])
 def test_errors(self):
  for code in ['INFO-100','INFO-110','INFO-300']:
   with self.assertRaises(StopCollection):decode_response(json.dumps({'RESULT':{'CODE':code}}).encode())
 def test_duplicate_and_partial(self):
  with tempfile.TemporaryDirectory() as d:
   out=Path(d)/'run'
   with self.assertRaises(StopCollection):collect('not-a-real-key',out,fetch=lambda a,b:response(5,[1,1,2,3,4]))
   self.assertFalse((out/'summary.json').exists());self.assertTrue((out/'INCOMPLETE.txt').exists())
 def test_count_mismatch(self):
  with tempfile.TemporaryDirectory() as d:
   with self.assertRaises(StopCollection):collect('not-a-real-key',Path(d)/'run',fetch=lambda a,b:response(7,[1,2]))
 def test_invalid_json(self):
  with self.assertRaises(StopCollection):decode_response(b'<html>error</html>')
if __name__=='__main__':unittest.main()
