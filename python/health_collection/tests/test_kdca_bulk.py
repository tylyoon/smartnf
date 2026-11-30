import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('kdca_bulk', BASE / 'kdca_bulk.py')
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)


def xml(cid='6765', code='S001'):
    return (f'<HEAD><CODE>{code}</CODE></HEAD><svc><CNTNTS_SN>{cid}</CNTNTS_SN>'
            '<CNTNTSSJ>고혈압 환자의 식이요법</CNTNTSSJ><cntntsClList>'
            '<cntntsCl><CNTNTS_CL_NM>식사</CNTNTS_CL_NM><CNTNTSCLSN>101</CNTNTSCLSN>'
            '<CNTNTS_CL_CN><![CDATA[<p>합성 테스트 자료</p>]]></CNTNTS_CL_CN></cntntsCl>'
            '<cntntsCl><CNTNTSCLNM>운동</CNTNTSCLNM><CNTNTSCLSN>101</CNTNTSCLSN>'
            '<CNTNTSCLCN>합성 자료</CNTNTSCLCN></cntntsCl></cntntsClList></svc>').encode()


class BulkTests(unittest.TestCase):
    def test_empty_body_is_not_success(self):
        raw = (b'<XML><HEAD><CODE>S001</CODE></HEAD><svc>'
               b'<CNTNTS_SN>6783</CNTNTS_SN><CNTNTSSJ>synthetic</CNTNTSSJ>'
               b'<cntntsClList/></svc></XML>')
        with self.assertRaisesRegex(b.CollectionError, '^EMPTY_CONTENT$'):
            b.parse_payload(raw, '6783')

    def test_empty_item_continues_and_preserves_other_results(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            result = type('Result', (), {'returncode': 0, 'stdout': b''})()
            raw = xml()
            parsed = b.parse_payload(raw, '6765')
            with patch.object(b, 'OUTPUT', output), patch.object(b, 'git_ok', return_value=result), \
                    patch.object(b, 'cached', return_value=False), patch.object(b.time, 'sleep'), \
                    patch.object(b, 'fetch', side_effect=[b.CollectionError('EMPTY_CONTENT'), (raw, parsed)]):
                status = b.download([{'content_id': '6783'}, {'content_id': '6765'}], 'fake', 1, 30, {})
            self.assertEqual(status, 1)
            self.assertFalse((output / '6783.xml').exists())
            self.assertTrue((output / '6765.xml').exists())
            summary = json.loads((output / 'last_summary.json').read_text(encoding='utf-8'))
            self.assertEqual(summary['pending_ids'], ['6783'])
            self.assertEqual(summary['unprocessed_count'], 0)

    def test_fragments_aliases_cdata_and_repeated_section_ids(self):
        parsed = b.parse_payload(xml(), '6765')
        self.assertEqual(len(parsed['sections']), 2)
        self.assertIn('<p>', parsed['sections'][0]['html'])
        self.assertFalse(parsed['runtime_enabled'])

    def test_single_root(self):
        self.assertEqual(b.parse_payload(b'<r>' + xml() + b'</r>', '6765')['content_id'], '6765')

    def test_missing_identity_is_never_success(self):
        raw = (b'<XML><HEAD><CODE>S001</CODE></HEAD><svc><cntntsClList>'
               b'<cntntsCl><CNTNTS_CL_CN>unidentified content</CNTNTS_CL_CN>'
               b'</cntntsCl></cntntsClList></svc></XML>')
        with self.assertRaisesRegex(b.CollectionError, '^RESPONSE_ID_MISSING$'):
            b.parse_payload(raw, '6765')

    def test_curl_keeps_token_out_of_args_and_keeps_tls_verification(self):
        token = 'SYNTHETIC_TOKEN_TEST'
        result = type('Result', (), {'returncode': 0, 'stdout': xml() + b'\nSMARTNF_HTTP_STATUS:201',
                                     'stderr': b''})()
        with patch.object(b.shutil, 'which', return_value='curl.exe'), \
                patch.object(b.subprocess, 'run', return_value=result) as run:
            raw, parsed = b.fetch('6765', token, 30, 'curl')
        args = run.call_args.args[0]
        self.assertFalse(any(token in arg for arg in args))
        self.assertIn(token.encode(), run.call_args.kwargs['input'])
        self.assertEqual(args[1], '--disable')
        self.assertNotIn('--insecure', args)
        self.assertNotIn('-k', args)
        self.assertNotIn('--location', args)
        self.assertEqual(parsed['content_id'], '6765')

    def test_curl_redirect_and_certificate_errors_are_sanitized(self):
        for returncode, output, expected in (
                (0, b'\nSMARTNF_HTTP_STATUS:302', 'CURL_HTTP_NOT_SUCCESS'),
                (60, b'', 'CURL_CERTIFICATE_FAILED')):
            result = type('Result', (), {'returncode': returncode, 'stdout': output,
                                         'stderr': b'fake-secret-must-not-be-printed'})()
            with patch.object(b.shutil, 'which', return_value='curl.exe'), \
                    patch.object(b.subprocess, 'run', return_value=result):
                with self.assertRaisesRegex(b.CollectionError, '^' + expected + '$'):
                    b.curl_fetch(b.ENDPOINT, 30)

    def test_reject_error_wrong_id_and_entity(self):
        for raw in (xml(code='30'), xml(cid='1'), b'<!DOCTYPE a [<!ENTITY b "x">]><a/>'):
            with self.assertRaises(ValueError):
                b.parse_payload(raw, '6765')

    def test_multi_class_and_ambiguity(self):
        rules = json.loads((BASE / 'data/reference/health_keywords.json').read_text(encoding='utf-8'))['groups']
        self.assertIn('혈압', b.classify('고혈압 환자의 식이요법', rules))
        self.assertIn('식품·식생활', b.classify('고혈압 환자의 식이요법', rules))
        self.assertNotIn('콩팥', b.classify('신장과 체중', rules))
        self.assertEqual(b.classify('아직 분류하지 않은 자료', rules), {'미분류': []})

    def test_catalog_no_duplicates_no_missing_unclassified(self):
        rows = b.load_catalog(BASE / 'data/reference/health_catalog.json')
        self.assertEqual(len(rows), 669)
        self.assertNotEqual(len(rows), 688)

    def test_failed_download_preserves_existing_success(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            old = output / '6765.xml'
            old.write_bytes(b'previous raw')
            result = type('Result', (), {'returncode': 0, 'stdout': b''})()
            with patch.object(b, 'OUTPUT', output), patch.object(b, 'git_ok', return_value=result), \
                    patch.object(b, 'cached', return_value=False), \
                    patch.object(b, 'fetch', side_effect=ValueError('synthetic failure')):
                self.assertEqual(b.download([{'content_id': '6765'}], 'fake-token', 1, 30, {}), 1)
            self.assertEqual(old.read_bytes(), b'previous raw')

    def test_cache_rejects_tampered_raw(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            raw = xml()
            parsed = b.parse_payload(raw, '6765')
            parsed['sha256'] = b.hashlib.sha256(raw).hexdigest()
            (output / '6765.xml').write_bytes(raw)
            (output / '6765.json').write_text(json.dumps(parsed), encoding='utf-8')
            with patch.object(b, 'OUTPUT', output):
                self.assertTrue(b.cached('6765'))
                (output / '6765.xml').write_bytes(raw + b'changed')
                self.assertFalse(b.cached('6765'))


if __name__ == '__main__':
    unittest.main()
