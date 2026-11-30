import json
from pathlib import Path
import tempfile
import unittest
from build_ingredient_review import build,key_for,safe_cell

def row():
    return {'kind':'ingredient_candidate','recipe_id':'1','recipe_name':'예시','source_span':[0,5],
        'raw':'양파 5g','name_candidate':'양파','quantities':[], 'descriptor_candidates':[],
        'part_candidates':[],'state_candidates':[],'preparation_candidate':None,'review_reasons':[],
        'approved_for_calculation':False,'food_code_matching':{'total':1,'candidates':[{'source_code':'a','name':'양파, 생것'}],
        'truncated':False,'confirmed_code':None}}

class ReviewTests(unittest.TestCase):
    def test_descriptors_not_merged(self):
        a=row();b=row();b['descriptor_candidates']=['껍질'];self.assertNotEqual(key_for(a),key_for(b))
    def test_preparation_not_merged(self):
        a=row();b=row();b['preparation_candidate']='다진';self.assertNotEqual(key_for(a),key_for(b))
    def test_csv_formula(self):
        self.assertEqual(safe_cell(' =1+1'),"' =1+1");self.assertEqual(safe_cell('양파'),'양파')
    def test_single_remains_pending(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);(p/'ingredient_candidates.jsonl').write_text(json.dumps(row()),encoding='utf-8')
            (p/'summary.json').write_text(json.dumps({'schema_version':'0.2','counts':{'ingredient_candidate':1,'heading':0}}))
            output,audit=build(p,p/'out');record=json.loads((output/'review_queue.jsonl').read_text())
            self.assertEqual(audit['confirmed_codes'],0);self.assertEqual(record['review_status'],'PENDING')
            self.assertIn('SINGLE_CANDIDATE_STILL_UNCONFIRMED',record['review_flags'])
    def test_reject_old_version(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);(p/'summary.json').write_text('{"schema_version":"0.1"}')
            with self.assertRaisesRegex(ValueError,'VERSION_02'):build(p,p/'out')
    def test_reject_count_mismatch(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);(p/'ingredient_candidates.jsonl').write_text(json.dumps(row()))
            (p/'summary.json').write_text(json.dumps({'schema_version':'0.2','counts':{'ingredient_candidate':2}}))
            with self.assertRaisesRegex(ValueError,'ROW_COUNT'):build(p,p/'out')

if __name__=='__main__':unittest.main()
