"""외부 통신 없이 오류/변경/참조 관계를 확인하는 테스트."""
import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import URLError

spec = importlib.util.spec_from_file_location('bp_collect', Path(__file__).resolve().parents[1] / 'bp_collect.py')
bp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bp)


class CollectionTests(unittest.TestCase):
    def test_dates_and_no_script_metadata(self):
        body = '<html><title>고혈압</title><script>업데이트:1900-01-01</script><p>등록일자 :2025-08-01 업데이트 :2026-10-21</p></html>'.encode()
        data = bp.extract_metadata(body, '고혈압')
        self.assertEqual(data['updated_at'], '2026-10-21')
        self.assertEqual(data['published_at'], '2025-08-01')
        self.assertNotIn('body', data)

    def test_login_error_is_not_success(self):
        with self.assertRaises(ValueError):
            bp.extract_metadata(b'<title>Login</title><p>Sign in</p>', '고혈압')

    def test_unapproved_data_cannot_be_enabled(self):
        registry, notes, mapping = bp.validate_reference()
        changed = copy.deepcopy(registry)
        changed['sources'][0]['runtime_enabled'] = True
        with self.assertRaises(ValueError):
            bp.validate_reference(changed, notes, mapping)
        changed = copy.deepcopy(mapping)
        changed['actions'][0]['source_ids'] = ['missing-source']
        with self.assertRaises(ValueError):
            bp.validate_reference(registry, notes, changed)

    def test_url_restriction(self):
        for value in ['http://health.kdca.go.kr/a', 'https://example.org/a', 'https://health.kdca.go.kr@127.0.0.1/a']:
            self.assertFalse(bp.safe_url(value))

    @patch.object(bp.time, 'sleep')
    @patch.object(bp, 'robots_allowed', return_value='allowed_by_robots')
    def test_failure_stays_failed_and_keeps_previous(self, _robots, _sleep):
        source = bp.validate_reference()[0]['sources'][0]
        previous = {'results': [{'source_id': source['source_id'], 'status': 'metadata_checked', 'metadata_sha256': 'old'}]}
        original = copy.deepcopy(previous)
        with patch.object(bp, 'fetch', side_effect=URLError('test failure')):
            result = bp.check_online([source], previous=previous)
        self.assertEqual(result['results'][0]['status'], 'check_failed')
        self.assertFalse(result['results'][0]['runtime_enabled'])
        self.assertEqual(previous, original)

    @patch.object(bp.time, 'sleep')
    @patch.object(bp, 'robots_allowed', return_value='allowed_by_robots')
    def test_metadata_change_detection(self, _robots, _sleep):
        source = bp.validate_reference()[0]['sources'][0]
        body = '<title>고혈압</title><p>업데이트:2026-10-21</p>'.encode()
        old = bp.extract_metadata(body, '고혈압')
        previous = {'results': [{'source_id': source['source_id'], 'status': 'metadata_checked', **old}]}
        with patch.object(bp, 'fetch', return_value=(body, 'utf-8', 200)):
            same = bp.check_online([source], previous=previous)
        self.assertFalse(same['results'][0]['metadata_changed'])
        new = body.replace(b'2026-10-21', b'2026-10-22')
        with patch.object(bp, 'fetch', return_value=(new, 'utf-8', 200)):
            changed = bp.check_online([source], previous=previous)
        self.assertTrue(changed['results'][0]['metadata_changed'])
        self.assertFalse(changed['results'][0]['runtime_enabled'])


if __name__ == '__main__':
    unittest.main()
