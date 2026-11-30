import json
from pathlib import Path
import tempfile
import unittest
from export_food_browser import export,SOURCES

def inputs(folder,count=1):
    folder.mkdir()
    for source in SOURCES:
        rows=[{'id':source+':'+str(i),'source_code':str(i),'name':'식품'+str(i),'group':'검사',
               'basis_raw':'100ml','nutrients':{'sodium':{'raw':'Tr','value':None,'status':'trace','unit':'mg'},
               'fat':{'raw':'','value':None,'status':'blank','unit':'g'},
               'protein':{'raw':0,'value':0,'status':'numeric','unit':'g'}}} for i in range(count)]
        (folder/(source+'.jsonl')).write_text('\n'.join(json.dumps(r) for r in rows),encoding='utf-8')

class ExportTests(unittest.TestCase):
    def test_preserves_basis_missing_trace_and_zero(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);inputs(p/'in');m=export(p/'in',p/'out')
            r=json.loads((p/'out'/m['version']/'rda_10_4-000.json').read_text())['rda_10_4:0']
            self.assertEqual(r['basis_raw'],'100ml');self.assertEqual(r['nutrients']['sodium']['status'],'trace')
            self.assertIsNone(r['nutrients']['fat']['value']);self.assertEqual(r['nutrients']['protein']['value'],0)
    def test_chunking_and_repeated_export(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);inputs(p/'in',257);m=export(p/'in',p/'out')
            self.assertEqual(export(p/'in',p/'out'),m)
            index=json.loads((p/'out'/m['version']/'rda_10_4-index.json').read_text())
            self.assertEqual(index[-1]['chunk'],'rda_10_4-001.json')
    def test_invalid_input_keeps_manifest(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp);inputs(p/'in');export(p/'in',p/'out');before=(p/'out/manifest.json').read_bytes()
            f=p/'in/rda_10_4.jsonl';f.write_bytes(f.read_bytes()+b'\n'+f.read_bytes())
            with self.assertRaises(ValueError):export(p/'in',p/'out')
            self.assertEqual((p/'out/manifest.json').read_bytes(),before)

if __name__=='__main__':unittest.main()
