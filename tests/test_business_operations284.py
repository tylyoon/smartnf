"""Workspace recovery, safe boot settings, model reuse and integration diagnostics."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import documents
import document_extract
import storage_admin
import check_business_env
import trade_store
import trade_payments

class OperationsTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
    def test_document_backup_roundtrip_and_existing_target_protection(self):
        key=documents.handle(self.root/'source',1,'upload',{'name':'한글.txt','content':base64.b64encode('검증 문서'.encode()).decode()})['id']
        payload=storage_admin.export_documents(self.root/'source');storage_admin.restore_documents(payload,self.root/'restored')
        source=documents.handle(self.root/'source',1,'get',{'id':key});restored=documents.handle(self.root/'restored',1,'get',{'id':key})
        self.assertEqual(restored['source'],source['source']);self.assertEqual(restored['rows'],source['rows'])
        with self.assertRaises(ValueError):storage_admin.restore_documents(payload,self.root/'restored')
    def test_document_restore_rejects_paths_and_corrupted_databases(self):
        for name,raw in [('../outside.sqlite',b'bad'),('1/documents.sqlite',b'not sqlite')]:
            with self.subTest(name=name),self.assertRaises(ValueError):storage_admin.restore_documents({name:base64.b64encode(raw).decode()},self.root/'blocked')
        self.assertFalse((self.root/'blocked').exists())
    def test_authenticated_encrypted_backup_includes_document_snapshots(self):
        database=self.root/'trade.sqlite'
        with patch.dict(os.environ,SMARTNF_BUSINESS_STORAGE='sqlite',SMARTNF_BACKUP_KEY='01'*32):
            with trade_payments.transaction(database) as db:data=storage_admin.export_data(db)
            documents.handle(self.root/'inbox',1,'upload',{'name':'example.txt','content':base64.b64encode(b'private invoice').decode()})
            data['documents']=storage_admin.export_documents(self.root/'inbox');file=self.root/'workspace.snfbak';storage_admin.write_backup(data,file)
            self.assertNotIn(b'private invoice',file.read_bytes());self.assertEqual(storage_admin.read_backup(file),data)
            raw=bytearray(file.read_bytes());raw[-1]^=1;file.write_bytes(raw)
            with self.assertRaises(Exception):storage_admin.read_backup(file)
    def test_restore_cli_targets_override_dotenv_and_preserve_existing_storage(self):
        source=self.root/'source.sqlite';docroot=self.root/'source-docs';destination=self.root/'restored-docs';backup=self.root/'roundtrip.snfbak'
        with patch.dict(os.environ,SMARTNF_BUSINESS_STORAGE='sqlite',SMARTNF_BACKUP_KEY='01'*32):
            with trade_payments.transaction(source) as db:data=storage_admin.export_data(db)
            key=documents.handle(docroot,1,'upload',{'name':'example.txt','content':base64.b64encode(b'CLI recovery sample').decode()})['id']
            data['documents']=storage_admin.export_documents(docroot);storage_admin.write_backup(data,backup)
        (self.root/'.env.local').write_text('SMARTNF_BUSINESS_STORAGE=mysql\nSMARTNF_TRADE_DB=do-not-touch.sqlite\nSMARTNF_DOCUMENT_DIR=do-not-touch-docs\nSMARTNF_BACKUP_KEY='+'01'*32+'\n')
        script=Path(storage_admin.__file__).resolve();result=subprocess.run([sys.executable,str(script),'restore','--storage','sqlite','--database',str(self.root/'restored.sqlite'),'--documents-root',str(destination),'--file',str(backup),'--include-documents'],cwd=self.root,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr);self.assertFalse((self.root/'do-not-touch.sqlite').exists());self.assertFalse((self.root/'do-not-touch-docs').exists())
        self.assertIn('CLI recovery sample',documents.handle(destination,1,'get',{'id':key})['source'])
    def test_document_model_reuses_recipe_default_and_honors_explicit_override(self):
        with patch.dict(os.environ,{'GEMINI_API_KEY':'fake-key'},clear=True):self.assertEqual(document_extract.capabilities()['ai']['model'],'gemini-3.5-flash-lite')
        with patch.dict(os.environ,{'GEMINI_API_KEY':'fake-key','GEMINI_RECIPE_MODEL':'gemini-recipe'},clear=True):self.assertEqual(document_extract.capabilities()['ai']['model'],'gemini-recipe')
        with patch.dict(os.environ,{'GEMINI_API_KEY':'fake-key','GEMINI_RECIPE_MODEL':'gemini-recipe','GEMINI_DOCUMENT_MODEL':'gemini-document'},clear=True):self.assertEqual(document_extract.capabilities()['ai']['model'],'gemini-document')
    def test_readiness_does_not_print_credentials_or_attempt_database_connections(self):
        stream=io.StringIO()
        with patch.dict(os.environ,GEMINI_API_KEY='secret-value',SMARTNF_BUSINESS_ERP_ENABLED='false',SMARTNF_BUSINESS_MAIL_ENABLED='false'),patch.object(check_business_env,'settings'),patch.object(sys,'argv',['check_business_env.py']),contextlib.redirect_stdout(stream):check_business_env.main()
        self.assertNotIn('secret-value',stream.getvalue());self.assertFalse(json.loads(stream.getvalue())['networkChecks'])
    def test_mysql_diagnostic_uses_select_only_and_disables_local_infile(self):
        class Cursor:
            def __enter__(self):return self
            def __exit__(self,*a):pass
            def execute(self,sql):queries.append(sql)
            def fetchone(self):return(1,)
            def fetchall(self):return[]
        class DB:
            def cursor(self):return Cursor()
            def close(self):pass
        queries=[];options={}
        def connect(**kwargs):options.update(kwargs);return DB()
        with patch.dict(os.environ,SMARTNF_BUSINESS_MYSQL_URL='mysql://127.0.0.1:3306/example',SMARTNF_BUSINESS_MYSQL_USER='fake',SMARTNF_BUSINESS_MYSQL_PASSWORD='fake'),patch('pymysql.connect',side_effect=connect):
            self.assertTrue(check_business_env.mysql_readonly()['connected'])
        self.assertTrue(all(query.startswith('SELECT') for query in queries));self.assertFalse(options['local_infile']);self.assertTrue(options['autocommit'])
    def test_new_launcher_settings_are_literal_and_the_local_model_flag_works_before_python_selection(self):
        launcher=(Path(__file__).resolve().parents[1]/'run_local.sh').read_text();start=launcher.index('while IFS= read -r task_line');end=launcher.index('done < .env.local',start)+len('done < .env.local')
        script='set -euo pipefail\nfail(){ exit 11; }\n'+launcher[start:end]+'\n[[ "$SMARTNF_LOCAL_LLM_ENABLED" == false && "$SMARTNF_BUSINESS_MAIL_PASSWORD" == "$EXPECTED" ]]'
        value='$(touch DO_NOT_CREATE)`touch DO_NOT_CREATE`';(self.root/'.env.local').write_text('SMARTNF_LOCAL_LLM_ENABLED=false\nSMARTNF_BUSINESS_MAIL_PASSWORD="'+value+'"\nSMARTNF_BUSINESS_ERP_ENABLED=false\n')
        result=subprocess.run(['bash','-c',script],cwd=self.root,env={**os.environ,'EXPECTED':value},capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr);self.assertFalse((self.root/'DO_NOT_CREATE').exists());self.assertEqual(result.stdout,'')

if __name__=='__main__':unittest.main()
