"""Offline source-code review for explicit, simple ingredient descriptions only."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parents[2]
# Manually compared against the provided RDA 10.4 catalog. These identify
# generic reference entries, not the actual branded product or recipe nutrition.
RULES={
 '참기름':('N0200000009a','참기름'),
 '고춧가루':('R0070000005a','고춧가루'),
 '올리브오일':('N0170000009a','올리브유'),
 '올리브유':('N0170000009a','올리브유'),
 '들기름':('N0030000009a','들기름'),
 '고추기름':('N0270000009a','고추기름'),
 '굴소스':('R0080000009a','굴 소스'),
 '토마토케첩':('R0380010009a','토마토 케첩'),
}

def simple_raw(name, raw):
    text=re.sub(r'\s+','',raw)
    # Only one ingredient and one explicit g value; household measures,
    # headers, composite strings and approximate quantities stay pending.
    return bool(re.fullmatch(re.escape(name)+r'(?:\d+(?:\.\d+)?g|\(\d+(?:\.\d+)?g\))',text))

def check(group, occurrence, catalog):
    name=group['name_candidate']
    if name not in RULES: return None,'OUTSIDE_FIRST_REVIEW_SCOPE'
    code, expected_name=RULES[name]
    if catalog.get(code)!=expected_name: raise ValueError('CATALOG_CODE_NAME_CHANGED')
    if group.get('descriptor_candidates') or group.get('preparation_candidate'):
        return None,'DESCRIPTOR_OR_PREPARATION_REVIEW'
    if not simple_raw(name,occurrence['raw']):return None,'RAW_QUANTITY_OR_COMPOSITE_REVIEW'
    candidates=group['food_code_matching']['candidates']
    if group['food_code_matching']['total']!=1 or len(candidates)!=1:
        return None,'CANDIDATE_NOT_UNIQUE'
    if candidates[0]['source_code']!=code or candidates[0]['name']!=expected_name:
        return None,'CANDIDATE_REFERENCE_MISMATCH'
    return {'source_code':code,'name':expected_name},'GENERIC_REFERENCE_NAME_REVIEWED'

def build(review_dir,catalog_path,out_root):
    queue=review_dir/'review_queue.jsonl'
    groups=[json.loads(x) for x in queue.read_text(encoding='utf-8').splitlines() if x.strip()]
    summary=json.loads((review_dir/'summary.json').read_text(encoding='utf-8'))
    if len(groups)!=summary['review_groups'] or sum(len(g['occurrences']) for g in groups)!=summary['ingredient_occurrences']:
        raise ValueError('REVIEW_COUNTS_MISMATCH')
    if len({g['review_id'] for g in groups})!=len(groups):raise ValueError('DUPLICATE_REVIEW_ID')
    rows=[json.loads(x) for x in catalog_path.read_text(encoding='utf-8').splitlines() if x.strip()]
    catalog={r['source_code']:r['name'] for r in rows}
    if len(rows)!=len(catalog):raise ValueError('DUPLICATE_CATALOG_CODE')
    for code,name in RULES.values():
        if catalog.get(code)!=name:raise ValueError('CATALOG_CODE_NAME_CHANGED')
    output=out_root/('reference_review_'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S_%fZ'))
    output.mkdir(parents=True,exist_ok=False)
    counts=Counter(); reviewed=Counter()
    with (output/'reference_code_review.jsonl').open('w',encoding='utf-8') as f:
        for g in groups:
            for occurrence in g['occurrences']:
                reference,reason=check(g,occurrence,catalog)
                counts[reason]+=1
                if reference:reviewed[g['name_candidate']]+=1
                record={'review_id':g['review_id'],**occurrence,'reviewed_reference_code':reference,
                    'reason':reason,'review_scope':'generic_reference_name_only',
                    'actual_product_verified':False,'approved_for_calculation':False,'confirmed_recipe_code':None}
                f.write(json.dumps(record,ensure_ascii=False)+'\n')
    audit={'schema_version':'0.1','rule_version':'2026-10-23.reference.1',
        'ingredient_occurrences':summary['ingredient_occurrences'],'reviewed_reference_name_occurrences':sum(reviewed.values()),
        'reviewed_by_name':dict(reviewed),'reason_counts':dict(counts),'confirmed_recipe_codes':0,
        'approved_for_calculation':False,'review_input_sha256':hashlib.sha256(queue.read_bytes()).hexdigest(),
        'catalog_sha256':hashlib.sha256(catalog_path.read_bytes()).hexdigest(),
        'limits':['Generic food-name and reference-code correspondence only.',
        'Brand, actual product composition, serving basis and cooking changes remain unverified.',
        'No automatic modification of recipe mappings, database, pages or nutrition calculation.']}
    (output/'summary.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
    return output,audit

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--review-run',required=True);p.add_argument('--nutrition-run',required=True)
    a=p.parse_args()
    if any(Path(v).name!=v or v in {'.','..'} for v in (a.review_run,a.nutrition_run)):p.error('폴더명만 입력하세요.')
    base=ROOT/'python/food_nutrition/data/inspected'
    try:output,audit=build(base/a.review_run,base/a.nutrition_run/'rda_10_4.jsonl',base)
    except (OSError,ValueError,KeyError,TypeError) as error:
        print('입력 확인 필요:',type(error).__name__);raise SystemExit(1)
    print('전체 재료 구간:',audit['ingredient_occurrences'])
    print('일반 식품명-기준 코드 대응 검토:',audit['reviewed_reference_name_occurrences'])
    print(json.dumps(audit['reviewed_by_name'],ensure_ascii=False))
    print('결과 폴더:',output)
    print('실제 제품·레시피 코드 확정 및 영양 계산 없음 / 원본 유지')

if __name__=='__main__':main()
