import unittest
from review_reference_codes import simple_raw,check

class ReferenceTests(unittest.TestCase):
 def test_simple(self):
  self.assertTrue(simple_raw('참기름',' 참기름(5g)'));self.assertTrue(simple_raw('참기름','참기름 0.5g'))
 def test_composite_rejected(self):
  self.assertFalse(simple_raw('고추기름','설탕 1g [소스소개] 매운소스:고추기름 1g'))
 def test_approximate_and_household(self):
  for raw in ['참기름 약간','참기름 1큰술','참기름(5g, 1큰술)','참기름 3~5g']:
   self.assertFalse(simple_raw('참기름',raw))
 def test_state_ambiguity_not_approved(self):
  self.assertEqual(check({'name_candidate':'대파'},{'raw':'대파5g'},{}),(None,'OUTSIDE_FIRST_REVIEW_SCOPE'))
 def test_catalog_change_fails(self):
  with self.assertRaisesRegex(ValueError,'CATALOG_CODE_NAME_CHANGED'):check({'name_candidate':'참기름'},{'raw':'참기름5g'},{})
 def test_reference(self):
  g={'name_candidate':'참기름','food_code_matching':{'total':1,'candidates':[{'source_code':'N0200000009a','name':'참기름'}]}}
  result,reason=check(g,{'raw':'참기름5g'},{'N0200000009a':'참기름'})
  self.assertEqual(result['name'],'참기름');self.assertEqual(reason,'GENERIC_REFERENCE_NAME_REVIEWED')

if __name__=='__main__':unittest.main()
