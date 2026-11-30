"""Offline comparison against frozen 287, using the same ten synthetic documents.
Run: python tools/business/benchmark_units288.py --output review/benchmark288
"""
import argparse
import csv
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
from unittest.mock import patch
import benchmark_documents as benchmark
import document_extract as current

ROOT=Path(__file__).resolve().parents[2]
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=ROOT/'review/benchmark288');args=parser.parse_args();args.output.mkdir(parents=True,exist_ok=True)
    frozen=ROOT/'tests/fixtures/document288/document_extract287.py';spec=importlib.util.spec_from_file_location('extractor287',frozen);before=importlib.util.module_from_spec(spec);spec.loader.exec_module(before)
    manifest=json.loads((benchmark.FIXTURES/'manifest.json').read_text());results=[];errors=[]
    with patch('socket.create_connection',side_effect=AssertionError('Offline benchmark')),patch('socket.socket.connect',side_effect=AssertionError('Offline benchmark')):
        for case in manifest:
            path=benchmark.FIXTURES/case['name'];result=dict(name=case['name'],group='SYNTHETIC_REGRESSION',sha256=hashlib.sha256(path.read_bytes()).hexdigest())
            for version,module in [('before287',before),('after288',current)]:
                result[version]=benchmark.evaluate(module,path,case['gold'],case.get('wrapped',False))
                errors.extend(dict(file=case['name'],version=version,**error) for error in result[version]['errors'])
            results.append(result);print(case['name'],result['before287']['ocrHits'],result['after288']['ocrHits'],flush=True)
    report=dict(scope='SYNTHETIC_OFFLINE_LOCAL_OCR_ONLY',date='2026-11-20',python=sys.version.split()[0],language=current.settings(),baselineSha256=hashlib.sha256(frozen.read_bytes()).hexdigest(),cases=results)
    (args.output/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    with (args.output/'errors.csv').open('w',encoding='utf-8-sig',newline='') as output:
        writer=csv.DictWriter(output,fieldnames=['file','version','row','field','expected','stage','actual']);writer.writeheader();writer.writerows(errors)
    lines=['# SmartNF 288 · 기존 OCR 단위 오류 재검증','','2026-11-20 · 가상 문서10건 · 실제 Gemini 통신 없음','', '287에서 남은 PNG의 후추1008 오독을 재현했다. 원본 크기의 영어OCR는100g를 읽었지만, 일괄3배확대+줄모드OCR는100¢g로 읽어 기존 재판독이 반영되지 않았다. 288은 원본 크기·줄모드와 확대·단어모드의 판독 일치를 요구하며 불일치는 세 번째 판독으로 대조한다. 두 번 이상 같은 실제 단위가 반환돼야 변경하고, 판독이 갈리면 원래 글자와 후보를 보존해 경고한다. 제품명 사전이나118/1008 문자열 치환을 사용하지 않는다.','', '| 문서 | 상품명 일치 287→288 | 원문행 정답 필드 재현 287→288 | 시간(초) 287→288 |','|---|---:|---:|---:|']
    for record in results:
        a,b=record['before287'],record['after288'];lines.append(f"| {record['name']} | {a['nameHits']}/{a['names']} → {b['nameHits']}/{b['names']} | {a['ocrHits']}/{a['fields']} → {b['ocrHits']}/{b['fields']} | {a['seconds']} → {b['seconds']} |")
    lines+=['','원문행 재현은 정답 글자/숫자가 해당 상품 근거행에서 발견되는 비율이며 Gemini의 구조화 추출 정확도가 아니다. 로컬 구조화 필드·누락/추가 행 및 전체 오답은 results.json/errors.csv에 보관한다. 10문서 모두 보완 중 반복 확인한 회귀 자료로, 독립적인 미사용 평가 세트나 실문서 평가가 아니다. 다른 합성 양식에도 오류가 남는다. 모든 문서의 OCR 무오류를 보장하지 않는다.','', '재판독은6토큰·8초/페이지로 제한한다. 동의한 원문만 Gemini로 전송하는 기존 설정, 상품명/포장 단위/금액/근거/검수 확인을 검사하는 최종 승인 절차를 유지한다. 수정된 단위도 원본과 대조해야 하며 실제API·Windows화면·실제 거래문서의 최종 정확도는 미측정이다.','', '재실행: `python tools/business/benchmark_units288.py --output review/benchmark288`']
    (args.output/'SMARTNF_OCR_288_REPORT.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    return 0
if __name__=='__main__':raise SystemExit(main())
