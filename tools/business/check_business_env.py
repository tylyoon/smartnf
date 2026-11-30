"""Read-only readiness report. Network/DB checks run only with an explicit flag."""
import argparse
import importlib.metadata
import json
import os
from pathlib import Path
import sys
import business_connections
import document_extract
import storage_admin
import trade_store

DEPENDENCIES={'openpyxl':'3.1.5','PyMySQL':'1.1.2','cryptography':'50.0.0','python-barcode':'0.16.1','Pillow':'13.0.0','reportlab':'4.4.9'}
SETTINGS={'GEMINI_API_KEY','GEMINI_RECIPE_MODEL','GEMINI_DOCUMENT_MODEL','SMARTNF_OCR_LANG','SMARTNF_TESSERACT_CMD','SMARTNF_TESSDATA_DIR','SMARTNF_POPPLER_DIR',
    'SMARTNF_BUSINESS_MAIL_ENABLED','SMARTNF_BUSINESS_MAIL_PROVIDER','SMARTNF_BUSINESS_MAIL_USER','SMARTNF_BUSINESS_MAIL_PASSWORD','SMARTNF_BUSINESS_MAIL_OAUTH_TOKEN','SMARTNF_BUSINESS_MAIL_MEMBER','SMARTNF_BUSINESS_MAIL_START_UID',
    'SMARTNF_BUSINESS_ERP_ENABLED','SMARTNF_BUSINESS_ERP_URL','SMARTNF_BUSINESS_ERP_HOSTS','SMARTNF_BUSINESS_ERP_TOKEN','SMARTNF_BUSINESS_ERP_ORG'}
def settings(path):
    storage_admin.read_settings(path)
    if not path.is_file():return
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        if '=' not in line or line.startswith('#'):continue
        key,value=line.split('=',1)
        if key not in SETTINGS:continue
        if len(value)>=2 and value[0]==value[-1] and value[0] in '\"\'':value=value[1:-1]
        os.environ[key]=value
def dependencies():
    output={}
    for key,version in DEPENDENCIES.items():
        try:actual=importlib.metadata.version(key)
        except importlib.metadata.PackageNotFoundError:actual='미설치'
        output[key]={'ready':actual==version,'installed':actual,'required':version}
    return output
def mysql_readonly():
    import pymysql
    options=trade_store.mysql_settings();options.update(autocommit=True,connect_timeout=5,read_timeout=5)
    db=pymysql.connect(**options)
    try:
        with db.cursor() as cur:
            cur.execute('SELECT 1');assert cur.fetchone()[0]==1
            cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name LIKE 'b2b\\_%'")
            actual={r[0] for r in cur.fetchall()};expected={'b2b_'+name for name in trade_store.metadata()}
        return {'connected':True,'expectedTables':len(expected),'missingTables':sorted(expected-actual),'writes':False}
    finally:db.close()
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--mysql',action='store_true');parser.add_argument('--dependencies',action='store_true');parser.add_argument('--boot',action='store_true');args=parser.parse_args()
    settings(Path(__file__).resolve().parents[2]/'.env.local');packages=dependencies()
    if args.dependencies:
        if not all(r['ready'] for r in packages.values()):print('SmartNF 비즈니스 패키지 준비가 필요합니다.');return 2
        return 0
    health=document_extract.capabilities();result={'dependencies':packages,'ocr':{'ready':health['ocr']['ready'],'language':health['ocr']['language'],'missing':health['ocr']['missing']},'pdf':health['pdf'],'ai':health['ai'],'connections':business_connections.readiness(),'backupKeyConfigured':len(os.getenv('SMARTNF_BACKUP_KEY',''))==64,'networkChecks':False}
    if args.mysql:
        result['networkChecks']=True
        try:result['mysql']=mysql_readonly()
        except Exception:result['mysql']={'connected':False,'message':'DB 주소·권한·TLS·마이그레이션 상태를 확인하세요. 설정값은 출력하지 않습니다.'}
    if args.boot:
        print('비즈니스 점검 · OCR '+('준비' if health['ocr']['ready'] else '확인 필요')+' · PDF '+('준비' if all(health['pdf'].values()) else '확인 필요')+' · 문서 모델 '+(health['ai']['model'] or '확인 필요')+' · 외부 연결은 개별 설정 후 사용합니다.')
    else:print(json.dumps(result,ensure_ascii=False,indent=2))
    return 0
if __name__=='__main__':
    try:raise SystemExit(main())
    except (ValueError,OSError):print('환경 점검을 완료하지 못했습니다. 설정 파일 권한과 도구 경로를 확인하세요. 비밀값은 출력하지 않습니다.');raise SystemExit(1)
