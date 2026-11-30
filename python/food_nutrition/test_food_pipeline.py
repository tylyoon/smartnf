import unittest
from build_recipe_candidates import segments,parse_segment,match,index_catalog

class BoundaryTests(unittest.TestCase):
 def test_structural_boundaries(self):
  text='설탕 1g [소스소개] 매운소스:고추기름 1g<br />양파 2g'
  rows=list(segments(text));self.assertEqual(len(rows),4)
  for a,b,raw in rows:self.assertEqual(text[a:b],raw)
  self.assertEqual(parse_segment(rows[0][2])['name_candidate'],'설탕')
  self.assertEqual(parse_segment(rows[2][2])['name_candidate'],'고추기름')
 def test_dash_and_range(self):
  self.assertEqual(len(list(segments('양파 3 - 5g'))),1)
  self.assertEqual(len(list(segments('파프리카 20g - 소스 : 케첩 8g'))),2)
 def test_unresolved_colon_blocks(self):
  row=parse_segment('설탕 5g 두부소스:두부 15g')
  self.assertIn('COMPOSITE_OR_UNPARSED_COLON',row['review_reasons'])
  self.assertEqual(match(row['name_candidate'],index_catalog([{'name':'설탕','source_code':'a'}]),row)['total'],0)
 def test_fractions_preserved(self):
  for value in ['1⅓작은술','1 1/3작은술','3~5g']:
   self.assertEqual(parse_segment('소금 '+value)['quantities'][0]['raw'],value)
 def test_suffix(self):
  row=parse_segment('마늘다진것 2g');self.assertEqual(row['name_candidate'],'마늘');self.assertEqual(row['preparation_candidate'],'다진것')
  row=parse_segment('표고버섯마른것 1g');self.assertEqual(row['name_candidate'],'표고버섯');self.assertEqual(row['state_candidates'],['말린것'])
 def test_digit_not_quantity(self):
  self.assertEqual(parse_segment('비타민B12g')['quantities'],[])
 def test_unbalanced_blocks(self):
  row=parse_segment('양파(20g');self.assertIn('UNBALANCED_PARENTHESES',row['review_reasons'])

class EndToEndTests(unittest.TestCase):
 def test_full_run_and_hashes(self):
  import json,hashlib,tempfile
  from pathlib import Path
  from run_food_pipeline import run
  from review_reference_codes import RULES
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp)
   (p/'recipes.json').write_text(json.dumps([{'recipe_id':'1','name':'검사','ingredients_raw':'참기름 5g [소스소개] 소스:고춧가루(2g)'}]))
   (p/'summary.json').write_text(json.dumps({'run_complete':True,'catalog_complete':True,'collected':1}))
   unique=dict(RULES.values())
   (p/'catalog.jsonl').write_text('\n'.join(json.dumps({'source_code':c,'name':n,'nutrients':{'sodium':{'status':'missing'}}}) for c,n in unique.items()))
   out,audit=run(p/'recipes.json',p/'summary.json',p/'catalog.jsonl',p/'out')
   self.assertEqual(audit['status'],'COMPLETED');self.assertEqual(audit['source_span_errors'],0)
   self.assertEqual(audit['reviewed_reference_name_occurrences'],1)
   for name,digest in audit['output_sha256'].items():self.assertEqual(hashlib.sha256((out/name).read_bytes()).hexdigest(),digest)
 def test_failure_stays_incomplete(self):
  import json,tempfile
  from pathlib import Path
  from run_food_pipeline import run
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp);(p/'recipes.json').write_text('[]');(p/'summary.json').write_text('{"run_complete": false}')
   with self.assertRaises(ValueError):run(p/'recipes.json',p/'summary.json',p/'catalog.jsonl',p/'out')
   summary=next((p/'out').rglob('pipeline_summary.json'))
   self.assertEqual(json.loads(summary.read_text())['status'],'INCOMPLETE')

if __name__=='__main__':unittest.main()
