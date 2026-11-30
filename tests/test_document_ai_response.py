"""Gemini protocol regressions: synthetic responses only, never real API keys."""
from contextlib import contextmanager
import io
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_extract as extract
import documents as docs

SOURCE='Supplier: SAMPLE\nItem | Qty | UnitPrice | Tax | Total\nPepper | 2 | 3000 | 0 | 6000'
ROW={'supplier':'SAMPLE','item':'Pepper','sku':'','qty':'2','unitPrice':'3000','tax':'0','total':'6000','line':3,'quantityUnit':''}


def answer(parts=None,reason='STOP'):
    return {'candidates':[{'finishReason':reason,'content':{'parts':parts if parts is not None else [{'text':json.dumps([ROW])}]}}]}


@contextmanager
def network(payload=None,error=None,raw=None):
    """A bounded HTTP response double exercises the production request path."""
    data=raw if raw is not None else json.dumps(payload if payload is not None else answer()).encode()
    calls=[]
    class Response:
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def read(self,n):return data[:n]
    class Opener:
        def open(self,request,timeout):
            calls.append(request)
            if error:raise error
            return Response()
    with patch.dict(os.environ,GEMINI_API_KEY='synthetic-secret',GEMINI_DOCUMENT_MODEL='gemini-test'),patch.object(extract.urllib.request,'build_opener',return_value=Opener()):yield calls


