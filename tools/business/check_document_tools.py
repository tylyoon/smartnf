"""Read-only document-tool diagnosis; never prints or sends API credentials."""
import os
from pathlib import Path
import subprocess
import sys
import document_extract as extraction

TOOL_KEYS={'SMARTNF_TESSERACT_CMD','SMARTNF_TESSDATA_DIR','SMARTNF_POPPLER_DIR','SMARTNF_OCR_LANG'}


def load_settings(path):
    if not path.is_file():return
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        if '=' not in line or line.lstrip().startswith('#'):continue
        key,value=line.split('=',1)
        if key not in TOOL_KEYS:continue
        if len(value)>=2 and value[0]==value[-1] and value[0] in '\"\'':value=value[1:-1]
        os.environ[key]=value


def report():
    print('SmartNF 문서 도구 점검 · 설정 변경/다운로드 없음')
    print('API 키는 읽어 설정하거나 출력하지 않습니다.')
    selected={}
    for name in ('tesseract','pdfinfo','pdftotext','pdftoppm'):
        path=extraction.executable(name);selected[name]=path
        print(name+': '+(path or '실행 파일 미탐색'))
        if not path and os.name=='nt':
            candidate=extraction.windows_tool(name)
            if candidate:print('  자동 탐색 후보: '+candidate+' · 명시 경로 설정을 확인하세요.')
        if path and name!='tesseract':
            try:
                extraction.run(name,['-v'],timeout=5);print('  실행 확인: 정상')
            except extraction.ExtractionError as exc:print('  실행 확인: '+exc.code+' · '+str(exc))
    ocr=extraction.capabilities()['ocr']
    print('OCR 언어팩: '+(', '.join(ocr['available']) or '확인되지 않음'))
    print('선택 언어: '+ocr['language'])
    print('누락 언어: '+(', '.join(ocr['missing']) or '없음'))
    if not selected['tesseract']:
        print('Tesseract 기본/사용자 설치/WinGet/등록 위치에서 실행 파일을 찾지 못했습니다. 설치 완료 여부를 확인하세요.')
    elif not ocr['ready']:print('OCR 준비 확인 필요: '+ocr['message'])
    if not all(selected.get(name) for name in ('pdfinfo','pdftotext','pdftoppm')):
        print('완전한 Poppler 설치 폴더를 찾지 못했습니다. 사용자 지정 위치라면 SMARTNF_POPPLER_DIR로 지정하세요.')
    print('프로그램 자동 설치나 API 통신은 실행하지 않았습니다.')


if __name__=='__main__':
    try:
        if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf-8')
        load_settings(Path(__file__).resolve().parents[2]/'.env.local');report()
    except (ValueError,OSError):
        print('문서 도구 점검을 완료하지 못했습니다. 파일 권한과 도구 경로를 확인하세요. 비밀 설정을 보낼 필요는 없습니다.')
        raise SystemExit(1)
