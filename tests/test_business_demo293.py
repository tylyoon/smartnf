"""The offline scenario must never reuse real keys, accounts or runtime stores."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import business_demo


class Demo293Tests(unittest.TestCase):
    def test_complete_offline_flow_ignores_configured_runtime_paths_and_credentials(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);sentinel=root/'must-not-open.sqlite';sentinel.write_bytes(b'PRIVATE SENTINEL')
            with patch.dict(os.environ,SMARTNF_TRADE_DB=str(sentinel),SMARTNF_DOCUMENT_DIR=str(root/'must-not-open-inbox'),GEMINI_API_KEY='unused-test-secret'):
                result=business_demo.run(root/'output');self.assertEqual(os.environ['SMARTNF_TRADE_DB'],str(sentinel));self.assertEqual(os.environ['GEMINI_API_KEY'],'unused-test-secret')
            self.assertEqual(sentinel.read_bytes(),b'PRIVATE SENTINEL');self.assertFalse((root/'must-not-open-inbox').exists())
            self.assertEqual(result['networkAttempts'],0);self.assertFalse(result['realMailAccount']);self.assertFalse(result['realERP']);self.assertFalse(result['realPayment'])
            self.assertEqual(result['mail']['duplicateImported'],0);self.assertEqual(result['erp']['writes'],1);self.assertEqual(result['trade']['invoiceDifference'],0);self.assertTrue(result['backup']['restoredDocumentValuesEqual'])
            self.assertTrue((root/'output/SmartNF_OFFLINE_MAIL.eml').is_file());self.assertTrue((root/'output/SmartNF_OFFLINE_APPROVED.xlsx').is_file())

    def test_existing_example_files_are_not_overwritten(self):
        with tempfile.TemporaryDirectory() as folder:
            file=Path(folder)/'SmartNF_OFFLINE_MAIL.eml';file.write_bytes(b'KEEP')
            with self.assertRaises(ValueError):business_demo.run(Path(folder))
            self.assertEqual(file.read_bytes(),b'KEEP');self.assertFalse((Path(folder)/'simulation-result.json').exists())
