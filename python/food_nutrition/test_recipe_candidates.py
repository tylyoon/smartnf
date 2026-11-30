import unittest
from build_recipe_candidates import segments,parse_segment,index_catalog,match
class CandidateTests(unittest.TestCase):
 def test_spans(self):
  text='쇠고기(우둔살, 20g), 양파 5g\n고명'
  rows=list(segments(text)); self.assertEqual(len(rows),3)
  for a,b,raw in rows:self.assertEqual(text[a:b],raw)
 def test_equivalent(self):
  row=parse_segment('연두부 75g(3/4모)');self.assertEqual(row['name_candidate'],'연두부');self.assertEqual(len(row['quantities']),2)
 def test_parentheses(self):
  row=parse_segment('바나나(150g)');self.assertEqual(row['name_candidate'],'바나나')
 def test_shared(self):
  self.assertIn('AMBIGUOUS_OR_SHARED_QUANTITY',parse_segment('파프리카(각 15g씩)')['review_reasons'])
 def test_missing(self):
  self.assertIn('NO_EXPLICIT_QUANTITY',parse_segment('참깨 약간')['review_reasons'])
 def test_headers(self):
  self.assertEqual(parse_segment('고명')['kind'],'heading')
  self.assertEqual(parse_segment('양념 다진 마늘(10g)')['name_candidate'],'마늘')
 def test_variants(self):
  idx=index_catalog([{'source_code':'a','name':'양파, 생것'},{'source_code':'b','name':'양파, 삶은것'}]);row=match('양파',idx)
  self.assertEqual(row['total'],2);self.assertIsNone(row['confirmed_code'])
 def test_no_substring(self):
  self.assertEqual(match('파',index_catalog([{'source_code':'a','name':'파슬리, 생것'}]))['total'],0)
 def test_cut(self):
  row=parse_segment('닭고기(가슴살, 120g)');self.assertEqual(row['name_candidate'],'닭고기');self.assertEqual(row['part_candidates'],['가슴살'])
 def test_root(self):
  row=parse_segment('인삼(1뿌리)');self.assertEqual(row['name_candidate'],'인삼');self.assertEqual(row['quantities'][0]['unit_raw'],'뿌리')
 def test_filter(self):
  idx=index_catalog([{'source_code':'a','name':'닭고기, 가슴살, 생것'},{'source_code':'b','name':'닭고기, 다리, 생것'}])
  row=match('닭고기',idx,parse_segment('닭고기(가슴살, 120g)'));self.assertEqual(row['total'],1);self.assertEqual(row['candidates'][0]['source_code'],'a')
 def test_unknown_descriptor(self):
  row=parse_segment('스팸(마일드) 10g');self.assertEqual(row['descriptor_candidates'],['마일드'])
 def test_ambiguous_amount(self):
  row=parse_segment('파프리카(각 15g씩)');self.assertEqual(row['name_candidate'],'파프리카');self.assertIn('AMBIGUOUS_OR_SHARED_QUANTITY',row['review_reasons'])
 def test_alias(self):
  idx=index_catalog([{'source_code':'a','name':'올리브유'}]);self.assertEqual(match('올리브오일',idx)['total'],1)
 def test_detail(self):
  idx=index_catalog([{'source_code':'a','name':'호박, 애호박, 생것'},{'source_code':'b','name':'호박, 늙은호박, 생것'}]);r=match('애호박',idx)
  self.assertEqual(r['total'],1);self.assertEqual(r['candidates'][0]['source_code'],'a')
 def test_pepper_ambiguity(self):
  idx=index_catalog([{'source_code':'a','name':'후추, 검은색, 가루'},{'source_code':'b','name':'후추, 흰색, 가루'}]);self.assertEqual(match('후춧가루',idx)['total'],2)
 def test_no_product_substitution(self):
  idx=index_catalog([{'source_code':'a','name':'간장'},{'source_code':'b','name':'밀, 강력밀가루'}])
  self.assertEqual(match('저염간장',idx)['total'],0);self.assertEqual(match('밀가루',idx)['total'],0)
if __name__=='__main__':unittest.main()
