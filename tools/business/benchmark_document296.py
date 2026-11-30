"""Offline 295→296 comparison of frozen, previously seen synthetic documents."""
import argparse
import csv
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import time
from unittest.mock import patch

import document_extract as current
import document_review as review
from benchmark_document289 import FIX,metrics

ROOT=Path(__file__).resolve().parents[2]


def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module


def evaluate(extractor,reviewer,path,case):
    start=time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        local=Path(folder)/path.name;shutil.copyfile(path,local)
        with patch.dict(sys.modules,document_extract=extractor,document_review=reviewer):
            metadata=extractor.extract_document(local)
            rows=reviewer.local_rows(metadata) if hasattr(reviewer,'local_rows') else extractor.structured_rows(metadata['source']) or reviewer.layout_rows(metadata)
            totals=reviewer.declared_totals(metadata['source'],metadata.get('lines'))
            money=reviewer.assess(rows,metadata['source'],metadata)
    result=metrics(rows,case['gold'])
    result.update(rows=len(rows),seconds=round(time.monotonic()-start,3),summaryHits=sum(any(r['kind']==key and r['amount']==value for r in totals) for key,value in case['totals'].items()),summaryFields=len(case['totals']),summaryErrors=[{'kind':key,'expected':value,'readings':[r['amount'] for r in totals if r['kind']==key]} for key,value in case['totals'].items() if not any(r['kind']==key and r['amount']==value for r in totals)],gate=money['state'],gateIssues=money['issues'],source=metadata['source'])
    return result


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    frozen=ROOT/'tests/fixtures/document296';baseline=load('extract295',frozen/'document_extract295.py');baseline_review=load('review295',frozen/'document_review295.py')
    records=[]
    with patch('socket.create_connection',side_effect=AssertionError('Offline benchmark')),patch('socket.socket.connect',side_effect=AssertionError('Offline benchmark')):
        for case in json.loads((FIX/'manifest.json').read_text()):
            path=FIX/case['name'];digest=hashlib.sha256(path.read_bytes()).hexdigest()
            before=evaluate(baseline,baseline_review,path,case);after=evaluate(current,review,path,case)
            assert hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Fixture bytes changed'
            assert after['matches']>=before['matches'] and after['extra']<=before['extra'],'Field or extra-row regression'
            if case.get('expectGate'):
                assert after['gate']=='REVIEW' and any('여러 페이지' in issue for issue in after['gateIssues']),'Separate-invoice gate missing'
            records.append(dict(name=case['name'],group='PREVIOUSLY_SEEN_SYNTHETIC_DEVELOPMENT',sha256=digest,before295=before,after296=after))
            print(case['name'],f"{before['matches']}/{before['fields']} → {after['matches']}/{after['fields']}",flush=True)
    output=io.StringIO();writer=csv.DictWriter(output,fieldnames=['case','stage','row','field','expected','actual']);writer.writeheader()
    report=['# SmartNF 296 · 문서 인식 전후 비교','',
        '기존 합성문서 6건을 사용한 개발·회귀 비교입니다. 독립 실거래문서 평가나 Gemini 정확도 측정이 아닙니다. 외부 API 요청은 0회이며 원본 파일은 변경하지 않았습니다. 숫자·세금·통화를 산술로 보정하지 않습니다.','',
        '| 문서 | 295 품목 필드 일치 | 296 품목 필드 일치 | 295→296 품목 수 | 295→296 집계 일치 | 296 검수 상태 |',
        '| --- | ---: | ---: | ---: | ---: | --- |']
    for record in records:
        a,b=record['before295'],record['after296'];report.append(f"| {record['name']} | {a['matches']}/{a['fields']} | {b['matches']}/{b['fields']} | {a['rows']}→{b['rows']} | {a['summaryHits']}/{a['summaryFields']}→{b['summaryHits']}/{b['summaryFields']} | {b['gate']} |")
        for stage in ('before295','after296'):
            for error in record[stage]['errors']:writer.writerow(dict(case=record['name'],stage=stage,**error))
    report+=['','품목 필드는 공급업체·품목명·수량·수량단위·단가·별도세금·행합계의 7개를 대조합니다. 집계 일치는 원문에서 읽은 공급가액·세금·배송비·총청구액의 4개를 별도로 대조합니다. 한 문서의 여러 페이지에 최종 합계가 반복되면 별개 명세서 혼입 가능성으로 검수 상태를 유지합니다.','',
        '## 남은 오류','',
        '아래는 수정 후에도 정답과 일치하지 않은 필드입니다. 원문 대조 없이 0이나 계산값으로 채우지 않습니다.','']
    remaining=sum(len(record['after296']['errors']) for record in records)
    if not remaining:report.append('- 이 6개 합성문서의 대조 대상 품목 필드는 모두 일치했습니다. 집계 금액과 실문서 정확도는 별도입니다.')
    for record in records:
        for error in record['after296']['errors']:report.append(f"- {record['name']} · 품목{error['row']} · {error['field']} · 예상 {error['expected']} / 추출 {error['actual'] or '미확인'}")
    report+=['','### 남은 집계 판독','']
    if not any(record['after296']['summaryErrors'] for record in records):report.append('- 이 6개 합성문서의 대조 대상 집계 24개는 모두 일치했습니다. 별개 명세서가 묶인 PDF의 검수 보류는 유지합니다.')
    for record in records:
        for error in record['after296']['summaryErrors']:report.append(f"- {record['name']} · {error['kind']} · 예상 {error['expected']} / 판독 {', '.join(value or '미확인' for value in error['readings']) or '미검출'}")
    report+=['','새 양식·실문서에서 판독이 불확실하면 원문 확인과 검수가 필요합니다. 이 비교의 필드 일치율을 모든 문서의 무오류 성능으로 확대하지 않습니다.','',
        '기술 참고: [Tesseract 공식 품질 개선 문서](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html). 제한된 기울기·대비 전처리와 물리적 격자선 제거, 명시적 표 머리글 확인을 사용합니다.']
    args.output.mkdir(parents=True,exist_ok=True)
    data=dict(scope='PREVIOUSLY_SEEN_SYNTHETIC_LOCAL_OCR_ONLY',nativeVisionMeasured=False,apiRequests=0,fixtureBytesUnchanged=True,baselineSha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in frozen.glob('*295.py')},currentSha256={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(current.__file__),Path(review.__file__),ROOT/'tools/business/document_local_ocr.py']},cases=records)
    (args.output/'results.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (args.output/'field-errors.csv').write_text(output.getvalue(),encoding='utf-8-sig')
    (args.output/'REPORT.md').write_text('\n'.join(report)+'\n',encoding='utf-8')
    return 0


if __name__=='__main__':raise SystemExit(main())
