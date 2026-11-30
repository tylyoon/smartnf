"""Offline 292→293 regression on fixed synthetic invoices; no API or real documents."""
import argparse
import csv
import hashlib
import importlib.util
import io
import json
from pathlib import Path
from unittest.mock import patch
import document_extract as current
from benchmark_document289 import evaluate,FIX


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    frozen=Path(__file__).resolve().parents[2]/'tests/fixtures/document293/document_extract292.py'
    spec=importlib.util.spec_from_file_location('extract292',frozen);baseline=importlib.util.module_from_spec(spec);spec.loader.exec_module(baseline)
    cases=json.loads((FIX/'manifest.json').read_text());records=[]
    with patch('socket.create_connection',side_effect=AssertionError('Offline benchmark')),patch('socket.socket.connect',side_effect=AssertionError('Offline benchmark')):
        for case in cases:
            path=FIX/case['name'];before,_,_=evaluate(baseline,path,case,True);after,metadata,_=evaluate(current,path,case,True)
            group='DEVELOPMENT_GRID' if case['name']=='new-grid.png' else 'PREVIOUSLY_SEEN_SYNTHETIC_REGRESSION'
            record=dict(name=case['name'],group=group,sha256=hashlib.sha256(path.read_bytes()).hexdigest(),before292=before,after293=after,recoveredLines=sum('ocrTableRecovery' in line for line in metadata['lines']))
            records.append(record);print(case['name'],str(before['matches'])+'/'+str(before['fields']),'→',str(after['matches'])+'/'+str(after['fields']),flush=True)
    report=dict(scope='SYNTHETIC_LOCAL_OCR_ONLY',nativeVisionMeasured=False,apiRequests=0,baselineSha256=hashlib.sha256(frozen.read_bytes()).hexdigest(),currentSha256=hashlib.sha256(Path(current.__file__).read_bytes()).hexdigest(),cases=records)
    args.output.mkdir(parents=True,exist_ok=True);(args.output/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    output=io.StringIO();writer=csv.DictWriter(output,fieldnames=['case','stage','row','field','expected','actual']);writer.writeheader()
    lines=['# SmartNF 293 · 로컬 OCR 비교','', '고정된 합성문서6건의 292→293 비교입니다. 격자표 new-grid.png는 이번 개발에 사용한 회귀 사례이며, 독립 실문서 평가나 실제 Gemini 정확도를 뜻하지 않습니다. API 요청0회.','', '| 문서 | 이전 필드 일치 | 수정 후 필드 일치 | 이전/수정 후 집계 일치 |','|---|---:|---:|---:|']
    for row in records:
        a,b=row['before292'],row['after293'];lines.append(f"| {row['name']} | {a['matches']}/{a['fields']} | {b['matches']}/{b['fields']} | {a['summaryHits']}/{a['summaryFields']} → {b['summaryHits']}/{b['summaryFields']} |")
        for stage in ('before292','after293'):
            for error in row[stage]['errors']:writer.writerow(dict(case=row['name'],stage=stage,**error))
    lines+=['','격자표 전체가 기본 OCR에서 빠졌고, 원래 판독 단어가 표 영역에 없는 경우에만 최대1회/5초의 영역 판독을 추가합니다. 읽을 수 있는 명시적 머리글이 있어야 하며 일부만 읽힌 표는 덮어쓰지 않습니다. 규격 오독은 기존 이미지 재판독의 두 판독 이상 일치 조건을 유지합니다.','', '새 양식과 실제 거래문서의 일부 오독은 남습니다. 집계·단위 불확실성은 원본 대조 대상으로 유지하며, 성능 수치를 전체 무오류 보장으로 사용하지 않습니다. 두 페이지 PDF는 별개 청구서2장을 묶은 반례여서 품목합계와 단일집계가 맞지 않는 경고가 필요합니다.']
    (args.output/'field-errors.csv').write_text(output.getvalue(),encoding='utf-8-sig');(args.output/'REPORT.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    return 0


if __name__=='__main__':raise SystemExit(main())
