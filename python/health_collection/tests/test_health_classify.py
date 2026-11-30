import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import health_classify as c

GROUPS = {'혈압': ['고혈압', '나트륨'], '혈당': ['당뇨'], '운동': ['운동', '걷기']}


def document():
    return {'content_id': '1', 'title': '가상 건강 자료', 'sections': [
        {'section_id': '101', 'title': '개요', 'html': '<p>고혈압과 나트륨</p>'},
        {'section_id': '102', 'title': '관리', 'html': '<p>운동 제한과 걷기 주의</p>'},
        {'section_id': '317', 'title': '참고문헌', 'html': '<p>당뇨 연구</p>'}]}


class ClassificationTests(unittest.TestCase):
    def test_widget_fragments_drop_but_medical_prefix_survives(self):
        for value in ('var LanguageMenu; var LanguageMenu_keys=["en"];',
                      'Enable collaborative features and customize widget: Bing Webmaster Portal Back var intervalId = 1;',
                      'COPY THE URL BELOW', 'x English <{TABLE:LanguageMenu}>'):
            text, reasons = c.clean_text_with_audit(value)
            self.assertEqual(text, '')
            self.assertIn('translation_widget_only', reasons)
        text, reasons = c.clean_text_with_audit('합성 운동 안내 TRANSLATE with')
        self.assertEqual(text, '합성 운동 안내')
        self.assertEqual(reasons, ['translation_widget_label_removed'])
        self.assertEqual(c.plain_text('Medical exercise information'), 'Medical exercise information')

    def test_removed_widget_keeps_original_section_index_for_evidence(self):
        doc = {'content_id': '1', 'title': '합성', 'sections': [
            {'section_id': '101', 'title': '개요', 'html': 'var LanguageMenu;'},
            {'section_id': '101', 'title': '개요', 'html': '고혈압'}]}
        result = c.classify_document(doc, GROUPS, None)
        self.assertEqual(result['evidence'][0]['section_index'], 1)
        self.assertEqual(result['text_cleanup'][0]['section_index'], 0)

    def test_title_assignment_requires_matching_title_and_source_hash(self):
        doc = {'content_id': '1', 'title': '가상 눈 자료', 'sha256': 'abc', 'sections': []}
        assignments = {'1': {'expected_title': '가상 눈 자료', 'source_sha256': 'abc',
                             'topic_groups': ['눈 건강'], 'content_roles': ['건강 지식']}}
        result = c.classify_document(doc, {}, {'1'}, assignments)
        self.assertEqual(result['topic_groups'], ['눈 건강'])
        self.assertEqual(result['editorial_review_status'], 'matched_title_and_source_hash')
        self.assertFalse(result['runtime_enabled'])
        doc['sha256'] = 'changed'
        result = c.classify_document(doc, {}, {'1'}, assignments)
        self.assertEqual(result['topic_groups'], ['미분류'])
        self.assertEqual(result['editorial_review_status'], 'not_applied_source_changed')

    def test_unobserved_approval_is_held_without_discarding_topic(self):
        result = c.classify_document(document(), GROUPS, set())
        self.assertEqual(result['publication_gate'], 'approval_confirmation_pending')
        self.assertIn('혈압', result['topic_groups'])

    def test_html_does_not_execute_or_use_script_style_url_attributes(self):
        text = c.plain_text('<script>당뇨</script><style>당뇨</style>'
                            '<img alt="당뇨" src="https://example.test/당뇨">'
                            '<p>걷기 &amp; 운동</p> https://example.test/당뇨')
        self.assertNotIn('당뇨', text)
        self.assertIn('걷기', text)

    def test_body_adds_topics_with_provenance_and_excludes_references(self):
        result = c.classify_document(document(), GROUPS, {'1'})
        self.assertIn('혈압', result['body_groups'])
        self.assertNotIn('혈당', result['topic_groups'])
        self.assertEqual(result['reference_sections_excluded'], 1)
        self.assertEqual(result['evidence'][0]['section_index'], 0)
        self.assertFalse(result['runtime_enabled'])
        self.assertEqual(result['review_status'], 'needs_review')
        self.assertIn('주의사항 검토', result['content_roles'])

    def test_unknown_and_unobserved_approval_are_retained(self):
        doc = {'content_id': '2', 'title': '다른 주제', 'sections': []}
        result = c.classify_document(doc, GROUPS, {'1'})
        self.assertEqual(result['topic_groups'], ['미분류'])
        self.assertEqual(result['approval_observation'], 'not_observed_in_partial_approved_list')

    def test_hash_check_and_xml_authority(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / '1.json'
            raw = ('<r><CODE>S001</CODE><CNTNTSSN>1</CNTNTSSN><CNTNTSSJ>가상</CNTNTSSJ>'
                   '<cntntsCl><CNTNTSCLCN>고혈압</CNTNTSCLCN></cntntsCl></r>').encode()
            path.with_suffix('.xml').write_bytes(raw)
            path.write_text(json.dumps({'content_id': '1', 'sha256': hashlib.sha256(raw).hexdigest(),
                                        'sections': [{'html': 'tampered'}]}), encoding='utf-8')
            self.assertEqual(c.load_verified(path)['sections'][0]['html'], '고혈압')
            path.with_suffix('.xml').write_bytes(raw + b'changed')
            with self.assertRaises(ValueError):
                c.load_verified(path)

    def test_offline_run_keeps_source_and_does_not_read_token(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, dest, reference = root / 'api', root / 'classified', root / 'reference'
            source.mkdir()
            reference.mkdir()
            (reference / 'health_keywords.json').write_text(json.dumps({'groups': GROUPS}), encoding='utf-8')
            raw = ('<r><CODE>S001</CODE><CNTNTSSN>1</CNTNTSSN><CNTNTSSJ>가상</CNTNTSSJ>'
                   '<cntntsCl><CNTNTSCLCN>고혈압</CNTNTSCLCN></cntntsCl></r>').encode()
            xml_path = source / '1.xml'
            json_path = source / '1.json'
            xml_path.write_bytes(raw)
            saved = json.dumps({'content_id': '1', 'sha256': hashlib.sha256(raw).hexdigest()}).encode()
            json_path.write_bytes(saved)
            result = type('Result', (), {'returncode': 0, 'stdout': b''})()
            with patch.object(c, 'SOURCE', source), patch.object(c, 'DESTINATION', dest), \
                    patch.object(c, 'REFERENCE', reference), patch.object(c.b, 'git_ok', return_value=result), \
                    patch.object(c.b, 'read_token') as read_token, patch.object(c.b, 'fetch') as fetch:
                self.assertEqual(c.run(1), 0)
                read_token.assert_not_called()
                fetch.assert_not_called()
            self.assertEqual(xml_path.read_bytes(), raw)
            self.assertEqual(json_path.read_bytes(), saved)
            latest = json.loads((dest / 'latest.json').read_text())['run_directory']
            summary = json.loads((dest / latest / 'summary.json').read_text(encoding='utf-8'))
            self.assertEqual(summary['classified_count'], 1)
            self.assertFalse(summary['network_used'])


if __name__ == '__main__':
    unittest.main()
