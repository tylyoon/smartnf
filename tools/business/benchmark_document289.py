"""Local/optional live evaluation. Default is offline; live sends synthetic originals.
python tools/business/benchmark_document289.py --output review/benchmark289
python tools/business/benchmark_document289.py --live --consent-original --output review/benchmark289-live
"""
import argparse,copy,csv,hashlib,importlib.util,io,json,os,re,shutil,sys,tempfile,time
from pathlib import Path
from unittest.mock import patch
import document_extract as current
import document_review as review
import document_vision as vision
ROOT=Path(__file__).resolve().parents[2];FIX=ROOT/'tests/fixtures/document289'
FIELDS=('supplier','item','qty','quantityUnit','unitPrice','tax','total')

def generate():
    from PIL import Image,ImageDraw,ImageFont,ImageEnhance
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.utils import ImageReader
    FIX.mkdir(parents=True,exist_ok=True)
    fonts=[Path(os.getenv('SMARTNF_BENCHMARK_FONT','')),Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'),Path('C:/Windows/Fonts/malgun.ttf')];fontpath=next((p for p in fonts if p.is_file()),None)
    if not fontpath:raise ValueError('한국어 글꼴 SMARTNF_BENCHMARK_FONT를 지정하세요.')
    f=ImageFont.truetype(str(fontpath),30,index=1 if fontpath.suffix=='.ttc' else 0)
    rows=[]
    for name,qty,price,tax in [('감자 2kg',4,2500,0),('파프리카 500g',3,1800,540),('두부 300g',2,2200,440)]:rows.append(dict(supplier='푸른식자재',item=name,qty=str(qty),quantityUnit='pack',unitPrice=str(price),tax=str(tax),total=str(qty*price+tax)))
    totals=dict(subtotal='19800',tax='980',shipping='1500',grandTotal='22280')
    def image_table(path,data,summary,receipt=False):
        image=Image.new('RGB',(1800,1700),'white');d=ImageDraw.Draw(image);d.text((70,50),'SmartNF 289 새 양식 · 가상 검증 문서',font=f,fill='black');d.text((70,120),'공급업체: 푸른식자재',font=f,fill='black');d.text((70,175),'금액 단위: 원 / 수량 단위: 포장',font=f,fill='black')
        if receipt:
            for i,row in enumerate(data):
                y=270+i*160;d.text((70,y),row['item'],font=f,fill='black');d.text((70,y+60),f"{row['qty']} 포장   단가 {row['unitPrice']}   세금 {row['tax']}   합계 {row['total']}",font=f,fill='black')
            start=300+len(data)*160
        else:
            edges=[70,500,700,1030,1320,1730];top=270;height=110
            for x in edges:d.line((x,top,x,top+(len(data)+1)*height),fill='#555555',width=2)
            for index in range(len(data)+2):d.line((edges[0],top+index*height,edges[-1],top+index*height),fill='#555555',width=2)
            for index,text in enumerate(['품목명','수량','포장단가','별도세금','합계']):d.text((edges[index]+16,top+30),text,font=f,fill='black')
            for i,row in enumerate(data):
                for j,text in enumerate([row['item'],row['qty']+'포장',row['unitPrice'],row['tax'],row['total']]):d.text((edges[j]+16,top+(i+1)*height+30),text,font=f,fill='black')
            start=top+(len(data)+2)*height
        for i,(kind,label) in enumerate([('subtotal','공급가액 합계'),('tax','별도세금 합계'),('shipping','배송비'),('grandTotal','총 청구 합계')]):d.text((70,start+i*90),label,font=f,fill='black');d.text((1100,start+i*90),f"{int(summary[kind]):,}원",font=f,fill='black')
        d.text((70,1600),'실제 거래·청구 효력 없음 / 개인정보 미포함',font=f,fill='black');image.save(path);return image
    image=image_table(FIX/'new-grid.png',rows,totals)
    image_table(FIX/'new-receipt.jpg',rows,totals,True)
    from PIL import ImageEnhance
    ImageEnhance.Contrast(image.rotate(.8,fillcolor='white')).enhance(.6).save(FIX/'new-faint.png')
    c=Canvas(str(FIX/'new-multipage.pdf'))
    for name in ['new-grid.png','new-receipt.jpg']:c.drawImage(ImageReader(FIX/name),0,0,width=595,height=842,preserveAspectRatio=True,anchor='c');c.showPage()
    c.save()
    # This PDF contains two separate invoices; their repeated identical totals are
    # deliberately contradictory to combined rows and must not be silently approved.
    cases=[dict(name=name,gold=rows,totals=totals,group='FIRST_USE_SYNTHETIC') for name in ['new-grid.png','new-receipt.jpg','new-faint.png']]
    cases.append(dict(name='new-multipage.pdf',gold=rows+rows,totals=totals,group='FIRST_USE_SYNTHETIC',expectGate='REVIEW_SEPARATE_INVOICES'))
    known=[dict(supplier='테스트 농장',item='양송이 1kg',qty='3',quantityUnit='pack',unitPrice='9000',tax='0',total='27000'),dict(supplier='테스트 농장',item='후추 100g 병',qty='2',quantityUnit='pack',unitPrice='3000',tax='600',total='6600')]
    for name in ['virtual.png','virtual.pdf']:cases.append(dict(name='../document287/'+name,gold=known,totals=dict(subtotal='33000',tax='600',shipping='0',grandTotal='33600'),group='KNOWN_REGRESSION'))
    (FIX/'manifest.json').write_text(json.dumps(cases,ensure_ascii=False,indent=2),encoding='utf-8')
    return cases

def load_live_settings():
    allowed={'GEMINI_API_KEY','GEMINI_DOCUMENT_MODEL','GEMINI_RECIPE_MODEL','SMARTNF_TESSERACT_CMD','SMARTNF_TESSDATA_DIR','SMARTNF_POPPLER_DIR','SMARTNF_OCR_LANG'}
    path=ROOT/'.env.local'
    if path.is_file():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            if '=' not in line or line.lstrip().startswith('#'):continue
            key,value=line.split('=',1);key=key.strip();value=value.strip()
            if len(value)>1 and value[0]==value[-1] and value[0] in ('"',"'"):value=value[1:-1]
            if key in allowed and not os.getenv(key):os.environ[key]=value

def metrics(rows,gold):
    normalize=lambda v:re.sub(r'\s+','',str(v)).casefold()
    errors=[];matches=0
    for i,expected in enumerate(gold):
        actual=rows[i] if i<len(rows) else {}
        for key in FIELDS:
            if normalize(actual.get(key,''))==normalize(expected[key]):matches+=1
            else:errors.append(dict(row=i+1,field=key,expected=expected[key],actual=str(actual.get(key,''))))
    return dict(matches=matches,fields=len(gold)*len(FIELDS),missing=max(0,len(gold)-len(rows)),extra=max(0,len(rows)-len(gold)),errors=errors)

def evaluate(module,path,case,enriched=False):
    start=time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        local=Path(folder)/path.name;shutil.copyfile(path,local);meta=module.extract_document(local)
    rows=module.structured_rows(meta['source'])
    if enriched and not rows:rows=review.layout_rows(meta)
    found=review.declared_totals(meta['source'],meta.get('lines'))
    hits=sum(any(r['kind']==key and r['amount']==value for r in found) for key,value in case['totals'].items())
    result=metrics(rows,case['gold']);result.update(seconds=round(time.monotonic()-start,3),summaryHits=hits,summaryFields=len(case['totals']),declared=found,source=meta['source'],tableRegions=len(meta.get('tableRegions',[])))
    return result,meta,rows

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=ROOT/'review/benchmark289');parser.add_argument('--generate-fixtures',action='store_true');parser.add_argument('--live',action='store_true');parser.add_argument('--consent-original',action='store_true');args=parser.parse_args()
    if args.live and not args.consent_original:parser.error('--live는 원본 전송 동의 --consent-original과 함께 실행하세요.')
    if args.live:load_live_settings()
    cases=generate() if args.generate_fixtures or not (FIX/'manifest.json').exists() else json.loads((FIX/'manifest.json').read_text())
    spec=importlib.util.spec_from_file_location('extractor288',FIX/'extractor288.py');baseline=importlib.util.module_from_spec(spec);spec.loader.exec_module(baseline)
    records=[];live_calls=0;live_ready=bool(args.live and current.capabilities()['ai']['configured'])
    with patch('socket.create_connection',side_effect=AssertionError('Offline local evaluation')),patch('socket.socket.connect',side_effect=AssertionError('Offline local evaluation')):
        for case in cases:
            path=FIX/case['name'];record={k:v for k,v in case.items() if k not in ('gold','totals')};record['sha256']=hashlib.sha256(path.read_bytes()).hexdigest()
            record['before288'],_,_=evaluate(baseline,path,case);record['after289'],meta,rows=evaluate(current,path,case,True)
            record['vision']={'state':'NOT_RUN_NO_KEY' if not current.capabilities()['ai']['configured'] else 'NOT_REQUESTED'}
            record['_meta']=meta;record['_rows']=rows;records.append(record);print(case['name'],record['before288']['summaryHits'],record['after289']['summaryHits'],flush=True)
    # Only the explicit live mode opens sockets, once per original, without retries.
    if live_ready:
        for record,case in zip(records,cases):
            path=FIX/case['name'];start=time.monotonic();live_calls+=1
            try:
                result=vision.read(path.read_bytes(),path.name);meta=copy.deepcopy(record['_meta']);actual,comparison=vision.reconcile(result,meta,record['_rows']);meta['vision']=result
                record['vision']={**metrics(actual,case['gold']),'state':'DONE','seconds':round(time.monotonic()-start,3),'money':review.assess(actual,meta['source'],meta),'comparison':comparison}
            except current.ExtractionError as exc:record['vision']={'state':'FAILED','code':exc.code,'seconds':round(time.monotonic()-start,3)}
    for record in records:record.pop('_meta');record.pop('_rows')
    args.output.mkdir(parents=True,exist_ok=True)
    report=dict(date='2026-11-20',liveRequests=live_calls,liveMeasured=any(r['vision']['state']=='DONE' for r in records),localScope='SYNTHETIC_LOCAL_ONLY',extractorSha256=hashlib.sha256(Path(current.__file__).read_bytes()).hexdigest(),cases=records)
    (args.output/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    errors=[]
    for record in records:
        for stage in ['before288','after289','vision']:
            for error in record[stage].get('errors',[]):errors.append(dict(file=record['name'],stage=stage,**error))
    with (args.output/'errors.csv').open('w',encoding='utf-8-sig',newline='') as out:
        writer=csv.DictWriter(out,fieldnames=['file','stage','row','field','expected','actual']);writer.writeheader();writer.writerows(errors)
    lines=['# SmartNF 289 통합 판독 검증','','가상 문서6건: 처음 평가한 새 양식4건, 기존 회귀2건. 실제 거래 문서 평가가 아닙니다.','', '| 문서 | 로컬 품목 필드 일치 288→289 | 집계4필드 일치 288→289 | 시간(초) 288→289 | 실제 원본AI |','|---|---:|---:|---:|---|']
    for record in records:
        a,b=record['before288'],record['after289'];lines.append(f"| {Path(record['name']).name} | {a['matches']}/{a['fields']} → {b['matches']}/{b['fields']} | {a['summaryHits']}/4 → {b['summaryHits']}/4 | {a['seconds']} → {b['seconds']} | {record['vision']['state']} |")
    lines+=['',f'실제 Gemini 요청 {live_calls}회. '+('실제 호출 결과는 results.json을 확인하세요.' if live_ready else '실제 Gemini 원본 판독 성능은 미측정입니다. 키가 없는 환경의 모의 응답 테스트를 정확도 실측으로 표현하지 않습니다.'),'', '로컬 품목 필드 일치율은 실제 OCR/정형표/좌표기반 표 추출 결과를 정답7필드와 비교한 값입니다. 누락 행은 오답입니다. 집계 일치율은 OCR문자에서 명시적 공급가액·세금·배송비·청구액이 정확히 읽힌 수입니다. ROI 재판독의 전후 기록은 추출 메타데이터에 있습니다. 처음 평가한 양식 결과로 코드를 튜닝하지 않았습니다.','', '두 페이지 PDF는 별개 청구서 두 장을 묶은 검증용 반례입니다. 품목 전체와 한 청구서의 집계가 다르므로 합쳐서 자동 승인해서는 안 됩니다. 로컬 OCR로 누락된 품목을 Gemini 판독 성공으로 간주하지 않습니다.','', '원본AI 평가: `python tools/business/benchmark_document289.py --live --consent-original --output review/benchmark289-live`','새 양식 재생성은 `--generate-fixtures` 옵션이며 한국어 글꼴은 SMARTNF_BENCHMARK_FONT로 지정할 수 있습니다.']
    (args.output/'SMARTNF_DOCUMENT_289_REPORT.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    if args.live and not live_ready:print('Gemini 설정 없음 · 실제 원본AI 요청0회 · 보고서에 미측정으로 기록했습니다.');return 2
    return 0
if __name__=='__main__':raise SystemExit(main())
