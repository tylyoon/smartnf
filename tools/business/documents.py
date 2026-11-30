"""Member-owned document inbox, durable extraction and versioned mock readback."""
import base64
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation, localcontext
import hashlib
from io import BytesIO
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import uuid
import unicodedata
import document_extract as extraction
import document_review as review
import document_vision as vision

FIELDS=extraction.FIELDS
SCHEMA='''
CREATE TABLE IF NOT EXISTS doc(id TEXT PRIMARY KEY,digest TEXT UNIQUE,name TEXT,source TEXT,initial TEXT,rows TEXT,state TEXT,version INTEGER,note TEXT,started REAL,approved REAL);
CREATE TABLE IF NOT EXISTS originals(digest TEXT PRIMARY KEY,content BLOB);
CREATE TABLE IF NOT EXISTS uploads(digest TEXT,duplicate INTEGER);
CREATE TABLE IF NOT EXISTS audit(id TEXT,version INTEGER,rows TEXT,at REAL);
CREATE TABLE IF NOT EXISTS destination(record TEXT PRIMARY KEY,payload TEXT);
CREATE TABLE IF NOT EXISTS receipt(record TEXT PRIMARY KEY,at REAL);
CREATE TABLE IF NOT EXISTS doc_job(id TEXT PRIMARY KEY,version INTEGER,state TEXT,lease REAL,token TEXT,ai INTEGER,attempt INTEGER,stage TEXT,error_code TEXT,updated REAL);
CREATE TABLE IF NOT EXISTS doc_extract(id TEXT,version INTEGER,payload TEXT,PRIMARY KEY(id,version));
CREATE TABLE IF NOT EXISTS doc_revision(id TEXT,version INTEGER,rows TEXT,action TEXT,at REAL,digest TEXT,PRIMARY KEY(id,version));
CREATE TABLE IF NOT EXISTS input_run(doc TEXT,version INTEGER,state TEXT,error TEXT,updated REAL,PRIMARY KEY(doc,version));
CREATE TABLE IF NOT EXISTS input_line(record TEXT PRIMARY KEY,doc TEXT,version INTEGER,line_no INTEGER,payload TEXT,state TEXT,attempts INTEGER,error TEXT,updated REAL);
CREATE TABLE IF NOT EXISTS document_probe(id INTEGER PRIMARY KEY,at REAL);
CREATE TABLE IF NOT EXISTS document_org_scope(doc TEXT,version INTEGER,org TEXT,PRIMARY KEY(doc,version));
CREATE TABLE IF NOT EXISTS doc_draft(id TEXT PRIMARY KEY,base_version INTEGER,revision INTEGER,payload TEXT,org TEXT,updated REAL);
CREATE TABLE IF NOT EXISTS doc_draft_money(id TEXT PRIMARY KEY,revision INTEGER,payload TEXT);
CREATE TABLE IF NOT EXISTS doc_money(id TEXT,version INTEGER,payload TEXT,digest TEXT,PRIMARY KEY(id,version));
CREATE TABLE IF NOT EXISTS doc_draft_history(id TEXT,base_version INTEGER,revision INTEGER,payload TEXT,org TEXT,reason TEXT,at REAL);
'''


def require(condition,message):
    if not condition:raise ValueError(message)

def encoded(value):return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def digest(value):return hashlib.sha256(value.encode()).hexdigest()


class RichText(str):
    def __new__(cls,data):
        obj=str.__new__(cls,data['source']);obj.metadata=data;return obj


def extract(path):return RichText(extraction.extract_document(path))
def structured_rows(source):return extraction.structured_rows(source)
def suggest(source):
    try:return extraction.gemini(source),'AI 제안 · 원문 근거와 단위를 확인하세요.'
    except extraction.ExtractionError as exc:return structured_rows(source),f'{exc.code} · {exc}'


@contextmanager
def immediate(db):
    db.execute('BEGIN IMMEDIATE')
    try:yield;db.commit()
    except BaseException:db.rollback();raise


def connect(root,member):
    require(int(member)>0,'로그인한 회원을 확인하세요.')
    folder=Path(root)/str(int(member));folder.mkdir(parents=True,exist_ok=True)
    require(not folder.is_symlink() and not (folder/'documents.sqlite').is_symlink(),'문서 저장 경로를 확인하세요.')
    db=sqlite3.connect(folder/'documents.sqlite',timeout=15);db.row_factory=sqlite3.Row;db.executescript(SCHEMA)
    try:os.chmod(folder,0o700);os.chmod(folder/'documents.sqlite',0o600)
    except OSError:pass
    return db


def revision(db,row,action):
    db.execute('INSERT OR IGNORE INTO doc_revision VALUES(?,?,?,?,?,?)',(row['id'],row['version'],row['rows'],action,time.time(),digest(row['rows'])))


def backfill(db,row):
    if row['state']=='EXTRACTING':return
    # Retain existing immutable audits when upgrading an inbox from 278.
    db.execute('INSERT OR IGNORE INTO doc_revision VALUES(?,?,?,?,?,?)',(row['id'],1,row['initial'],'INITIAL',row['started'],digest(row['initial'])))
    for old in db.execute('SELECT * FROM audit WHERE id=?',(row['id'],)).fetchall():
        db.execute('INSERT OR IGNORE INTO doc_revision VALUES(?,?,?,?,?,?)',(row['id'],old['version'],old['rows'],'LEGACY',old['at'],digest(old['rows'])))
    revision(db,row,'LEGACY')


