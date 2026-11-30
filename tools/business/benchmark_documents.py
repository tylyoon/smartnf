"""Offline, reproducible synthetic document comparison. Never calls Gemini/network.

Run: python tools/business/benchmark_documents.py --output review/benchmark287
The baseline is the frozen 286 extractor. Results are local OCR evidence recall and
local structured-table field accuracy, NOT live Gemini or real customer accuracy.
"""
import argparse
import csv
from difflib import SequenceMatcher
from email.message import EmailMessage
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import socket
import sys
import time
import tempfile
import shutil
from unittest.mock import patch
import document_extract as current

ROOT=Path(__file__).resolve().parents[2]
FIXTURES=ROOT/'tests/fixtures/document287'
FIELDS=('supplier','item','qty','quantityUnit','unitPrice','tax','total')
def row(name,qty,price,tax=0,supplier='테스트 농장'):
    return dict(supplier=supplier,item=name,qty=str(qty),quantityUnit='pack',unitPrice=str(price),tax=str(tax),total=str(qty*price+tax))
VIRTUAL=[row('양송이 1kg',3,9000),row('후추 100g 병',2,3000,600)]
OTHER=[row('토마토 2kg',4,7000),row('우유 500ml',2,2000,400),row('쌀 10kg',1,32000)]
def generate(folder):
    from PIL import Image,ImageDraw,ImageFont,ImageEnhance
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.utils import ImageReader
    from openpyxl import Workbook
    folder.mkdir(parents=True,exist_ok=True)
    candidates=[Path(os.getenv('SMARTNF_BENCHMARK_FONT','')),Path('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'),Path('C:/Windows/Fonts/malgun.ttf')]
    font=next((p for p in candidates if p.is_file()),None)
    if not font:raise ValueError('SMARTNF_BENCHMARK_FONT에 한국어 글꼴 경로를 설정하세요.')
    cases=[]
    for title,name,rows,size,angle,contrast in [('넓은 표','wide.png',OTHER,34,0,1),('좁은 영수증','receipt.jpg',VIRTUAL,30,0,1),('저대비 문서','low-contrast.png',OTHER,30,0,.45),('1도 회전','rotated.png',VIRTUAL,32,1,1)]:
        width=1800 if name!='receipt.jpg' else 1000;height=900+len(rows)*120
        image=Image.new('RGB',(width,height),'white');draw=ImageDraw.Draw(image);f=ImageFont.truetype(str(font),size,index=1 if font.suffix=='.ttc' else 0)
        lines=['SmartNF 가상 검증 문서 · 실제 청구 효력 없음','공급업체: 테스트 농장','거래처  품목  수량  단가  세금  합계']
        if name=='receipt.jpg':
            for r in rows:lines.extend([r['item'],f"{r['qty']} 포장   {r['unitPrice']}   {r['tax']}   {r['total']}"])
        else:
            for r in rows:lines.append(f"{r['item']}    {r['qty']} 포장    {r['unitPrice']}    {r['tax']}    {r['total']}")
        lines+=['합계는 수량 × 단가 + 별도 세금입니다.','가상 데이터 · 계좌 및 개인정보 없음']
        for i,line in enumerate(lines):draw.text((45,45+i*78),line,font=f,fill='#142e24')
        if angle:image=image.rotate(angle,expand=False,fillcolor='white')
        image=ImageEnhance.Contrast(image).enhance(contrast);image.save(folder/name)
        cases.append(dict(name=name,title=title,gold=rows,group='HOLDOUT_SYNTHETIC',wrapped=name=='receipt.jpg'))
    canvas=Canvas(str(folder/'multipage.pdf'))
    for name in ['wide.png','low-contrast.png']:
        canvas.drawImage(ImageReader(folder/name),0,0,width=595,height=842,preserveAspectRatio=True,anchor='c');canvas.showPage()
    canvas.save();cases.append(dict(name='multipage.pdf',title='2페이지 스캔 PDF',gold=OTHER+OTHER,group='HOLDOUT_SYNTHETIC'))
    stream=io.StringIO();writer=csv.writer(stream,delimiter='\t');writer.writerow(['거래처','품목','수량','단위','단가','세금','합계'])
    for r in OTHER:writer.writerow([r[k] for k in FIELDS])
    text=stream.getvalue();(folder/'table.txt').write_text(text,encoding='utf-8');cases.append(dict(name='table.txt',title='탭 구분 표',gold=OTHER,group='STRUCTURED_CONTROL'))
    message=EmailMessage();message['Subject']='SmartNF TEST';message.set_content(text);(folder/'mail.eml').write_bytes(message.as_bytes());cases.append(dict(name='mail.eml',title='EML 본문',gold=OTHER,group='STRUCTURED_CONTROL'))
    book=Workbook();sheet=book.active
    for cells in csv.reader(io.StringIO(text),delimiter='\t'):sheet.append(cells)
    book.save(folder/'table.xlsx');cases.append(dict(name='table.xlsx',title='XLSX 표',gold=OTHER,group='STRUCTURED_CONTROL'))
    for name in ['virtual.png','virtual.pdf']:cases.append(dict(name=name,title='문제 재현 '+name,gold=VIRTUAL,group='TUNING_SYNTHETIC'))
    (folder/'manifest.json').write_text(json.dumps(cases,ensure_ascii=False,indent=2),encoding='utf-8')
    return cases

