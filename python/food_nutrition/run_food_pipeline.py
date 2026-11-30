"""One offline run: candidates, review queue, reference review and audit report."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

from build_recipe_candidates import ROOT, build as candidates
from build_ingredient_review import build as review
from review_reference_codes import build as reference_review

def save(path,value):path.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')

def run(recipes_path,summary_path,catalog_path,out_root):
    output=out_root/('food_pipeline_'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S_%fZ'))
    output.mkdir(parents=True,exist_ok=False)
    save(output/'pipeline_summary.json',{'status':'INCOMPLETE','approved_for_calculation':False})
    candidate_dir,ca=candidates(recipes_path,summary_path,catalog_path,output)
    review_dir,ra=review(candidate_dir,output)
    reference_dir,ref=reference_review(review_dir,catalog_path,output)
    original={str(r['recipe_id']):r for r in json.loads(recipes_path.read_text(encoding='utf-8'))}
    rows=[json.loads(x) for x in (candidate_dir/'ingredient_candidates.jsonl').read_text(encoding='utf-8').splitlines()]
    seen=set(); covered={}; reasons=Counter()
    for row in rows:
        rid=str(row['recipe_id']);start,end=row['source_span'];raw=original[rid]['ingredients_raw']
        if not 0<=start<end<=len(raw) or raw[start:end]!=row['raw']:raise ValueError('SOURCE_SPAN_MISMATCH')
        identity=(rid,start,end)
        if identity in seen:raise ValueError('DUPLICATE_SOURCE_SPAN')
        seen.add(identity)
        coverage=covered.setdefault(rid,[False]*len(raw))
        if any(coverage[start:end]):raise ValueError('OVERLAPPING_SOURCE_SPAN')
        coverage[start:end]=[True]*(end-start)
        reasons.update(row['review_reasons'])
        if row.get('approved_for_calculation') is not False:raise ValueError('UNEXPECTED_APPROVAL')
    # Only observed structural separators may be excluded; no ingredient text is dropped.
    import re
    for rid,recipe in original.items():
        raw=recipe.get('ingredients_raw') or ''
        coverage=covered.get(rid,[False]*len(raw))
        remaining=''.join(c for i,c in enumerate(raw) if not coverage[i])
        remaining=re.sub(r'<br\s*/?>','',remaining,flags=re.I)
        if re.sub(r'[\s,，;●•-]','',remaining):raise ValueError('UNACCOUNTED_SOURCE_TEXT')
    catalog=[json.loads(line) for line in catalog_path.read_text(encoding='utf-8').splitlines() if line.strip()]
    nutrient_counts={}
    for food in catalog:
        for nutrient,item in food.get('nutrients',{}).items():
            nutrient_counts.setdefault(nutrient,Counter())[item.get('status','unknown')]+=1
    save(output/'nutrient_data_readiness.json',{'catalog_rows':len(catalog),
        'by_source_status':{k:dict(v) for k,v in nutrient_counts.items()},
        'note':'Source numeric values are not proof of direct measurement. Missing/trace values must not be converted to zero.'})
    files={str(p.relative_to(output)):hashlib.sha256(p.read_bytes()).hexdigest()
           for p in output.rglob('*') if p.is_file() and p.name!='pipeline_summary.json'}
    audit={'status':'COMPLETED','schema_version':'0.1','recipes':ca['recipes'],
           'catalog_rows':ca['catalog_rows'],'candidate_counts':ca['counts'],
           'review_groups':ra['review_groups'],'review_group_counts':ra['group_counts'],
           'reviewed_reference_name_occurrences':ref['reviewed_reference_name_occurrences'],
           'reviewed_by_name':ref['reviewed_by_name'],'review_reason_counts':dict(reasons),
           'source_span_errors':0,'unaccounted_source_text':0,'confirmed_recipe_codes':0,
           'approved_for_calculation':False,'network_calls':0,'database_writes':0,
           'input_sha256':ca['input_sha256'],'output_sha256':files,
           'folders':{'candidates':candidate_dir.name,'review':review_dir.name,'reference_review':reference_dir.name}}
    report=f'''# SmartNF 食材 데이터 처리 결과

- 레시피: {ca['recipes']:,}개 / 식재료 기준: {ca['catalog_rows']:,}개
- 재료 구간 후보: {ca['counts']['ingredient_candidate']:,}개
- 코드 후보가 있는 구간: {ca['counts']['segments_with_code_candidates']:,}개
- 검토 묶음: {ra['review_groups']:,}개
- 일반 식품명과 기준 코드 대응 검토: {ref['reviewed_reference_name_occurrences']:,}개 구간
- 재료 공란 레시피: {ca['counts'].get('recipes_missing_ingredients',0)}개
- 원문 위치 불일치 및 미처리 원문 문자: 0

## 결과 파일

- `{candidate_dir.name}/ingredient_candidates.jsonl`: 원문 위치, 재료명/수량/코드 후보
- `{review_dir.name}/review_table.csv`: 엑셀에서 열 수 있는 검토표
- `{review_dir.name}/review_queue.jsonl`: 검토 묶음과 원문 연결
- `{reference_dir.name}/reference_code_review.jsonl`: 일반 기준 명칭 대응 및 보류 이유
- `pipeline_summary.json`: 전체 집계, 입력·출력 해시와 완료 상태
- `nutrient_data_readiness.json`: 식재료 영양 항목별 원본 상태(숫자/결측/미량 등) 집계

## 결과의 범위

모든 후보는 검토 자료입니다. 일반 기준 코드의 명칭 대응 검토는 실제 제품 성분, 조리 후 영양값 또는 개인 질환 적합성을 확정하지 않습니다.
불명확한 부위·상태·복합 원문·범위·가정 단위는 사유와 원문을 남깁니다. 상태가 없는 입력을 생것으로 자동 선택하지 않습니다.
개수·컵·큰술의 g 환산, 레시피 영양 계산, API 호출, DB 저장, 화면 변경은 하지 않습니다.
재료 공란과 조리 단계·기준 분량의 결측은 기존 원본에 유지됩니다.
미검토 영양값의 결측·미량은 0으로 바꾸지 않습니다.
재료 구간 수가 증가한 것은 구조적 경계 분리 결과이며 식품 종류 수나 정확도 점수가 아닙니다.
'''
    (output/'REPORT.md').write_text(report.replace('食材','식재료'),encoding='utf-8')
    audit['output_sha256']['REPORT.md']=hashlib.sha256((output/'REPORT.md').read_bytes()).hexdigest()
    save(output/'pipeline_summary.json',audit)
    return output,audit

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--recipe-run',default='20261023_110150_7e9cd95d')
    p.add_argument('--nutrition-run',default='20261023_101809_b4b850f8')
    a=p.parse_args()
    if any(Path(v).name!=v or v in {'.','..'} for v in (a.recipe_run,a.nutrition_run)):p.error('실행 폴더명만 입력하세요.')
    data=ROOT/'python/food_nutrition/data';recipes=data/'raw/recipes'/a.recipe_run
    try:out,audit=run(recipes/'recipes.json',recipes/'summary.json',data/'inspected'/a.nutrition_run/'rda_10_4.jsonl',data/'inspected')
    except (OSError,ValueError,KeyError,TypeError) as error:
        print('통합 처리 중단:',type(error).__name__,'/ 미완료 폴더는 완료 결과로 사용하지 마세요.');raise SystemExit(1)
    print('통합 처리 완료: 레시피',audit['recipes'],'/ 식재료 기준',audit['catalog_rows'])
    print(json.dumps(audit['candidate_counts'],ensure_ascii=False))
    print('검토 묶음:',audit['review_groups'],json.dumps(audit['review_group_counts'],ensure_ascii=False))
    print('일반 기준 명칭 대응:',audit['reviewed_reference_name_occurrences'])
    print('원문 대조 통과 / API·DB·영양 계산 없음')
    print('전체 결과 폴더:',out)

if __name__=='__main__':main()
