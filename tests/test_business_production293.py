"""Production launcher guards and arguments, without booting a server or touching real data."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT=Path(__file__).resolve().parents[1]/'tools/business/start_production.sh'


class Production293Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name)
        self.env={'PATH':os.environ['PATH'],'SMARTNF_RUNTIME_ROOT':str(self.root/'runtime')}

    def launch(self,**values):return subprocess.run(['bash',str(SCRIPT)],capture_output=True,text=True,env={**self.env,**values},timeout=10)

    def test_missing_database_authentication_stops_before_creating_storage(self):
        result=self.launch();self.assertEqual(result.returncode,2);self.assertFalse((self.root/'runtime').exists())

    def test_invalid_backup_key_is_not_printed_or_accepted(self):
        result=self.launch(DB_PASSWORD='unused-private-password',SMARTNF_BACKUP_KEY='invalid-private-key');self.assertEqual(result.returncode,2)
        self.assertNotIn('unused-private-password',result.stdout+result.stderr);self.assertNotIn('invalid-private-key',result.stdout+result.stderr)

    def test_relative_runtime_root_is_rejected(self):
        result=self.launch(DB_PASSWORD='unused-private-password',SMARTNF_RUNTIME_ROOT='relative');self.assertEqual(result.returncode,2)

    def test_valid_configuration_invokes_dependency_check_then_the_secure_profile(self):
        binpath=self.root/'bin';binpath.mkdir();jar=self.root/'application.jar';jar.touch()
        python=binpath/'python';python.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$TRACE_PYTHON"\n');python.chmod(0o700)
        java=binpath/'java';java.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$TRACE_JAVA"\nprintf "%s\\n" "$SMARTNF_TRADE_DB" "$SMARTNF_DOCUMENT_DIR" > "$TRACE_STORAGE"\n');java.chmod(0o700)
        trace=self.root/'java.args';pyt=self.root/'python.args';storage=self.root/'storage.paths'
        result=self.launch(DB_PASSWORD='unused-private-password',SMARTNF_BACKUP_KEY='12'*32,SMARTNF_APP_JAR=str(jar),SMARTNF_PYTHON=str(python),PATH=str(binpath)+os.pathsep+os.environ['PATH'],TRACE_JAVA=str(trace),TRACE_PYTHON=str(pyt),TRACE_STORAGE=str(storage))
        self.assertEqual(result.returncode,0,result.stderr);self.assertIn('--spring.profiles.active=business-prod',trace.read_text());self.assertIn('--dependencies',pyt.read_text())
        self.assertEqual(storage.read_text().splitlines(),[str(self.root/'runtime/business/trade.sqlite'),str(self.root/'runtime/business-documents')]);self.assertNotIn('unused-private-password',result.stdout+result.stderr)