class GeminiResponseTests(unittest.TestCase):
    def error_code(self,code,**kwargs):
        with network(**kwargs) as calls:
            with self.assertRaises(extract.ExtractionError) as caught:extract.gemini(SOURCE)
        self.assertEqual(caught.exception.code,code)
        self.assertNotIn('synthetic-secret',str(caught.exception));self.assertNotIn('private-error',str(caught.exception))
        self.assertEqual(len(calls),1)  # No automatic billable retry.

    def test_multiple_final_parts_skip_thought_and_signature(self):
        data=json.dumps([ROW]);parts=[{'text':'private reasoning','thought':True},{'thoughtSignature':'opaque'},{'text':data[:30]},{'text':data[30:]}]
        with network(answer(parts)):self.assertEqual(extract.gemini(SOURCE),[ROW])

    def test_unlabelled_specification_is_not_a_sku_and_amounts_are_preserved(self):
        source='공급업체: 테스트 농장\n품목 규격 수량 단가 공급가액 세금 합계\n양송이 118 lkg/ES 3포장 9000 27000 0 27000\n후추 1008 병 1008/포장 2포장 3000 6000 600 6600'
        rows=[{**ROW,'item':'양송이 118','sku':'lkg/ES','qty':'3','unitPrice':'9000','total':'27000','line':3,'quantityUnit':'pack'}, {**ROW,'item':'후추 1008 병','sku':'1008/포장','tax':'600','total':'6600','line':4,'quantityUnit':'pack'}]
        response=answer([{'text':json.dumps(rows)}]);result=extract.gemini_rows(response,source)
        self.assertEqual([r['sku'] for r in result],['',''])
        self.assertEqual([{k:v for k,v in r.items() if k!='sku'} for r in result],[{k:v for k,v in r.items() if k!='sku'} for r in rows])
        self.assertTrue(all(any('SKU' in warning for warning in r['warnings']) for r in extract.issues(result,source)))

    def test_sku_from_a_different_product_or_invented_value_stays_unknown(self):
        source='Supplier: SAMPLE\nItem SKU Qty UnitPrice Tax Total\nPepper S-PEPPER 2 3000 0 6000\nSalt S-SALT 1 1000 0 1000'
        for sku in ('S-INVENTED','S-SALT'):
            with self.subTest(sku=sku):self.assertEqual(extract.gemini_rows(answer([{'text':json.dumps([{**ROW,'sku':sku}])}]),source)[0]['sku'],'')

    def test_explicit_vendor_code_and_inline_smartnf_code_are_preserved(self):
        examples=[('Item\tSKU\tQty\tUnitPrice\tTax\tTotal\nPepper\tP-42\t2\t3000\t0\t6000',2,'P-42'),
                  ('Supplier: SAMPLE\nItem: Pepper | SKU: vendor-42 | Qty: 2 | UnitPrice: 3000 | Tax: 0 | Total: 6000',2,'vendor-42'),
                  ('Supplier: SAMPLE\nPepper S-PEPPER 2 3000 0 6000',2,'S-PEPPER')]
        for source,line,sku in examples:
            with self.subTest(sku=sku):self.assertEqual(extract.gemini_rows(answer([{'text':json.dumps([{**ROW,'line':line,'sku':sku}])}]),source)[0]['sku'],sku)

    def test_source_missing_sku_is_not_filled_even_with_a_valid_looking_smartnf_code(self):
        with network(answer([{'text':json.dumps([{**ROW,'sku':'S-PEPPER'}])}])):
            self.assertEqual(extract.gemini(SOURCE)[0]['sku'],'')

    def test_a_thought_that_looks_like_valid_rows_is_never_used(self):
        with network(answer([{'thought':True,'text':json.dumps([{**ROW,'total':'9999'}])},{'text':json.dumps([ROW])}])):
            self.assertEqual(extract.gemini(SOURCE),[ROW])
        self.error_code('AI_EMPTY',payload=answer([{'thought':True,'text':json.dumps([ROW])}]))

    def test_schema_rejects_missing_wrong_types_and_invalid_source_lines(self):
        for row in [{key:value for key,value in ROW.items() if key!='tax'}, {**ROW,'quantityUnit':[]}, {**ROW,'total':6000}, {**ROW,'line':True}, {**ROW,'line':4}]:
            with self.subTest(row=row):self.error_code('AI_SCHEMA',payload=answer([{'text':json.dumps([row])}]))

    def test_no_candidates_and_missing_content_are_not_success(self):
        for payload in [{},{'candidates':[]},{'candidates':[{}]},{'candidates':[{'content':None}]}]:
            with self.subTest(payload=payload):self.error_code('AI_EMPTY',payload=payload)

    def test_length_and_safety_stops_reject_even_valid_json(self):
        for reason,code in [('MAX_TOKENS','AI_INCOMPLETE'),('CONTINUATION','AI_INCOMPLETE'),('SAFETY','AI_BLOCKED'),('MALFORMED_RESPONSE','AI_BLOCKED')]:
            with self.subTest(reason=reason):self.error_code(code,payload=answer(reason=reason))
        self.error_code('AI_BLOCKED',payload={'promptFeedback':{'blockReason':'SAFETY'}})

    def test_malformed_outer_or_final_json_has_separate_error(self):
        self.error_code('AI_JSON',raw=b'private-error-not-json')
        self.error_code('AI_JSON',payload=answer([{'text':'private-error-not-json'}]))
        self.error_code('AI_JSON',payload=[])

    def test_response_size_is_bounded(self):
        self.error_code('AI_SIZE',raw=b'x'*2_000_001)

    def test_http_statuses_are_actionable_without_provider_body(self):
        for status,code in [(400,'AI_REQUEST'),(401,'AI_AUTH'),(403,'AI_AUTH'),(404,'AI_MODEL'),(429,'AI_QUOTA'),(503,'AI_UNAVAILABLE')]:
            with self.subTest(status=status):
                self.error_code(code,error=urllib.error.HTTPError('https://api',status,'private-error',{},io.BytesIO(b'private-error')))

    def test_bad_request_categories_hide_all_provider_text(self):
        samples=[
            ({'message':'private-error','details':[{'reason':'API_KEY_INVALID'}]},'AI_KEY_INVALID'),
            ({'message':'API key expired private-error'},'AI_KEY_INVALID'),
            ({'message':'API key not valid for responseSchema private-error'},'AI_KEY_INVALID'),
            ({'details':[{'reason':'API_KEY_IP_ADDRESS_BLOCKED'}]},'AI_AUTH'),
            ({'status':'PERMISSION_DENIED'},'AI_AUTH'),
            ({'status':'FAILED_PRECONDITION'},'AI_PRECONDITION'),
            ({'message':'responseSchema too many states private-error'},'AI_SCHEMA_REQUEST'),
            ({'message':'Unknown response_json_schema private-error'},'AI_SCHEMA_REQUEST'),
            ({'message':'temperature unsupported private-error'},'AI_PARAMETER'),
            ({'message':'bad unrelated input private-error'},'AI_REQUEST')]
        for body,code in samples:
            with self.subTest(code=code):
                self.error_code(code,error=urllib.error.HTTPError('https://api',400,'private-error',{},io.BytesIO(json.dumps({'error':body}).encode())))

    def test_bad_request_malformed_oversized_and_unreadable_body_stays_safe(self):
        for data in [b'private-error',b'x'*16001,json.dumps({'error':{'message':[],'details':None}}).encode(),b'[]']:
            self.error_code('AI_REQUEST',error=urllib.error.HTTPError('https://api',400,'private-error',{},io.BytesIO(data)))
        class BrokenBody(io.BytesIO):
            def read(self,n):raise TimeoutError('private-error')
        self.error_code('AI_REQUEST',error=urllib.error.HTTPError('https://api',400,'private-error',{},BrokenBody()))

    def test_provider_schema_is_simple_but_local_limits_stay_enforced(self):
        with network() as requests:self.assertEqual(extract.gemini(SOURCE),[ROW])
        config=json.loads(requests[0].data)['generationConfig']
        self.assertNotIn('temperature',config);self.assertNotIn('maxItems',json.dumps(config))
        self.assertEqual(config['responseMimeType'],'application/json');self.assertIn('responseSchema',config)
        self.error_code('AI_SCHEMA',payload=answer([{'text':json.dumps([ROW]*201)}]))

    def test_timeouts_tls_and_network_failures_are_separate(self):
        for error,code in [(TimeoutError('private-error'),'AI_TIMEOUT'),(urllib.error.URLError(TimeoutError('private-error')),'AI_TIMEOUT'),
            (ssl.SSLCertVerificationError('private-error'),'AI_TLS'),(urllib.error.URLError(ssl.SSLCertVerificationError('private-error')),'AI_TLS'),
            (urllib.error.URLError('private-error'),'AI_NETWORK'),(ConnectionResetError('private-error'),'AI_NETWORK')]:
            with self.subTest(code=code):self.error_code(code,error=error)

    def test_probe_and_document_extraction_use_same_final_parts_parser(self):
        with tempfile.TemporaryDirectory() as folder,network(answer([{'thought':True,'text':'reasoning'},{'text':json.dumps([ROW])}])):
            result=docs.handle(Path(folder),1,'probe',{})
        self.assertTrue(result['ready']);self.assertEqual(result['rows'],1)

    def test_probe_does_not_report_empty_or_wrong_rows_as_success(self):
        for rows in [[],[{**ROW,'total':'9999'}],[{**ROW,'total':'invalid'}],[{**ROW,'total':'sNaN'}],[{**ROW,'line':2}],[ROW,ROW]]:
            with self.subTest(rows=rows),tempfile.TemporaryDirectory() as folder,network(answer([{'text':json.dumps(rows)}])):
                result=docs.handle(Path(folder),1,'probe',{})
                self.assertFalse(result['ready']);self.assertEqual(result['code'],'AI_PROBE_MISMATCH')

    def test_probe_returns_safe_network_diagnosis(self):
        with tempfile.TemporaryDirectory() as folder,network(error=TimeoutError('private-error')):
            result=docs.handle(Path(folder),1,'probe',{})
        self.assertFalse(result['ready']);self.assertEqual(result['code'],'AI_TIMEOUT');self.assertNotIn('private-error',json.dumps(result))

    def test_probe_accepts_equivalent_decimal_representations(self):
        row={**ROW,'qty':'2.0','unitPrice':'3000.00','tax':'0.0','total':'6000.00'}
        with tempfile.TemporaryDirectory() as folder,network(answer([{'text':json.dumps([row])}])):
            self.assertTrue(docs.handle(Path(folder),1,'probe',{})['ready'])


