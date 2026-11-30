"""Encrypted business backup/restore and one-time SQLite→MySQL import."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import re
import shutil
import sqlite3
import sys
import tempfile
from trade_common import require
import trade_store
import trade_payments

HEADER = b'SNF-BACKUP-1\n'


def read_settings(path=Path('.env.local')):
    if not path.is_file(): return
    allowed = {'DB_URL','DB_USERNAME','DB_PASSWORD','SMARTNF_BUSINESS_MYSQL_URL','SMARTNF_BUSINESS_MYSQL_USER','SMARTNF_BUSINESS_MYSQL_PASSWORD','SMARTNF_BUSINESS_MYSQL_CA','SMARTNF_BUSINESS_STORAGE','SMARTNF_BUSINESS_JOBS_ENABLED','SMARTNF_BACKUP_KEY','SMARTNF_TRADE_DB','SMARTNF_DOCUMENT_DIR'}
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        if not line or line.lstrip().startswith('#') or '=' not in line: continue
        key, value = line.split('=',1)
        if key not in allowed: continue
        if len(value)>=2 and value[0]==value[-1] and value[0] in "\"'": value=value[1:-1]
        os.environ[key]=value


def backup_key():
    value=os.getenv('SMARTNF_BACKUP_KEY','')
    require(len(value)==64 and all(c in '0123456789abcdefABCDEF' for c in value), 'SMARTNF_BACKUP_KEY에 64자리 16진수 백업 키를 설정하세요.')
    return bytes.fromhex(value)


def ensure_backup_key(path=Path('.env.local')):
    read_settings(path)
    if os.getenv('SMARTNF_BACKUP_KEY'):
        backup_key(); return
    require(path.is_file(), '.env.local 파일을 먼저 준비하세요.')
    value=secrets.token_hex(32)
    with path.open('a',encoding='utf-8',newline='\n') as output:
        output.write('\nSMARTNF_BACKUP_KEY='+value+'\n')
    os.environ['SMARTNF_BACKUP_KEY']=value


def encode_value(value):
    if isinstance(value,bytes): return {'binary':base64.b64encode(value).decode()}
    if hasattr(value,'isoformat'): return value.isoformat(sep=' ')
    return value


def export_data(db):
    tables={}
    for table, columns in trade_store.metadata().items():
        fields=[c[1] for c in columns]
        records=db.execute('SELECT '+','.join('`'+f+'`' for f in fields)+' FROM '+table+(' ORDER BY rowid' if table in trade_store.SEQUENCED else '')).fetchall()
        tables[table]=[{key:encode_value(row[key]) for key in fields} for row in records]
    return {'schema':37,'tables':tables}


def canonical(data): return json.dumps(data,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()


def write_backup(data,path):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    plain=canonical(data);require(len(plain)<199_000_000,'백업 용량이 제한을 넘었습니다. 기간별 보관·분리 백업을 검토하세요.')
    nonce=secrets.token_bytes(12); ciphertext=AESGCM(backup_key()).encrypt(nonce,plain,HEADER)
    with path.open('xb') as output: output.write(HEADER+nonce+ciphertext)
    try: os.chmod(path,0o600)
    except OSError: pass


def read_backup(path):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    require(path.stat().st_size<=200_000_000,'백업 크기를 확인하세요.')
    raw=path.read_bytes();require(raw.startswith(HEADER),'SmartNF 암호화 백업을 선택하세요.')
    plain=AESGCM(backup_key()).decrypt(raw[len(HEADER):len(HEADER)+12],raw[len(HEADER)+12:],HEADER)
    return normalize_backup(json.loads(plain))


def normalize_backup(data):
    import sqlite3
    import trade_checkout
    import trade_partner_metrics

    def tables_in(schema):
        with sqlite3.connect(':memory:') as check:
            check.executescript(schema)
            return {row[0] for row in check.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    require(isinstance(data,dict) and isinstance(data.get('tables'),dict),'백업 형식을 확인하세요.')
    expected=set(trade_store.metadata())
    version=data.get('schema')
    require(version in (34,35,37),'백업 스키마가 현재 코드와 다릅니다.')
    missing=tables_in(trade_partner_metrics.SCHEMA) if version<37 else set()
    if version==34:
        missing.update(tables_in(trade_checkout.SCHEMA))
    require(set(data['tables'])==expected-missing,'백업 스키마의 표 구성이 다릅니다.')
    return {**data,'schema':37,'tables':{**data['tables'],**{table:[] for table in missing}}}


def import_data(db,data):
    data=normalize_backup(data)
    columns=trade_store.metadata()
    require(set(data['tables'])==set(columns),'백업 테이블 구성이 다릅니다.')
    for table in columns:
        if table=='business_schema': continue
        require(db.execute('SELECT count(*) FROM '+table).fetchone()[0]==0,'대상 저장소가 비어 있지 않아 덮어쓰지 않습니다.')
    for table, info in columns.items():
        if table=='business_schema': continue
        names=[c[1] for c in info]
        for row in data['tables'][table]:
            require(set(row)==set(names),'백업 열 구성이 다릅니다.')
            values=[base64.b64decode(row[k]['binary'],validate=True) if isinstance(row[k],dict) and set(row[k])=={'binary'} else row[k] for k in names]
            db.execute('INSERT INTO '+table+'('+','.join('`'+k+'`' for k in names)+') VALUES('+','.join('?' for _ in names)+')',values)
        require(db.execute('SELECT count(*) FROM '+table).fetchone()[0]==len(data['tables'][table]),'이전 건수 대조 실패')
    actual=export_data(db)
    for table in columns:
        require(sorted(canonical(row) for row in actual['tables'][table])==sorted(canonical(row) for row in data['tables'][table]),'이전 값 대조 실패')

def export_documents(root):
    root=Path(root);result={};size=0
    if not root.exists():return result
    require(not root.is_symlink(),'문서 보관 경로의 링크를 확인하세요.')
    files=list(root.glob('*/documents.sqlite'))+[root/'shared-documents.sqlite']
    require(len(files)<=1001,'문서 보관함 수가 제한을 넘었습니다. 분리 백업을 검토하세요.')
    with tempfile.TemporaryDirectory() as folder:
        for index,path in enumerate(files):
            if not path.is_file():continue
            name=path.relative_to(root).as_posix()
            require(re.fullmatch(r'(?:[1-9][0-9]*/documents\.sqlite|shared-documents\.sqlite)',name) and not path.is_symlink() and not path.parent.is_symlink(),'문서 백업 경로를 확인하세요.')
            require(path.stat().st_size<=100_000_000,'문서 DB를 분리 백업하세요.')
            source=sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True);copy=Path(folder)/(str(index)+'.sqlite');target=sqlite3.connect(copy)
            try:source.backup(target);require(target.execute('PRAGMA integrity_check').fetchone()[0]=='ok','문서 DB 무결성 점검 실패')
            finally:target.close();source.close()
            size+=copy.stat().st_size;require(size<=100_000_000,'문서 백업 전체 용량을 분리하세요.')
            result[name]=base64.b64encode(copy.read_bytes()).decode()
    return result

def restore_documents(data,root):
    root=Path(root);require(not root.exists(),'문서 복구 대상은 존재하지 않는 새 폴더여야 합니다.')
    require(isinstance(data,dict) and len(data)<=1001,'문서 백업 구성을 확인하세요.')
    root.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root.parent,prefix='smartnf-restore-') as temporary:
        staging=Path(temporary);size=0
        for name,content in data.items():
            require(re.fullmatch(r'(?:[1-9][0-9]*/documents\.sqlite|shared-documents\.sqlite)',name) is not None,'백업 문서 경로를 확인하세요.')
            raw=base64.b64decode(content,validate=True);size+=len(raw);require(size<=100_000_000 and raw.startswith(b'SQLite format 3\x00'),'문서 백업 형식·용량을 확인하세요.')
            file=staging/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(raw)
            db=sqlite3.connect(file.resolve().as_uri()+'?mode=ro',uri=True)
            try:require(db.execute('PRAGMA integrity_check').fetchone()[0]=='ok','복구 문서 무결성 점검 실패')
            finally:db.close()
            try:os.chmod(file,0o600);os.chmod(file.parent,0o700)
            except OSError:pass
        # mkdir is an exclusive claim; never replace an existing directory or database.
        root.mkdir(mode=0o700)
        try:
            for file in staging.iterdir():shutil.move(str(file),str(root/file.name))
        except BaseException:shutil.rmtree(root);raise


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['backup','restore','restore-drill','migrate-mysql','prepare-backup-key'])
    parser.add_argument('--file',type=Path)
    parser.add_argument('--database',type=Path)
    parser.add_argument('--storage',choices=['sqlite','mysql'])
    parser.add_argument('--include-documents',action='store_true')
    parser.add_argument('--documents-root',type=Path)
    args=parser.parse_args()
    read_settings()
    if args.storage:os.environ['SMARTNF_BUSINESS_STORAGE']=args.storage
    if args.action=='prepare-backup-key':
        ensure_backup_key();print('백업 키 설정을 확인했습니다. 키 값은 출력하지 않습니다.');return
    source=args.database or Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite'))
    documents_root=args.documents_root or Path(os.getenv('SMARTNF_DOCUMENT_DIR','data/business-documents'))
    if args.include_documents:require(not Path('logs/local-services/run.lock').is_file() or _not_running(),'문서 포함 백업·복구 전에는 SmartNF를 종료하세요.')
    if args.action=='restore-drill':
        require(args.file is not None,'--file로 암호화 백업을 지정하세요.')
        print(json.dumps(restore_drill(args.file),ensure_ascii=False));return
    if args.action=='restore':
        require(args.file is not None,'--file로 암호화 백업을 지정하세요.')
        data=read_backup(args.file)
        require(not Path('logs/local-services/run.lock').is_file() or _not_running(),'복구 전 SmartNF를 종료하세요.')
        restored=False
        try:
            with trade_payments.transaction(source) as db:
                import_data(db,data)
                if args.include_documents:
                    require('documents' in data,'이 백업에는 문서 보관함이 포함되지 않았습니다.')
                    restore_documents(data['documents'],documents_root);restored=True
        except BaseException:
            if restored:shutil.rmtree(documents_root)
            raise
        print('빈 대상 저장소 복구와 건수 대조 완료');return
    if args.action=='migrate-mysql':
        require(source.is_file(),'이전할 SQLite 거래 DB가 없습니다.')
        require(not Path('logs/local-services/run.lock').is_file() or _not_running(),'SmartNF를 종료한 뒤 이전하세요.')
        ensure_backup_key()
        with tempfile.TemporaryDirectory() as folder:
            copy=Path(folder)/'snapshot.sqlite'
            original=sqlite3.connect(source.resolve().as_uri()+'?mode=ro',uri=True)
            target=sqlite3.connect(copy);original.backup(target);target.close();original.close()
            previous=os.environ.pop('SMARTNF_BUSINESS_STORAGE',None)
            try:
                with trade_payments.transaction(copy) as db:data=export_data(db)
            finally:
                if previous is not None:os.environ['SMARTNF_BUSINESS_STORAGE']=previous
            backup=args.file or Path('data/business/before-mysql-'+secrets.token_hex(6)+'.snfbak')
            backup.parent.mkdir(parents=True,exist_ok=True);write_backup(data,backup)
            os.environ['SMARTNF_BUSINESS_STORAGE']='mysql'
            with trade_payments.transaction(source) as db:import_data(db,data)
        print('MySQL 이전과 건수 대조 완료. .env.local의 SMARTNF_BUSINESS_STORAGE=mysql을 설정하고 재시작하세요.');return
    require(args.file is not None,'--file로 새 백업 파일 경로를 지정하세요.')
    ensure_backup_key()
    with trade_payments.transaction(source) as db:data=export_data(db)
    if args.include_documents:data['documents']=export_documents(documents_root)
    args.file.parent.mkdir(parents=True,exist_ok=True);write_backup(data,args.file)
    print('암호화 백업 완료. 복구에는 같은 SMARTNF_BACKUP_KEY가 필요합니다.')


def restore_drill(file):
    from unittest.mock import patch
    data=read_backup(file)
    with tempfile.TemporaryDirectory(prefix='smartnf-backup-drill-') as folder,patch.dict(os.environ,SMARTNF_BUSINESS_STORAGE='sqlite'):
        root=Path(folder)
        with trade_payments.transaction(root/'restored.sqlite') as db:
            import_data(db,data)
            checked=sum(db.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in trade_store.metadata())
        docs=data.get('documents')
        if docs is not None:restore_documents(docs,root/'documents')
    return {'restoredInTemporaryStore':True,'productionWritten':False,'tables':len(data['tables']),'rows':checked,'documents':len(docs) if docs is not None else 0,'valuesMatched':True}


def _not_running():
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'scripts'))
    from local_services import ProjectLock
    try:
        with ProjectLock(Path('logs/local-services/run.lock')): return True
    except Exception:return False


if __name__=='__main__':
    try:main()
    except Exception:
        print('저장소 작업을 완료하지 못했습니다. 실행 중인 서버·빈 대상 DB·백업 키·이전 파일을 확인하세요. 비밀 설정은 보내지 마세요.',file=sys.stderr)
        raise SystemExit(1)