def clean_rows(rows):
    require(isinstance(rows,list) and len(rows)<=200,'품목은 200개까지 입력하세요.')
    result=[];keys=set()
    for row in rows:
        require(isinstance(row,dict),'품목 입력 형식을 확인하세요.')
        key=str(row.get('rowKey') or uuid.uuid4().hex)
        require(len(key)<=64 and key not in keys,'품목 식별자가 중복됐습니다. 문서를 다시 열어 주세요.');keys.add(key)
        item={'rowKey':key}
        for field in (*FIELDS,'quantityUnit'):
            value=row.get(field,'');require(isinstance(value,(str,int,float)) and len(str(value))<=1000,'품목 값이 너무 길거나 형식이 다릅니다.')
            item[field]=extraction.numeric(value) if field in ('qty','unitPrice','tax','total') else str(value).strip()
        mapped=row.get('mappedSupplier','');require(isinstance(mapped,str) and len(mapped)<=200,'연결 공급업체명을 확인하세요.')
        if mapped.strip():item['mappedSupplier']=mapped.strip()
        result.append(item)
    return result


def validate(rows,source):
    require(isinstance(rows,list) and 1<=len(rows)<=200,'품목은 1~200개까지 입력하세요.')
    for index,row in enumerate(rows,1):
        missing=[title for key,title in (('supplier','원문 공급업체명'),('item','품목명'),('sku','상품 SKU')) if not str(row.get(key,'')).strip()]
        label=str(row.get('item','')).strip()[:80]
        require(not missing,'품목 '+str(index)+((' ('+label+')') if label else '')+' · '+', '.join(missing)+' 입력이 필요합니다. 해당 품목의 상세 입력칸 또는 상품 후보를 확인하세요.')
        require(1<=int(row['line'])<=len(source.splitlines()),'원문 행 번호를 확인하세요.')
        q,p,t,total=[Decimal(str(row[k])) for k in ('qty','unitPrice','tax','total')]
        require(all(v.is_finite() and 0<=v<=10**12 for v in (q,p,t,total)) and q>0,'수량·금액 범위를 확인하세요.')
        require(q.as_tuple().exponent>=-6 and p.as_tuple().exponent>=-6 and t.as_tuple().exponent>=-2 and total.as_tuple().exponent>=-2,'수량·단가 소수는 6자리, 세금·합계 소수는 2자리까지 입력하세요.')
        with localcontext() as context:
            context.prec=64
            require(q*p+t==total,'수량 × 단가 + 별도 세금과 합계를 확인하세요.')


def approved_rows(db,row):
    frozen=db.execute('SELECT * FROM doc_revision WHERE id=? AND version=?',(row['id'],row['version'])).fetchone()
    require(frozen and digest(frozen['rows'])==frozen['digest'] and frozen['rows']==row['rows'],'승인 버전의 값이 달라졌습니다. 입력을 보류합니다.')
    money_review(db,row)  # Verify optional frozen document totals too.
    return json.loads(frozen['rows'])


def normalize_name(value):return ''.join(unicodedata.normalize('NFKC',str(value)).split()).casefold()


def validate_catalog(member,org,rows,strict_names=False):
    import trade
    path=Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite'))
    organizations=trade.process(path,member,'organizations',{})
    require(any(o['id']==org and o['role'] in ('ADMIN','BUY','FINANCE') for o in organizations),'구매·정산·업체 관리자 권한이 있는 작업 업체를 선택하세요.')
    catalog=trade.process(path,member,'dashboard',{'org':org})['상품']
    by_id={s['id']:s for s in catalog}
    norm=lambda s:''.join(str(s).split()).casefold()
    for item in rows:
        sku=by_id.get(item['sku']);require(sku is not None,'상품 목록에서 실제 SKU를 선택하세요.')
        require(norm(item.get('mappedSupplier') or item['supplier'])==norm(sku['sellerName']),'선택 SKU의 연결 공급업체명과 거래처를 확인하세요.')
        if strict_names:require(normalize_name(item['item'])==normalize_name(sku['name']),'품목명과 선택 SKU의 등록 상품명이 다릅니다. 원문을 대조하고 상품 매핑 후보의 등록명으로 검수 품목명을 확인하세요.')
        base=Decimal(str(item['qty']))*sku['pack']
        require(base==base.to_integral_value() and 0<base<=10**8,'선택 SKU의 포장 수를 정수 기본 단위로 환산할 수 있어야 합니다.')