class ActualLauncherGeminiTests(unittest.TestCase):
    def run_loader(self,key,expected):
        # Exercise the actual allowlist loop only; never boot services or read a real env file.
        source=(Path(__file__).resolve().parents[1]/'run_local.sh').read_text()
        start=source.index('while IFS= read -r task_line')
        end=source.index('done < .env.local',start)+len('done < .env.local')
        script='set +x\nset -euo pipefail\nfail() { exit 17; }\n'+source[start:end]+'\n[[ "$GEMINI_API_KEY" == "$EXPECTED" && "$GEMINI_DOCUMENT_MODEL" == "gemini-test" ]]\n'
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder);(path/'.env.local').write_bytes(('GEMINI_API_KEY='+key+'\r\nGEMINI_DOCUMENT_MODEL="gemini-test"\r\n').encode())
            result=subprocess.run(['bash','-c',script],cwd=path,capture_output=True,env={**os.environ,'EXPECTED':expected},timeout=10)
            self.assertEqual(result.returncode,0,result.stderr.decode());self.assertEqual(result.stdout,b'');self.assertEqual(result.stderr,b'')
            self.assertFalse((path/'SHOULD_NOT_EXIST').exists())

    def test_plain_single_and_double_quoted_key_values(self):
        for value in ['sample-key',"'sample-key'",'"sample-key"']:
            with self.subTest(value=value):self.run_loader(value,'sample-key')

    def test_shell_metacharacters_remain_literal(self):
        value='$(touch SHOULD_NOT_EXIST)`touch SHOULD_NOT_EXIST`'
        self.run_loader('"'+value+'"',value)


if __name__=='__main__':unittest.main()
