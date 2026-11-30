"""Catch server-invalid closing tags in the document view in the default fast suite."""
from pathlib import Path
import re
import unittest

ROOT=Path(__file__).resolve().parents[1]
def check_closing_tags(source):
    for match in re.finditer(r'</[^>]*>',source):
        if not re.fullmatch(r'</[A-Za-z][A-Za-z0-9:_-]*\s*>',match[0]):raise ValueError('Malformed closing tag at offset '+str(match.start()))

class DocumentTemplateTests(unittest.TestCase):
    def test_document_view_contains_only_valid_closing_tags(self):
        source=(ROOT/'src/main/resources/templates/preview/business/documents.html').read_text(encoding='utf-8')
        check_closing_tags(source)
        self.assertIn('<option value="KRW">KRW · 원으로 확인</option>',source)
    def test_attribute_on_closing_tag_is_rejected(self):
        with self.assertRaises(ValueError):check_closing_tags('<select><option>Unknown</option value="KRW">Won</option></select>')