def process_job(db,key):
    token=uuid.uuid4().hex;now=time.time()
    with immediate(db):
        job=db.execute('SELECT * FROM doc_job WHERE id=?',(key,)).fetchone()
        if not job or job['state'] not in ('QUEUED','RUNNING') or job['lease']>now:return False
        row=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone()
        if row['version']!=job['version'] or row['state']!='EXTRACTING':return False
        if job['attempt']>=3:
            db.execute("UPDATE doc_job SET state='FAILED',error_code='RESTART_LIMIT',lease=0,stage='중단 반복 · 재추출 필요' WHERE id=?",(key,))
            db.execute("UPDATE doc SET state='FAILED_EXTRACTION',note='작업 중단이 반복됐습니다. 환경 점검 후 다시 추출하세요.' WHERE id=?",(key,));return False
        db.execute("UPDATE doc_job SET state='RUNNING',lease=?,token=?,attempt=attempt+1,stage='원문 추출',updated=? WHERE id=?",(now+240,token,now,key))
        raw=db.execute('SELECT content FROM originals WHERE digest=?',(row['digest'],)).fetchone()[0]
        cached=db.execute('SELECT payload FROM doc_extract WHERE id=? AND version=?',(key,row['version'])).fetchone()
    try:
        visual=Path(row['name']).suffix.lower() in vision.MIME
        if cached:metadata=json.loads(cached[0]);source=metadata['source']
        else:
            try:
                with tempfile.TemporaryDirectory() as folder:
                    path=Path(folder)/('source'+Path(row['name']).suffix.lower());path.write_bytes(raw);source=extract(path)
                    metadata=getattr(source,'metadata',{'source':str(source),'lines':[{'number':i,'page':1,'text':text} for i,text in enumerate(source.splitlines(),1)],'engines':['TEXT']})
            except extraction.ExtractionError as exc:
                if not visual or not job['ai']:raise
                metadata={'source':'','lines':[],'engines':[],'localOcrError':exc.code};source=''
            source=str(source);require((source.strip() or visual and job['ai']) and len(source)<=100000,'읽을 수 있는 원문이 없거나 너무 큽니다.')
            with immediate(db):
                fresh=db.execute('SELECT token FROM doc_job WHERE id=?',(key,)).fetchone();require(fresh[0]==token,'다른 추출 작업이 진행 중입니다.')
                db.execute('INSERT OR REPLACE INTO doc_extract VALUES(?,?,?)',(key,row['version'],encoded(metadata)))
                db.execute("UPDATE doc_job SET stage='원본 AI 판독·OCR 대조' WHERE id=?",(key,))
        local=review.local_rows(metadata)
        if visual and job['ai']:
            try:
                result=vision.read(raw,row['name'])
                proposed,comparison=vision.reconcile(result,metadata,local)
                source=metadata['source'];require(len(source)<=100000,'인식 근거가 너무 큽니다. 문서를 나누어 주세요.')
                metadata.update(coverage={'ocrRows':len(local),'visionRows':len(result['rows'])},vision=result,comparison=comparison,visionStatus={'state':'DONE','mode':'ORIGINAL_MEDIA','model':extraction.capabilities()['ai']['model']})
                metadata['engines']=list(dict.fromkeys([*metadata['engines'],'GEMINI_VISION']))
                note='원본 AI 판독·로컬 OCR 대조 · 원본과 단위·금액을 확인하세요.'
                if not proposed and local:
                    proposed=local;metadata['visionStatus']['state']='PARTIAL';metadata['visionStatus']['code']='AI_NO_ROWS'
                    metadata['comparison']=[{'index':i+1,'line':r['line'],'state':'OCR_ONLY','differences':[]} for i,r in enumerate(local)]
                    note='원본 AI 품목 미확인 · 로컬 품목을 유지했습니다. 원본과 누락을 확인하세요.'
            except extraction.ExtractionError as exc:
                metadata['visionStatus']={'state':'FAILED','code':exc.code,'mode':'ORIGINAL_MEDIA'};proposed=local;note=f'{exc.code} · 원본 AI 판독 보류 · 로컬 결과를 원본과 직접 검수하세요.'
        else:
            proposed,note=suggest(source) if job['ai'] else (local,'정형 추출 · 원문 근거·수량 단위를 확인하세요.')
            metadata['visionStatus']={'state':'NOT_APPLICABLE' if not visual else 'NO_CONSENT','mode':'TEXT_ONLY' if job['ai'] else 'LOCAL_ONLY'}
        proposed=clean_rows(proposed)
        with immediate(db):
            fresh=db.execute('SELECT * FROM doc_job WHERE id=?',(key,)).fetchone();require(fresh['token']==token,'추출 작업이 변경됐습니다.')
            db.execute('INSERT OR REPLACE INTO doc_extract VALUES(?,?,?)',(key,row['version'],encoded(metadata)))
            db.execute("UPDATE doc SET source=?,initial=?,rows=?,state='REVIEW',note=? WHERE id=? AND version=? AND state='EXTRACTING'",(source,encoded(proposed),encoded(proposed),note,key,row['version']))
            db.execute("UPDATE doc_job SET state='DONE',stage='검수 대기',lease=0,error_code=?,updated=? WHERE id=?",(note.split(' · ')[0] if note.startswith('AI_') else '',time.time(),key))
            revision(db,db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone(),'EXTRACTED')
        return True
    except Exception as exc:
        message=str(exc) if isinstance(exc,extraction.ExtractionError) else '파일 상태·OCR 도구·언어팩을 확인하고 다시 추출하세요.'
        with immediate(db):
            db.execute("UPDATE doc_job SET state='FAILED',lease=0,stage='추출 실패',error_code=?,updated=? WHERE id=? AND token=?",(getattr(exc,'code','EXTRACTION_FAILED'),time.time(),key,token))
            db.execute("UPDATE doc SET state='FAILED_EXTRACTION',note=? WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM doc_job WHERE id=? AND token=?)",('원문 보관 · '+message,key,row['version'],key,token))
        return False