def compact(value):return re.sub(r'\s+','',str(value)).casefold()
def evaluate(module,path,gold,wrapped=False):
    started=time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        local=Path(folder)/path.name;shutil.copyfile(path,local);metadata=module.extract_document(local)
    source=metadata['source'];actual=module.structured_rows(source);elapsed=time.monotonic()-started
    source_lines=source.splitlines();errors=[];ocr_hits=0;parsed_hits=0;names=0
    # Each row is aligned by its nonnumeric product anchor, not by knowing OCR errors.
    occurrences={}
    for index,expected in enumerate(gold):
        anchor=expected['item'].split()[0];matches=[i for i,line in enumerate(source_lines) if compact(anchor) in compact(line)]
        occurrence=occurrences.get(anchor,0);occurrences[anchor]=occurrence+1
        position=matches[occurrence] if occurrence<len(matches) else None
        evidence='' if position is None else source_lines[position]+(' '+source_lines[position+1] if wrapped and position+1<len(source_lines) else '')
        numbers=re.findall(r'(?<![\w.])\d+(?:,\d{3})*(?:\.\d+)?(?![\w.])',evidence)
        numbers=[n.replace(',','') for n in numbers]
        for key in FIELDS:
            if key=='supplier':hit=compact(expected[key]) in compact(source)
            elif key=='item':hit=compact(expected[key]) in compact(evidence);names+=hit
            elif key=='quantityUnit':hit=bool(re.search(r'포\s*장|\bpack\b',evidence,re.I))
            else:hit=expected[key] in numbers
            ocr_hits+=hit
            if not hit:errors.append(dict(row=index+1,field=key,expected=expected[key],stage='OCR_EVIDENCE',actual=evidence))
            got=actual[index].get(key,'') if index<len(actual) else ''
            equal=compact(got)==compact(expected[key]);parsed_hits+=equal
            if not equal:errors.append(dict(row=index+1,field=key,expected=expected[key],stage='LOCAL_STRUCTURED',actual=str(got)))
    return dict(seconds=round(elapsed,3),ocrHits=ocr_hits,fields=len(gold)*len(FIELDS),nameHits=names,names=len(gold),structuredHits=parsed_hits,expectedRows=len(gold),actualRows=len(actual),falseRows=max(0,len(actual)-len(gold)),missingRows=max(0,len(gold)-len(actual)),errors=errors,engines=metadata['engines'])

