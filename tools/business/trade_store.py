"""Shared SQL storage. MySQL uses Flyway tables and a bounded transaction lock."""
import hashlib
import os
from pathlib import Path
import re
import sqlite3
from decimal import Decimal
from urllib.parse import parse_qs, unquote, urlsplit


LONG_TEXT = {'payload', 'result', 'source', 'initial', 'rows', 'details', 'snapshot', 'response_json', 'address', 'terms', 'note', 'proposal','cancel_terms','refund_alloc','reason','resolution','description'}
SEQUENCED = {'offer', 'offer_request'}


def definitions():
    import trade, trade_operations, trade_quotes, trade_payments, trade_workflows
    import trade_checkout, trade_partner_metrics
    return trade.SCHEMA + trade_operations.SCHEMA + trade_quotes.SCHEMA + trade_payments.SCHEMA + trade_workflows.SCHEMA + trade_checkout.SCHEMA + trade_partner_metrics.SCHEMA


def metadata():
    with sqlite3.connect(':memory:') as db:
        db.executescript(definitions())
        return {r[0]: db.execute('PRAGMA table_info("'+r[0]+'")').fetchall()
                for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()}


class Row(dict):
    def __getitem__(self, key):
        return list(self.values())[key] if isinstance(key, int) else super().__getitem__(key)


class Result:
    def __init__(self, cursor):
        self.rowcount, self.lastrowid = cursor.rowcount, cursor.lastrowid
        def plain(v):
            if isinstance(v,Decimal):return int(v) if v==v.to_integral_value() else float(v)
            if hasattr(v,'isoformat') and not isinstance(v,(str,bytes)):return str(v)
            return v
        self.data = [Row({k:plain(v) for k,v in r.items()}) for r in cursor.fetchall()] if cursor.description else []
        self.index = 0
        cursor.close()

    def fetchone(self):
        if self.index >= len(self.data): return None
        row = self.data[self.index]; self.index += 1; return row

    def fetchall(self):
        data = self.data[self.index:]; self.index = len(self.data); return data

    def __iter__(self): return iter(self.fetchall())


def translate(sql, columns):
    # SQL is application-owned. Never substitute request values into this text.
    sql = re.sub(r'INSERT\s+OR\s+IGNORE', 'INSERT IGNORE', sql, flags=re.I)
    sql = re.sub(r'INSERT\s+OR\s+REPLACE', 'REPLACE', sql, flags=re.I)
    sql = re.sub(r'ON\s+CONFLICT\([^)]*\)\s+DO\s+UPDATE\s+SET', 'ON DUPLICATE KEY UPDATE', sql, flags=re.I)
    sql = re.sub(r'excluded\.(\w+)', r'VALUES(\1)', sql)
    match = re.match(r'\s*(INSERT(?: IGNORE)? INTO|REPLACE INTO)\s+(\w+)\s+(VALUES|SELECT)\b', sql, re.I)
    if match and match[2] in columns:
        names = ','.join('`'+c[1]+'`' for c in columns[match[2]])
        sql = sql[:match.end(2)]+'('+names+')'+sql[match.end(2):]
    pieces = re.split(r"('(?:''|\\.|[^'])*'|\"(?:\\.|[^\"])*\")", sql)
    names = set(columns)
    for i in range(0, len(pieces), 2):
        part = pieces[i].replace('?', '%s')
        part = re.sub(r'\browid\b', '_seq', part)
        part = re.sub(r'\b(FROM|JOIN|INTO|UPDATE|TABLE)\s+(\w+)\b',
            lambda m: m[1]+' `b2b_'+m[2]+'`' if m[2] in names else m[0], part, flags=re.I)
        part = re.sub(r'\b(start|end)\b(?=\s*(?:=|,|\)|FROM\b))', r'`\1`', part, flags=re.I)
        pieces[i] = part
    return ''.join(pieces)