def send_step(db,key,version,limit=25):
    row=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();require(row and row['version']==version and row['state'] in ('APPROVED','SENT'),'승인된 최신 문서를 선택하세요.')
    processed=0
    for _ in range(limit):
        current=None
        try:
            with immediate(db):
                run=db.execute('SELECT * FROM input_run WHERE doc=? AND version=?',(key,version)).fetchone()
                if not run or run['state'] not in ('QUEUED','RUNNING'):break
                current=db.execute("SELECT * FROM input_line WHERE doc=? AND version=? AND state='PENDING' ORDER BY line_no LIMIT 1",(key,version)).fetchone()
                if not current:break
                db.execute("UPDATE input_run SET state='RUNNING',updated=? WHERE doc=? AND version=?",(time.time(),key,version))
                db.execute('INSERT OR IGNORE INTO destination VALUES(?,?)',(current['record'],current['payload']))
                target=db.execute('SELECT record,payload FROM destination WHERE record=?',(current['record'],)).fetchone()
                require(target and target[0]==current['record'] and json.loads(target[1])==json.loads(current['payload']),'대상 레코드 ID 또는 값이 일치하지 않습니다. 재입력을 보류합니다.')
                db.execute('INSERT OR IGNORE INTO receipt VALUES(?,?)',(current['record'],time.time()))
                db.execute("UPDATE input_line SET state='VERIFIED',attempts=attempts+1,error='',updated=? WHERE record=?",(time.time(),current['record']));processed+=1
        except Exception:
            if current:
                with immediate(db):
                    db.execute("UPDATE input_line SET state='FAILED',attempts=attempts+1,error='READBACK_FAILED',updated=? WHERE record=?",(time.time(),current['record']))
                    db.execute("UPDATE input_run SET state='PARTIAL',error='입력·재조회 불일치 또는 저장 오류. 성공 행은 유지됩니다.',updated=? WHERE doc=? AND version=?",(time.time(),key,version))
            return processed
    with immediate(db):
        counts={r[0]:r[1] for r in db.execute('SELECT state,count(*) FROM input_line WHERE doc=? AND version=? GROUP BY state',(key,version))}
        if counts and not counts.get('FAILED',0) and not counts.get('PENDING',0):
            db.execute("UPDATE input_run SET state='DONE',error='',updated=? WHERE doc=? AND version=?",(time.time(),key,version));db.execute("UPDATE doc SET state='SENT' WHERE id=? AND version=?",(key,version))
    return processed


def metadata_for(db,row):
    saved=db.execute('SELECT payload FROM doc_extract WHERE id=? AND version<=? ORDER BY version DESC LIMIT 1',(row['id'],row['version'])).fetchone()
    return json.loads(saved[0]) if saved else {}

def money_review(db,row,data=None):
    if data is not None and 'moneyReview' in data:return review.clean_review(data['moneyReview'])
    active=db.execute('SELECT m.payload FROM doc_draft_money m JOIN doc_draft d ON d.id=m.id AND d.revision=m.revision WHERE m.id=? AND d.base_version=?',(row['id'],row['version'])).fetchone()
    if active:return json.loads(active[0])
    frozen=db.execute('SELECT payload,digest FROM doc_money WHERE id=? AND version=?',(row['id'],row['version'])).fetchone()
    if frozen:
        require(digest(frozen['payload'])==frozen['digest'],'문서 집계 이력 값이 달라졌습니다. 입력을 보류합니다.')
        return json.loads(frozen['payload']).get('review',{})
    return {}

def record_money(db,row,rows,confirmation):
    assessment=review.assess(rows,row['source'],metadata_for(db,row),confirmation);payload=encoded({'review':confirmation,'assessment':assessment})
    db.execute('INSERT OR REPLACE INTO doc_money VALUES(?,?,?,?)',(row['id'],row['version'],payload,digest(payload)))
    return assessment


def view(db,row):
    extracted=db.execute('SELECT payload FROM doc_extract WHERE id=? AND version<=? ORDER BY version DESC LIMIT 1',(row['id'],row['version'])).fetchone()
    meta=json.loads(extracted[0]) if extracted else {'lines':[{'number':i,'page':1,'text':text} for i,text in enumerate(row['source'].splitlines(),1)],'engines':['LEGACY']}
    job=db.execute('SELECT version,state,stage,attempt,error_code,updated,lease FROM doc_job WHERE id=?',(row['id'],)).fetchone()
    run=db.execute('SELECT * FROM input_run WHERE doc=? AND version=?',(row['id'],row['version'])).fetchone()
    lines=[dict(r) for r in db.execute('SELECT record,line_no,state,attempts,error FROM input_line WHERE doc=? AND version=? ORDER BY line_no',(row['id'],row['version']))]
    rows=json.loads(row['rows']);initial=json.loads(row['initial']);keys=FIELDS
    total=max(len(initial),len(rows))*len(keys);matches=sum(str(a.get(k,''))==str(b.get(k,'')) for a,b in zip(initial,rows) for k in keys)
    duplicate,uploads=db.execute('SELECT COALESCE(sum(duplicate),0),count(*) FROM uploads WHERE digest=?',(row['digest'],)).fetchone()
    metrics={'reviewSeconds':round(row['approved']-row['started'],1) if row['approved'] else None,'fieldMatchPercent':round(100*matches/total,1) if total else None,'duplicatePercent':round(100*duplicate/uploads,1) if uploads else 0,'verifiedRows':sum(r['state']=='VERIFIED' for r in lines),'totalRows':len(rows),'destination':'LOCAL_MOCK'}
    summary='승인 후 검수 지표를 표시합니다.' if not row['approved'] else f"검수 소요 {metrics['reviewSeconds']}초 · 모의 입력 대조 {metrics['verifiedRows']}/{len(rows)}행 · 동일 파일 중복 접수율 {metrics['duplicatePercent']}%"
    if row['approved'] and total:summary+=f" · 승인값 대비 필드 일치율 {metrics['fieldMatchPercent']}% (추출 정확도 실측값 아님)"
    saved=db.execute('SELECT * FROM doc_draft WHERE id=? AND base_version=?',(row['id'],row['version'])).fetchone()
    draft={**dict(saved),'rows':json.loads(saved['payload'])} if saved and row['state']=='REVIEW' else None
    if draft:draft['moneyReview']=money_review(db,row);draft['quality']=extraction.issues(draft['rows'],row['source'],meta.get('lines',[]));draft.pop('payload')
    money=review.assess(draft['rows'] if draft else rows,row['source'],meta,money_review(db,row))
    return {**dict(row),'money':money,'analysis':{'vision':meta.get('visionStatus',{}),'comparison':meta.get('comparison',[]),'tableRegions':meta.get('tableRegions',[]),'coverage':meta.get('coverage',{})},'rows':rows,'draft':draft,'metrics':summary,'statistics':metrics,'sourceLines':meta.get('lines',[]),'engines':meta.get('engines',[]),'quality':extraction.issues(rows,row['source'],meta.get('lines',[])),'extraction':dict(job) if job else None,'input':{'run':dict(run) if run else None,'lines':lines},'history':[dict(r) for r in db.execute('SELECT version,action,at FROM doc_revision WHERE id=? ORDER BY version',(row['id'],))]}


