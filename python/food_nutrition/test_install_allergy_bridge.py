import tempfile
from pathlib import Path
import unittest
from install_allergy_bridge import install,ASSETS

class InstallTests(unittest.TestCase):
 def test_preserves_original_and_idempotent(self):
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp)/'info.html';original='<html><head></head><body><form id="health-state-form"><textarea name="allergy">대두</textarea></form></body></html>'
   p.write_text(original);self.assertEqual(install(p),'installed');first=p.read_bytes();self.assertEqual(install(p),'already_installed');self.assertEqual(p.read_bytes(),first)
   self.assertEqual(p.with_name('info.html.before_allergy.bak').read_text(),original)
   text=p.read_text();self.assertIn('<textarea name="allergy">대두</textarea>',text)
   for asset in ASSETS:self.assertEqual(text.count(asset),1)
 def test_upgrades_existing_adapter_before_health_scripts(self):
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp)/'info.html';original='<html><head><script defer src="/js/health-info.js"></script><link href="/css/food-allergy.css"><script src="/js/allergy-profile.js"></script><script src="/js/health-allergy-bridge.js"></script></head><body><form id="health-state-form"></form></body></html>'
   p.write_text(original);self.assertEqual(install(p),'installed');text=p.read_text();self.assertLess(text.index('/js/draft-state.js'),text.index('/js/health-info.js'));self.assertEqual(text.count('/js/draft-state.js'),1);self.assertLess(text.index('/js/draft-state.js'),text.index('/js/health-profile.js'));self.assertLess(text.index('/js/health-profile.js'),text.index('/js/health-info.js'));self.assertEqual(install(p),'already_installed');self.assertEqual(p.with_name('info.html.before_allergy.bak').read_text(),original)
 def test_unrecognized_not_changed(self):
  with tempfile.TemporaryDirectory() as temp:
   p=Path(temp)/'info.html';p.write_text('<html></html>')
   with self.assertRaises(ValueError):install(p)
   self.assertEqual(p.read_text(),'<html></html>')

if __name__=='__main__':unittest.main()