def mysql_settings():
    source = os.getenv('SMARTNF_BUSINESS_MYSQL_URL') or os.getenv('DB_URL', '')
    source = source.removeprefix('jdbc:')
    parsed = urlsplit(source)
    if parsed.scheme != 'mysql' or not parsed.hostname or not parsed.path.strip('/') or parsed.username:
        raise ValueError('MySQL 주소는 mysql://호스트:포트/DB 형식이며 사용자·비밀번호는 별도 환경변수로 설정하세요.')
    query = parse_qs(parsed.query)
    options = dict(host=parsed.hostname, port=parsed.port or 3306, database=unquote(parsed.path.strip('/')),
        user=os.getenv('SMARTNF_BUSINESS_MYSQL_USER') or os.getenv('DB_USERNAME', ''),
        password=os.getenv('SMARTNF_BUSINESS_MYSQL_PASSWORD') or os.getenv('DB_PASSWORD', ''),
        charset='utf8mb4', autocommit=False, connect_timeout=10, read_timeout=20, write_timeout=20,
        local_infile=False)
    if parsed.hostname not in ('localhost', '127.0.0.1', '::1'):
        ca = os.getenv('SMARTNF_BUSINESS_MYSQL_CA', '')
        if not ca: raise ValueError('외부 MySQL에는 SMARTNF_BUSINESS_MYSQL_CA 인증서 경로가 필요합니다.')
        options.update(ssl_ca=ca, ssl_verify_cert=True, ssl_verify_identity=True)
    return options


class MySQL:
    def __init__(self):
        import pymysql
        self.raw = pymysql.connect(cursorclass=pymysql.cursors.DictCursor, **mysql_settings())
        self.columns = metadata()
        self.lock = 'smartnf-b2b-'+hashlib.sha256(self.raw.db if isinstance(self.raw.db,bytes) else self.raw.db.encode()).hexdigest()[:24]
        try:
            with self.raw.cursor() as cursor:
                cursor.execute('SELECT GET_LOCK(%s,10) AS acquired', (self.lock,))
                if cursor.fetchone()['acquired'] != 1: raise ValueError('다른 거래 처리가 진행 중입니다. 잠시 후 다시 시도하세요.')
        except Exception:
            self.raw.close(); raise

    def execute(self, sql, args=()):
        if sql.strip().upper() == 'BEGIN IMMEDIATE':
            self.raw.begin(); return self.execute('SELECT 1')
        # Named arguments occur in the immutable legacy organization-delete query.
        if isinstance(args, dict):
            order = re.findall(r':(\w+)', sql)
            sql = re.sub(r':\w+', '?', sql); args = tuple(args[k] for k in order)
        cursor = self.raw.cursor()
        try:
            cursor.execute(translate(sql, self.columns), args)
            return Result(cursor)
        except Exception:
            cursor.close(); raise

    def executescript(self, sql):
        # Runtime never issues DDL. Flyway owns the production schema.
        with self.raw.cursor() as cursor:
            cursor.execute('SELECT version FROM b2b_business_schema WHERE version=1')
            if not cursor.fetchone(): raise ValueError('거래 Flyway 마이그레이션을 먼저 적용하세요.')

    def commit(self): self.raw.commit()
    def rollback(self): self.raw.rollback()
    def close(self):
        try:
            self.raw.rollback()
            with self.raw.cursor() as cursor: cursor.execute('SELECT RELEASE_LOCK(%s)', (self.lock,))
        finally: self.raw.close()


def connect(path, *, backend=None):
    backend = backend or os.getenv('SMARTNF_BUSINESS_STORAGE', 'sqlite')
    if backend == 'mysql':
        try: return MySQL()
        except ImportError: raise ValueError('tools/business/requirements.txt의 MySQL 의존성을 설치하세요.') from None
    if backend != 'sqlite': raise ValueError('거래 저장소는 sqlite 또는 mysql로 설정하세요.')
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    return db
