"""Read-only pre-push scan; prints file names and categories, never matching secret values."""
import argparse
from pathlib import Path
import re
import subprocess
import sys

PATTERNS=[('GOOGLE_API_KEY',re.compile(rb'AIza[0-9A-Za-z_-]{35}')),('LIVE_PAYMENT_SECRET',re.compile(rb'live_(?:gsk|sk)_[0-9A-Za-z]{20,}')),('PRIVATE_KEY',re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'))]
TEXT={'.java','.py','.js','.json','.md','.xml','.properties','.yaml','.yml','.sh','.html','.css','.txt'}
def blocked(path):
    parts=Path(path).parts
    return any(p in ('.venv','node_modules') for p in parts) or bool(parts and parts[0] in ('logs','data','build')) or Path(path).name=='.env.local' or Path(path).suffix.casefold() in ('.sqlite','.db','.snfbak') or (Path(path).suffix.casefold()=='.sql' and not path.startswith(('src/main/resources/db/migration/','src/test/','tests/')))
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--working-tree',action='store_true');args=parser.parse_args()
    root=Path(__file__).resolve().parents[2]
    command=['git','ls-files','--cached','--others','--exclude-standard','-z'] if args.working_tree else ['git','diff','--cached','--name-only','--diff-filter=ACMR','-z']
    result=subprocess.run(command,cwd=root,capture_output=True,check=True);files=[x.decode('utf-8') for x in result.stdout.split(b'\0') if x];failures=[]
    for name in files:
        if blocked(name):failures.append((name,'PRIVATE_RUNTIME_FILE'));continue
        if Path(name).suffix not in TEXT:continue
        if args.working_tree:
            path=root/name
            if not path.is_file():continue
            raw=path.read_bytes()
        else:
            item=subprocess.run(['git','show',':'+name],cwd=root,capture_output=True,check=True);raw=item.stdout
        for category,pattern in PATTERNS:
            if pattern.search(raw):failures.append((name,category))
    for name,category in failures:print(category+': '+name)
    if failures:print('게시 대상의 비밀 설정·운영 데이터를 확인하세요.');return 1
    print('게시 전 검사: '+str(len(files))+'개 파일 · 지정된 비밀값·운영 파일 패턴 미검출. 과거 이력이나 모든 비밀 유형을 보장하는 검사는 아닙니다.')
    if not files:print('스테이징한 파일이 없습니다. git add 후 다시 실행하세요.')
    return 0
if __name__=='__main__':
    try:raise SystemExit(main())
    except (OSError,subprocess.SubprocessError,UnicodeError):print('Git 게시 전 검사를 완료하지 못했습니다. 저장소와 스테이징 대상을 확인하세요.');raise SystemExit(2)
