import unittest
from inspect_food_db import cell
class CellTests(unittest.TestCase):
 def test_missing_not_zero(self):
  for v in [None,'','-','Tr','tr','(Tr)']:
   self.assertIsNone(cell(v)['value'])
  self.assertEqual(cell(0)['value'],0)
  self.assertEqual(cell('(0)')['status'],'quoted_or_calculated')
 def test_quoted_units_and_raw(self):
  x=cell('(1,100)');self.assertEqual(x['value'],1100);self.assertEqual(x['raw'],'(1,100)');self.assertEqual(x['status'],'quoted_or_calculated')
 def test_invalid(self):
  for v in ['#N/A','NaN','Inf',-1,'=1+1','100mg']:
   self.assertEqual(cell(v)['status'],'invalid')
if __name__=='__main__':unittest.main()