def matching_benchmark():
    from trade_workflows import product_proposals
    catalog=[dict(id='S-ONE',name='양송이 1kg',supplierName='테스트 농장',pack=1000,unit='g',price=9000,active=True),dict(id='S-TWO',name='후추 100g 병',supplierName='테스트 농장',pack=100,unit='g',price=3000,active=True)]
    cases=[]
    for name,expected,automatic in [('양송이 1kg','S-ONE',True),('양송이 118','S-ONE',False),('양송이 119','S-ONE',False),('후추 100g 병','S-TWO',True),('후추 1008 병','S-TWO',False),('세탁 세제',None,False)]:
        query=row(name,2,3000);result=product_proposals(catalog,[query])[0]
        cases.append(dict(query=query,expected=expected,expectedAuto=automatic,actualAuto=result['autoLink'],candidateIds=[c['id'] for c in result['candidates']]))
    for label,change in [('동명 중복',[*catalog,{**catalog[0],'id':'DUP'}]),('포장 불일치',[{**catalog[0],'pack':500}]),('판매 중지',[{**catalog[0],'active':False}])]:
        query=row('양송이 1kg',2,9000);result=product_proposals(change,[query])[0];cases.append(dict(query=label,expected='S-ONE',expectedAuto=False,actualAuto=result['autoLink'],candidateIds=[c['id'] for c in result['candidates']]))
    auto=[c for c in cases if c['actualAuto']];eligible=[c for c in cases if c['expectedAuto']];candidate=[c for c in cases if c['expected']]
    return dict(scope='SYNTHETIC_QUERIES_NOT_OCR_OR_LIVE_GEMINI',cases=cases,autoLinks=len(auto),correctAuto=sum(c['expectedAuto'] and c['actualAuto']==c['expected'] for c in auto),eligible=len(eligible),candidateHits=sum(c['expected'] in c['candidateIds'] for c in candidate),candidateTotal=len(candidate))

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=ROOT/'review/benchmark287');parser.add_argument('--fixtures',type=Path,default=FIXTURES);parser.add_argument('--generate',action='store_true');args=parser.parse_args()
    folder=args.fixtures;cases=generate(folder) if args.generate or not (folder/'manifest.json').exists() else json.loads((folder/'manifest.json').read_text())
    spec=importlib.util.spec_from_file_location('extractor286',FIXTURES/'document_extract286.py');baseline=importlib.util.module_from_spec(spec);spec.loader.exec_module(baseline)
    args.output.mkdir(parents=True,exist_ok=True);results=[]
    with patch('socket.create_connection',side_effect=AssertionError('Offline benchmark')),patch('socket.socket.connect',side_effect=AssertionError('Offline benchmark')):
        for case in cases:
            path=folder/case['name'];record={k:v for k,v in case.items() if k!='gold'};record['sha256']=hashlib.sha256(path.read_bytes()).hexdigest()
            for name,module in [('before286',baseline),('after287',current)]:
                try:record[name]=evaluate(module,path,case['gold'],case.get('wrapped',False))
                except Exception as exc:record[name]={'error':str(exc)}
            results.append(record);print(case['name'],{k:(v.get('ocrHits'),v.get('seconds')) for k,v in record.items() if k in ('before286','after287')},flush=True)
    matching=matching_benchmark()
    report=dict(matching=matching,scope='SYNTHETIC_OFFLINE_LOCAL_ONLY',date='2026-11-20',python=sys.version.split()[0],ocrLanguage=current.settings(),baselineSha256=hashlib.sha256((FIXTURES/'document_extract286.py').read_bytes()).hexdigest(),cases=results)
    (args.output/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    errors=[];lines=['# SmartNF 문서 비교 검증 287','', '2026-11-20 · 모두 가상 문서 · 외부 연결 차단 · 실제 Gemini 호출 없음','', '원문행 재현율은 정답 필드의 글자·숫자가 해당 품목 행에서 발견된 비율입니다. JSON 추출 정확도가 아닙니다. 구조화 일치율은 실제 로컬 structured_rows 결과와 정답 7필드(공급업체·품목·수량·단위·단가·세금·합계)를 행 순서대로 비교합니다. 빠진 행은 오답으로 셉니다.','', '| 문서 | 구분 | 원문행 재현 전→후 | 상품명 전→후 | 로컬 구조화 전→후 | 시간(초) 전→후 |','|---|---|---:|---:|---:|---:|']
    for record in results:
        a=record['before286'];b=record['after287']
        if 'error' in a or 'error' in b:lines.append(f"| {record['name']} | 오류 | {a.get('error','')} | {b.get('error','')} | | |");continue
        pct=lambda x,key:round(x[key]*100/x['fields'],1)
        lines.append(f"| {record['name']} | {record['group']} | {pct(a,'ocrHits')}% → {pct(b,'ocrHits')}% | {a['nameHits']}/{a['names']} → {b['nameHits']}/{b['names']} | {pct(a,'structuredHits')}% → {pct(b,'structuredHits')}% | {a['seconds']} → {b['seconds']} |")
        for stage in ['before286','after287']:
            for error in record[stage]['errors']:errors.append(dict(file=record['name'],version=stage,**error))
    lines+=['',f"카탈로그 연결 별도 시험: 합성 질의 {len(matching['cases'])}건, 자동 연결 {matching['autoLinks']}건 중 올바른 연결 {matching['correctAuto']}건, 자동 연결 대상 {matching['eligible']}건, 정답 후보 포함 {matching['candidateHits']}/{matching['candidateTotal']}건. OCR·실제 Gemini 결과의 연결 정확도가 아니며, 모호한 경우 자동 연결을 막는 시험입니다."]
    lines+=['','- TUNING은 기존 오류 재현 문서이며 튜닝에 사용했습니다. HOLDOUT은 다른 레이아웃의 합성 문서입니다. 실제 거래 문서 일반화 성능을 의미하지 않습니다.','- PDF 전체 해상도는 기존 2000픽셀을 유지하고, 의심되는 단위 토큰만 이미지에서 영어 OCR로 재판독합니다. 해상도 일괄 증가는 다른 양식의 인식을 떨어뜨려 채택하지 않았습니다. 재판독 전후 글자는 원본 메타데이터에 보관합니다. 숫자를 문자열 규칙으로 강제 치환하지 않습니다.','- 일반 스캔 양식의 구조화는 Gemini 단계에 의존합니다. 이 표의 로컬 구조화 실패율을 Gemini 정확도로 해석하면 안 됩니다. 실제 Gemini 품목·금액 정확도, 실문서 평가, 기울기가 큰 사진, 손글씨, Windows 시각 검증은 미측정입니다.','- 시간은 같은 환경의 단일 실행이며 순서·캐시 영향을 받습니다. 속도 보장값이 아닙니다. 필드별 오답은 errors.csv 및 results.json에 있습니다.','', '재실행: `python tools/business/benchmark_documents.py --output review/benchmark287`','합성 양식 재생성: 위 명령에 `--generate` 추가. 한국어 글꼴은 SMARTNF_BENCHMARK_FONT로 지정할 수 있습니다.']
    (args.output/'SMARTNF_DOCUMENT_BENCHMARK_287.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    with (args.output/'errors.csv').open('w',encoding='utf-8-sig',newline='') as output:
        writer=csv.DictWriter(output,fieldnames=['file','version','row','field','expected','stage','actual']);writer.writeheader();writer.writerows(errors)
    return 1 if any('error' in r[s] for r in results for s in ('before286','after287')) else 0
if __name__=='__main__':raise SystemExit(main())
