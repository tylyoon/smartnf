import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import kdca_diagnose as d


def sample(body):
    return ('<XML><HEAD><CODE>S001</CODE></HEAD><svc><CNTNTS_SN>6783</CNTNTS_SN>'
            '<CNTNTSSJ>synthetic-secret-title</CNTNTSSJ><cntntsClList>' + body +
            '</cntntsClList></svc></XML>').encode()


class DiagnosticTests(unittest.TestCase):
    def test_no_sections_distinguished_from_empty_field(self):
        self.assertEqual(d.inspect(sample(''), '6783')['status'], 'NO_SECTION_NODES')
        self.assertEqual(d.inspect(sample('<cntntsCl><CNTNTSCLCN/></cntntsCl>'), '6783')['status'],
                         'EMPTY_BODY_FIELDS')

    def test_nested_text_distinguished(self):
        result = d.inspect(sample('<cntntsCl><CNTNTSCLCN><p>secret-body</p></CNTNTSCLCN></cntntsCl>'), '6783')
        self.assertEqual(result['status'], 'NESTED_BODY_STRUCTURE')
        self.assertNotIn('secret', str(result))

    def test_valid_cdata_no_body_leak(self):
        result = d.inspect(sample('<cntntsCl><CNTNTSCLCN><![CDATA[<p>secret-body</p>]]></CNTNTSCLCN></cntntsCl>'), '6783')
        self.assertEqual(result['status'], 'NOW_VALID')
        self.assertNotIn('secret', str(result))

    def test_wrong_id_and_entities_rejected(self):
        self.assertEqual(d.inspect(sample(''), '6765')['status'], 'IDENTITY_NOT_CONFIRMED')
        with self.assertRaises(ValueError):
            d.inspect(b'<!DOCTYPE a [<!ENTITY b "secret">]><a/>', '6783')


if __name__ == '__main__':
    unittest.main()
