"""Generate the reviewed Flyway migration from the canonical worker schema."""
from pathlib import Path
import sqlite3
from trade_store import definitions, LONG_TEXT, SEQUENCED


def migration():
    db = sqlite3.connect(':memory:'); db.executescript(definitions())
    output = ['-- SmartNF B2B storage. Existing member/health tables are untouched.']
    for table, original in db.execute("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall():
        info = db.execute('PRAGMA table_info("'+table+'")').fetchall()
        primary = [r[1] for r in sorted(info, key=lambda r: r[5]) if r[5]]
        columns = []
        for _, name, kind, required, default, pk in info:
            sqltype = 'BIGINT' if kind == 'INTEGER' else 'DOUBLE' if kind == 'REAL' else 'LONGBLOB' if kind == 'BLOB' else 'LONGTEXT' if name in LONG_TEXT else 'VARCHAR(255)'
            if default == 'CURRENT_TIMESTAMP': sqltype = 'TIMESTAMP'
            line = '`'+name+'` '+sqltype
            if required or pk: line += ' NOT NULL'
            if 'AUTOINCREMENT' in original and pk: line += ' AUTO_INCREMENT'
            elif default is not None and sqltype not in ('LONGTEXT','LONGBLOB'): line += ' DEFAULT '+default
            columns.append(line)
        if primary: columns.append('PRIMARY KEY ('+','.join('`'+c+'`' for c in primary)+')')
        if table in SEQUENCED: columns.append('`_seq` BIGINT NOT NULL AUTO_INCREMENT UNIQUE')
        # SQLite automatic UNIQUE indexes, except their primary keys.
        for _, index, unique, origin, partial in db.execute('PRAGMA index_list("'+table+'")').fetchall():
            if unique and origin == 'u' and not partial:
                keys = [r[2] for r in db.execute('PRAGMA index_info("'+index+'")')]
                columns.append('UNIQUE ('+','.join('`'+c+'`' for c in keys)+')')
        if table == 'sku':
            columns.extend(["`barcode_unique` VARCHAR(255) GENERATED ALWAYS AS (NULLIF(`barcode`,'')) STORED", 'UNIQUE (`seller`,`barcode_unique`)'])
        if table == 'pg_payment':
            columns.extend(["`active_ord` VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN `state` IN ('PREPARED','CONFIRMING','PAID','REFUNDING','REVIEW') THEN `ord` ELSE NULL END) STORED", 'UNIQUE (`active_ord`)'])
        output.append('CREATE TABLE `b2b_'+table+'` (\n  '+',\n  '.join(columns)+'\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;')
    relations = [('staff','org','org','id'),('staff','member','members','id'),('place','org','org','id'),('sku','seller','org','id'),('lot','sku','sku','id'),('orders','buyer','org','id'),('orders','seller','org','id'),('orders','sku','sku','id'),('stock','org','org','id'),('stock','place','place','id'),('stock','lot','lot','id'),('shipment','ord','orders','id'),('shipment','lot','lot','id'),('ledger','ord','orders','id'),('pg_payment','ord','orders','id')]
    for source, column, target, key in relations:
        target_name = target if target == 'members' else 'b2b_'+target
        output.append(f'ALTER TABLE `b2b_{source}` ADD CONSTRAINT `fk_b2b_{source}_{column}` FOREIGN KEY (`{column}`) REFERENCES `{target_name}` (`{key}`);')
    output.append('INSERT INTO b2b_business_schema(version) VALUES(1);')
    db.close(); return '\n\n'.join(output)+'\n'


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[2]
    path = root/'src/main/resources/db/migration/V34__business_workspace.sql'
    if path.exists() and path.read_text() != migration():
        raise SystemExit('기존 Flyway 파일을 덮어쓰지 않습니다. 새 버전 마이그레이션이 필요합니다.')
    path.write_text(migration(), encoding='utf-8'); print('B2B Flyway migration generated')