def check_draft(db,row,data):
    draft=db.execute('SELECT * FROM doc_draft WHERE id=?',(row['id'],)).fetchone()
    require(not draft or draft['base_version']==row['version'],'문서 버전이 변경됐습니다. 입력을 보관하고 최신 문서를 확인하세요.')
    expected=data.get('draftRevision',0)
    require(type(expected) is int and expected==(draft['revision'] if draft else 0),'다른 화면에서 수정 내용이 변경됐습니다. 현재 입력을 보관하고 최신 문서를 확인하세요.')
    return draft


def handle(root,member,action,data):
    require(isinstance(data,dict),'요청 형식을 확인하세요.')
    require(int(member)>0,'로그인한 회원을 확인하세요.')
    # Tool readiness is independent of inbox creation, schema setup and DB locks.
    if action=='health':return extraction.capabilities()
    if action=='sample':
        import trade,csv,io
        org=str(data.get('org',''));require(org,'작업 업체를 먼저 선택하세요.')
        catalog=trade.process(Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite')),int(member),'dashboard',{'org':org})['상품']
        candidates=[s for s in catalog if s['active'] and (not data.get('sku') or s['id']==data['sku'])]
        require(candidates,'판매 중인 등록 상품이 없습니다. 매입처·상품에서 상품을 등록하세요.')
        sku=candidates[0];stream=io.StringIO();writer=csv.writer(stream,delimiter='\t')
        writer.writerow(['검증 전용 문서 · 실제 청구서 아님'])
        writer.writerow(['거래처','품목','SKU','수량','단위','단가','세금','합계'])
        clean=lambda s:re.sub(r'[\r\n\t]+',' ',str(s))
        writer.writerow([clean(sku['sellerName']),clean(sku['name']),sku['id'],2,'포장',sku['price'],0,sku['price']*2])
        kind=data.get('format','txt');require(kind in ('txt','png','pdf','eml'),'예시 형식은 TXT·PNG·스캔 PDF·이메일 EML 중 선택하세요.')
        raw=stream.getvalue().encode('utf-8-sig')
        if kind=='eml':
            from email.message import EmailMessage
            message=EmailMessage();message['From']='supplier@example.test';message['To']='buyer@example.test'
            message['Subject']='SmartNF 가상 명세서 접수 시험 · 외부 발송 없음'
            message.set_content('계정 없이 파일로 접수하는 가상 이메일입니다. 실제 수신·발송 기록이 아닙니다. 첨부 TXT 명세서를 검수하세요.')
            message.add_attachment(raw,maintype='text',subtype='plain',filename='SmartNF_invoice.txt');raw=message.as_bytes()
        elif kind!='txt':
            from document_samples import render
            raw=render(stream.getvalue(),kind)
        return {'content':base64.b64encode(raw).decode(),'name':'SmartNF_SAMPLE_'+sku['id']+'.'+kind,'mime':{'txt':'text/plain;charset=utf-8','png':'image/png','pdf':'application/pdf','eml':'message/rfc822'}[kind]}
    db=connect(root,member)
    try:
        if action=='probe':
            with immediate(db):
                prior=db.execute('SELECT at FROM document_probe WHERE id=1').fetchone()
                remaining=prior[0]+30-time.time() if prior else 0
                if 0<remaining<=30:return {'ready':False,'code':'AI_COOLDOWN','retryAfter':int(remaining)+1,'message':'연속 요청 대기 중입니다. 남은 시간 후 다시 확인할 수 있습니다.'}
                db.execute('INSERT OR REPLACE INTO document_probe VALUES(1,?)',(time.time(),))
            try:
                result=extraction.gemini('Supplier: SAMPLE\nItem | Qty | UnitPrice | Tax | Total\nPepper | 2 | 3000 | 0 | 6000')
                try:
                    matched=len(result)==1 and result[0].get('item','').strip().casefold()=='pepper' and result[0].get('line')==3 and all(
                        Decimal(result[0].get(key,''))==value for key,value in {'qty':2,'unitPrice':3000,'tax':0,'total':6000}.items())
                except (InvalidOperation,ValueError,TypeError):matched=False
                if not matched:
                    return {'ready':False,'code':'AI_PROBE_MISMATCH','message':'AI 서버는 응답했지만 예시 품목·수량·금액·근거 행을 정확히 반환하지 못했습니다. 다시 확인하세요.'}
                return {'ready':True,'message':'Gemini 테스트 응답을 받았습니다. 실제 문서의 정확도는 별도로 검수해야 합니다.','rows':len(result)}
            except extraction.ExtractionError as exc:return {'ready':False,'code':exc.code,'message':str(exc)}
        if action=='list':return {'documents':[dict(r) for r in db.execute('SELECT id,name,state,version,note FROM doc ORDER BY started DESC')]}
        if action=='upload':
            raw=base64.b64decode(data['content'],validate=True);require(0<len(raw)<=5_000_000,'파일은 5MB 이하로 접수하세요.')
            name=Path(str(data['name']).replace('\\','/')).name[:200];require(Path(name).suffix.lower() in ('.txt','.eml','.pdf','.png','.jpg','.jpeg','.xlsx'),'지원 파일 형식을 확인하세요.')
            hashed=hashlib.sha256(raw).hexdigest();key=uuid.uuid4().hex
            with immediate(db):
                old=db.execute('SELECT id FROM doc WHERE digest=?',(hashed,)).fetchone()
                if old:db.execute('INSERT INTO uploads VALUES(?,1)',(hashed,));return {'id':old[0],'duplicate':True}
                db.execute('INSERT INTO doc VALUES(?,?,?,?,?,?,?,?,?,?,NULL)',(key,hashed,name,'','[]','[]','EXTRACTING',1,'원문 저장 완료 · 추출 대기',time.time()))
                db.execute('INSERT INTO originals VALUES(?,?)',(hashed,raw));db.execute('INSERT INTO uploads VALUES(?,0)',(hashed,))
                db.execute("INSERT INTO doc_job VALUES(?,1,'QUEUED',0,'',?,0,'추출 대기','',?)",(key,int(data.get('ai') is True),time.time()))
            if not data.get('_queue'):process_job(db,key)
            return {'id':key,'duplicate':False,'queued':bool(data.get('_queue'))}
        key=str(data.get('id',''))
        row=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();require(row is not None,'문서를 찾을 수 없습니다.')
        if action=='get':
            with immediate(db):backfill(db,row);return view(db,row)
        if action=='original':
            raw=db.execute('SELECT content FROM originals WHERE digest=?',(row['digest'],)).fetchone()[0]
            return {'name':row['name'],'content':base64.b64encode(raw).decode()}
        if action=='preview':
            raw=db.execute('SELECT content FROM originals WHERE digest=?',(row['digest'],)).fetchone()[0]
            page=data.get('page',1);require(type(page) is int and 1<=page<=20,'원본 페이지를 확인하세요.')
            ext=Path(row['name']).suffix.lower()
            require(ext in ('.pdf','.png','.jpg','.jpeg'),'이미지 또는 PDF 문서에서 원본 미리보기를 제공합니다.')
            with tempfile.TemporaryDirectory() as folder:
                path=Path(folder)/('original'+ext);path.write_bytes(raw);pages=1
                if ext=='.pdf':
                    info=extraction.run('pdfinfo',[path]);match=re.search(r'^Pages:\s+(\d+)',info,re.M)
                    require(match and 1<=int(match[1])<=20,'PDF 페이지 수를 확인하세요.');pages=int(match[1]);require(page<=pages,'원본 페이지 범위를 확인하세요.')
                    stem=Path(folder)/'preview';extraction.run('pdftoppm',['-f',str(page),'-l',str(page),'-singlefile','-scale-to','1600','-png',path,stem]);path=Path(str(stem)+'.png');raw=path.read_bytes();mime='image/png'
                else:require(page==1,'이미지 원본은1페이지입니다.');extraction.image_dimensions(path);mime='image/png' if ext=='.png' else 'image/jpeg'
            require(len(raw)<=5_000_000,'미리보기 크기를 초과했습니다. 보관 원본 다운로드를 이용하세요.')
            return {'content':base64.b64encode(raw).decode(),'mime':mime,'page':page,'pages':pages,'name':row['name']}
        if action=='saveDraft':
            incoming=clean_rows(data.get('rows'));payload=encoded(incoming);org=str(data.get('org',''));require(len(org)<=100,'작업 업체를 확인하세요.')
            with immediate(db):
                fresh=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();require(fresh['state']=='REVIEW' and fresh['version']==data.get('version'),'문서 버전 또는 상태가 변경됐습니다. 입력을 보관하고 최신 문서를 확인하세요.')
                confirmation=money_review(db,fresh,data);money_payload=encoded(confirmation)
                prior=db.execute('SELECT * FROM doc_draft WHERE id=?',(key,)).fetchone()
                if prior and prior['base_version']==fresh['version'] and prior['payload']==payload and prior['org']==org and money_review(db,fresh)==confirmation:return {'id':key,'draftRevision':prior['revision'],'unchanged':True,'quality':extraction.issues(incoming,row['source']),'money':review.assess(incoming,row['source'],metadata_for(db,row),confirmation)}
                check_draft(db,fresh,data);number=(prior['revision'] if prior else 0)+1
                db.execute('INSERT INTO doc_draft VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET base_version=excluded.base_version,revision=excluded.revision,payload=excluded.payload,org=excluded.org,updated=excluded.updated',(key,fresh['version'],number,payload,org,time.time()))
                db.execute('INSERT OR REPLACE INTO doc_draft_money VALUES(?,?,?)',(key,number,money_payload))
            return {'id':key,'draftRevision':number,'quality':extraction.issues(incoming,row['source']),'money':review.assess(incoming,row['source'],metadata_for(db,row),confirmation)}
        if action=='history':
            with immediate(db):
                backfill(db,row);old=db.execute('SELECT * FROM doc_revision WHERE id=? AND version=?',(key,int(data['version']))).fetchone();require(old is not None,'버전 기록을 찾을 수 없습니다.')
                require(digest(old['rows'])==old['digest'],'이력 값 검증에 실패했습니다.');return {**dict(old),'rows':json.loads(old['rows']),'money':money_review(db,{**dict(row),'version':int(data['version'])})}
        if action=='processPending':
            if data.get('_queue'):
                with immediate(db):
                    db.execute("UPDATE doc_job SET state='QUEUED',token='',lease=0,stage='재개 대기',updated=? WHERE id=? AND state IN ('QUEUED','RUNNING') AND lease<=?",(time.time(),key,time.time()))
                return {'id':key,'queued':True}
            process_job(db,key);run=db.execute('SELECT version FROM input_run WHERE doc=? AND state IN (\'QUEUED\',\'RUNNING\')',(key,)).fetchone()
            if run:send_step(db,key,run[0])
            return {'id':key}
        if action=='retryExtraction':
            with immediate(db):
                row=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();job=db.execute('SELECT * FROM doc_job WHERE id=?',(key,)).fetchone()
                require(row['state'] in ('REVIEW','FAILED_EXTRACTION','EXTRACTING') and data.get('version')==row['version'],'최신 미승인 문서를 다시 열어 주세요.')
                require(not job or job['lease']<=time.time(),'기존 추출 작업이 진행 중입니다. 잠시 후 다시 확인하세요.')
                if row['state']=='REVIEW':require(data.get('discardDraft') is True,'현재 검수본을 이력에 보관하고 재추출하는 데 동의하세요.')
                draft=check_draft(db,row,data);confirmation=money_review(db,row,data)
                if draft:db.execute('INSERT INTO doc_draft_history VALUES(?,?,?,?,?,?,?)',(key,draft['base_version'],draft['revision'],draft['payload'],draft['org'],'BEFORE_RETRY',time.time()))
                db.execute('DELETE FROM doc_draft WHERE id=?',(key,));db.execute('DELETE FROM doc_draft_money WHERE id=?',(key,))
                backfill(db,row);revision(db,row,'BEFORE_RETRY')
                if draft:
                    archived=row['version']+1
                    db.execute('UPDATE doc SET rows=?,version=? WHERE id=?',(draft['payload'],archived,key))
                    db.execute('INSERT INTO audit VALUES(?,?,?,?)',(key,archived,draft['payload'],time.time()))
                    row=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();revision(db,row,'BEFORE_RETRY');record_money(db,row,json.loads(draft['payload']),confirmation)
                version=row['version']+1
                db.execute("UPDATE doc SET state='EXTRACTING',version=?,note='원문 보관 · 재추출 대기' WHERE id=?",(version,key))
                db.execute("INSERT OR REPLACE INTO doc_job VALUES(?,?,'QUEUED',0,'',?,0,'추출 대기','',?)",(key,version,int(data.get('ai') is True),time.time()))
            if not data.get('_queue'):process_job(db,key)
            return {'id':key}
        if action in ('save','approve'):
            incoming=clean_rows(data.get('rows'))
            if action=='approve':
                validate(incoming,row['source'])
                if data.get('_reviewContract'):
                    require(all(r.get('quantityUnit') in ('pack','포장') for r in incoming),'승인 수량은 포장 수여야 합니다. 단위와 포장 환산을 확인하세요.')
                    validate_catalog(int(member),str(data.get('org','')),incoming,strict_names=True)
                    require(data.get('acknowledged') is True,'원문 근거·불확실 항목을 검토했다는 확인이 필요합니다.')
            with immediate(db):
                fresh=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();require(fresh['state']=='REVIEW' and data.get('version')==fresh['version'],'최신 검수본을 다시 열어 주세요.')
                check_draft(db,fresh,data);confirmation=money_review(db,fresh,data)
                coverage=metadata_for(db,fresh).get('coverage',{})
                if action=='approve' and coverage.get('ocrRows',0)>coverage.get('visionRows',0) and len(incoming)<coverage.get('ocrRows',0):require(bool(confirmation.get('reason')) and data.get('acknowledged') is True,'판독기 간 품목 수 차이가 있습니다. 누락을 확인하고 원본 확인 근거를 남겨 주세요.')
                assessment=review.assess(incoming,fresh['source'],metadata_for(db,fresh),confirmation)
                if action=='approve' and assessment.get('warnings'):require(data.get('acknowledged') is True,'원본 AI 단일 판독 집계는 원본 대조 확인란을 선택해야 승인할 수 있습니다.')
                if action=='approve':require(not assessment['issues'],'문서 금액 대조 필요'+' · '+' · '.join(assessment['issues']))
                backfill(db,fresh);value=encoded(incoming);at=time.time()
                db.execute('INSERT INTO audit VALUES(?,?,?,?)',(key,fresh['version']+1,value,at))
                db.execute('UPDATE doc SET rows=?,version=version+1,state=?,approved=? WHERE id=?',(value,'APPROVED' if action=='approve' else 'REVIEW',at if action=='approve' else None,key))
                updated=db.execute('SELECT * FROM doc WHERE id=?',(key,)).fetchone();revision(db,updated,action.upper());record_money(db,updated,incoming,confirmation)
                if action=='approve' and data.get('_reviewContract'):db.execute('INSERT INTO document_org_scope VALUES(?,?,?)',(key,fresh['version']+1,str(data['org'])))
                db.execute('DELETE FROM doc_draft WHERE id=?',(key,));db.execute('DELETE FROM doc_draft_money WHERE id=?',(key,))
            return {'id':key}
        require(row['state'] in ('APPROVED','SENT'),'승인된 버전만 입력·출력할 수 있습니다.')
        require(not data.get('_reviewContract') or data.get('version')==row['version'],'최신 승인 버전을 다시 열어 주세요.')
        with immediate(db):backfill(db,row);rows=approved_rows(db,row)
        if action=='excel':
            from openpyxl import Workbook,load_workbook
            from business_excel import append,decorate,number
            book=Workbook();sheet=book.active;sheet.title='검수 품목'
            titles={'supplier':'원문 공급업체명','item':'품목명','sku':'상품 SKU','qty':'수량(포장 수)','unitPrice':'포장 단가(원)','tax':'별도 세금(원)','total':'합계(원)','line':'원문 근거 행'}
            append(sheet,['레코드 번호',*[titles[k] for k in FIELDS],'수량 단위','연결 공급업체명'])
            raw=book.create_sheet('원본 값');append(raw,['recordId',*FIELDS,'승인 원본 JSON'])
            for index,item in enumerate(rows,1):
                record=f'{key}-{row["version"]}-{index}'
                append(sheet,[record]+[number(item[k]) if k in ('qty','unitPrice','tax','total','line') else str(item[k]) for k in FIELDS]+[{'pack':'포장','포장':'포장'}.get(item.get('quantityUnit'),item.get('quantityUnit') or '미확인'),item.get('mappedSupplier') or '미기재'])
                append(raw,[record]+[str(item[k]) for k in FIELDS]+[json.dumps(item,ensure_ascii=False,sort_keys=True)])
            confirmation=money_review(db,row)
            if db.execute('SELECT 1 FROM doc_money WHERE id=? AND version=?',(key,row['version'])).fetchone():
                totals=book.create_sheet('문서 금액');append(totals,['항목','확인값'])
                totals_raw=book.create_sheet('집계 원본 값');append(totals_raw,['항목 코드','원본 확인값'])
                money_titles={'subtotal':'공급가액 합계','tax':'별도 세금 합계','shipping':'배송비','grandTotal':'총 청구액','currency':'확인 통화','adjustment':'기타 조정액','reason':'원본 확인·수정 근거'}
                for label,value in confirmation.items():
                    append(totals,[money_titles.get(label,label),number(value) if label in ('subtotal','tax','shipping','grandTotal','adjustment') else value])
                    append(totals_raw,[label,value])
                assessed=review.assess(rows,row['source'],metadata_for(db,row),confirmation)
                for label,value in assessed['declared'].items():
                    append(totals,['문서 '+money_titles.get(label,label),number(value)]);append(totals_raw,['문서 '+label,value])
            for page in book:decorate(page)
            content=BytesIO();book.save(content);content.seek(0);check=load_workbook(content,read_only=True)
            for page in book:require(list(check[page.title].values)==list(page.values),'Excel 재조회 대조에 실패했습니다.')
            check.close()
            return {'content':base64.b64encode(content.getvalue()).decode()}
        require(action=='send','지원하지 않는 작업입니다.')
        with immediate(db):
            existing=db.execute('SELECT * FROM input_run WHERE doc=? AND version=?',(key,row['version'])).fetchone()
            if not existing:db.execute("INSERT INTO input_run VALUES(?,?,'QUEUED','',?)",(key,row['version'],time.time()))
            for index,item in enumerate(rows,1):
                record=f'{key}-{row["version"]}-{index}';payload=json.dumps(item,sort_keys=True,ensure_ascii=False)
                db.execute("INSERT OR IGNORE INTO input_line VALUES(?,?,?,?,?,'PENDING',0,'',?)",(record,key,row['version'],index,payload,time.time()))
            if existing and existing['state']=='PARTIAL':
                db.execute("UPDATE input_line SET state='PENDING' WHERE doc=? AND version=? AND state='FAILED'",(key,row['version']))
                db.execute("UPDATE input_run SET state='QUEUED',error='' WHERE doc=? AND version=?",(key,row['version']))
        if not data.get('_queue'):send_step(db,key,row['version'],limit=200)
        verified=db.execute("SELECT count(*) FROM input_line WHERE doc=? AND version=? AND state='VERIFIED'",(key,row['version'])).fetchone()[0]
        return {'id':key,'verified':verified,'total':len(rows),'queued':bool(data.get('_queue')),'destination':'LOCAL_MOCK'}
    finally:db.close()


def work_pending(root,member=None):
    root=Path(root);result={'extracted':0,'verified':0,'blockedInboxes':0}
    if not root.is_dir():return result
    folders=[root/str(int(member))] if member else list(root.iterdir())[:1000]
    for folder in folders:
        if not folder.name.isdecimal() or int(folder.name)<=0 or folder.is_symlink() or not (folder/'documents.sqlite').is_file():continue
        db=None
        try:
            db=connect(root,int(folder.name))
            job=db.execute("SELECT id FROM doc_job WHERE state IN ('QUEUED','RUNNING') AND lease<=? ORDER BY updated LIMIT 1",(time.time(),)).fetchone()
            if job and not result['extracted']:result['extracted']+=int(process_job(db,job[0]))
            run=db.execute("SELECT doc,version FROM input_run WHERE state IN ('QUEUED','RUNNING') ORDER BY updated LIMIT 1").fetchone()
            if run:result['verified']+=send_step(db,run[0],run[1])
            if job or run:break
        except (sqlite3.Error,OSError,ValueError):result['blockedInboxes']+=1
        finally:
            if db is not None:db.close()
    return result


if __name__=='__main__':
    try:result=handle(Path(os.getenv('SMARTNF_DOCUMENT_DIR','data/business-documents')),int(sys.argv[1]),sys.argv[2],json.load(sys.stdin))
    except Exception as exc:result={'error':str(exc)[:300] if isinstance(exc,(ValueError,ArithmeticError)) else '문서 처리에 실패했습니다. 원문은 보관됩니다. 실행 환경과 처리 상태를 확인하세요.'}
    print(json.dumps(result,ensure_ascii=False))
