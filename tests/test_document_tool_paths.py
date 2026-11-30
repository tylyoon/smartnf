import contextlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools/business'))
import document_extract as ex
import check_document_tools as diagnostic

class WindowsToolPaths(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);self.root=Path(temp.name)
        self.env={'LOCALAPPDATA':str(self.root/'Local'),'ProgramFiles':str(self.root/'Program Files'),'ProgramFiles(x86)':str(self.root/'Program Files x86')}
    def file(self,path):path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'test');return path
    def poppler(self,root,name='oschwartz10612.Poppler_Microsoft.Winget.Source_test'):
        directory=root/name/'poppler-25.07.0/Library/bin'
        for name in ('pdfinfo','pdftotext','pdftoppm'):self.file(directory/(name+'.exe'))
        return directory
    def test_user_winget_install_found_without_path_and_with_nested_release(self):
        directory=self.poppler(Path(self.env['LOCALAPPDATA'])/'Microsoft/WinGet/Packages')
        for name in ('pdfinfo','pdftotext','pdftoppm'):self.assertEqual(ex.windows_tool(name,self.env,[]),str(directory/(name+'.exe')))
    def test_machine_winget_install(self):
        directory=self.poppler(Path(self.env['ProgramFiles'])/'WinGet/Packages')
        self.assertEqual(ex.windows_tool('pdfinfo',self.env,[]),str(directory/'pdfinfo.exe'))
    def test_incomplete_suite_is_not_combined_with_git_binary(self):
        package=Path(self.env['LOCALAPPDATA'])/'Microsoft/WinGet/Packages/oschwartz10612.Poppler_test/Library/bin'
        self.file(package/'pdfinfo.exe')
        self.assertIsNone(ex.windows_tool('pdfinfo',self.env,[]))
    def test_unrelated_similarly_named_package_is_not_selected(self):
        self.poppler(Path(self.env['LOCALAPPDATA'])/'Microsoft/WinGet/Packages','oschwartz10612.PopplerEvil')
        self.assertIsNone(ex.windows_tool('pdfinfo',self.env,[]))
    def test_user_tesseract_location_and_registry_location(self):
        path=self.file(Path(self.env['LOCALAPPDATA'])/'Programs/Tesseract-OCR/tesseract.exe')
        self.assertEqual(ex.windows_tool('tesseract',self.env,[]),str(path));path.unlink()
        custom=self.file(self.root/'Custom OCR/tesseract.exe')
        self.assertEqual(ex.windows_tool('tesseract',self.env,[custom]),str(custom))
    def test_complete_newest_package_selected(self):
        root=Path(self.env['LOCALAPPDATA'])/'Microsoft/WinGet/Packages';old=self.poppler(root,'oschwartz10612.Poppler_old');new=self.poppler(root,'oschwartz10612.Poppler_new')
        os.utime(old.parents[2],(100,100));os.utime(new.parents[2],(200,200))
        self.assertEqual(ex.windows_tool('pdftoppm',self.env,[]),str(new/'pdftoppm.exe'))
    def test_missing_tesseract_is_reported_as_missing_not_success(self):
        self.assertIsNone(ex.windows_tool('tesseract',self.env,[]))
    def test_explicit_bad_tesseract_setting_is_not_silently_replaced(self):
        with patch.dict(os.environ,SMARTNF_TESSERACT_CMD=str(self.root/'absent.exe')),patch.object(ex.shutil,'which',return_value='/valid/tool'):
            self.assertIsNone(ex.executable('tesseract'))
    def test_native_linux_lookup_unchanged(self):
        with patch.dict(os.environ,{'SMARTNF_TESSERACT_CMD':'','SMARTNF_POPPLER_DIR':''}),patch.object(ex.shutil,'which',return_value='/usr/bin/pdfinfo'):
            self.assertEqual(ex.executable('pdfinfo'),'/usr/bin/pdfinfo')
    def test_native_load_failure_has_safe_error_message(self):
        with patch.object(ex,'executable',return_value='/private/local/tool'),patch.object(ex.subprocess,'run',side_effect=OSError('secret-native-detail')):
            with self.assertRaises(ex.ExtractionError) as found:ex.run('pdfinfo',['-v'])
        self.assertEqual(found.exception.code,'TOOL_START_FAILED');self.assertNotIn('secret-native-detail',str(found.exception));self.assertNotIn('/private',str(found.exception))
    def test_diagnostic_settings_do_not_export_keys_or_execute_shell_values(self):
        path=self.root/'settings';path.write_text('GEMINI_API_KEY=DO_NOT_EXPOSE\nSMARTNF_POPPLER_DIR="$(not-a-command)"\nSMARTNF_OCR_LANG=kor+eng\n')
        with patch.dict(os.environ,{},clear=True):
            diagnostic.load_settings(path);self.assertNotIn('GEMINI_API_KEY',os.environ);self.assertEqual(os.environ['SMARTNF_POPPLER_DIR'],'$(not-a-command)')
    def test_diagnostic_report_is_readonly_and_does_not_show_ai_key(self):
        with patch.dict(os.environ,GEMINI_API_KEY='DO_NOT_EXPOSE'),patch.object(ex,'executable',return_value=None),patch.object(ex,'capabilities',return_value={'ocr':{'available':[],'language':'kor+eng','missing':['kor','eng'],'ready':False,'message':'미설치'}}):
            buffer=io.StringIO()
            with contextlib.redirect_stdout(buffer):diagnostic.report()
        self.assertIn('실행 파일 미탐색',buffer.getvalue());self.assertNotIn('DO_NOT_EXPOSE',buffer.getvalue())

if __name__=='__main__':unittest.main()
