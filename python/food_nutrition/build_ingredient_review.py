"""Build offline ingredient review tables. Never approves food-code mappings."""
import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

def key_for(row):
    # Keep all descriptors, preparation and uncertainty in the grouping key.
    # Similar names are not merged, and a review decision is not reusable by name alone.
    return json.dumps({k:row.get(k) for k in (
        'name_candidate','descriptor_candidates','part_candidates','state_candidates',
        'preparation_candidate','review_reasons','food_code_matching')},
        ensure_ascii=False,sort_keys=True)

def review_flags(row):
    flags=[]
    matching=row['food_code_matching']
    if matching['total']==0: flags.append('NO_CODE_CANDIDATE')
    elif matching['total']==1: flags.append('SINGLE_CANDIDATE_STILL_UNCONFIRMED')
    else: flags.append('MULTIPLE_CODE_CANDIDATES')
    if matching.get('truncated'): flags.append('CANDIDATE_LIST_TRUNCATED')
    if not row.get('state_candidates'): flags.append('COOKING_STATE_NOT_EXPLICIT')
    if row.get('descriptor_candidates'): flags.append('DESCRIPTOR_REVIEW')
    flags.extend(r for r in row.get('review_reasons',[]) if r not in {
        'CODE_AND_INGREDIENT_IDENTITY_REVIEW','SEGMENT_COMPLETENESS_REVIEW'})
    return flags

def safe_cell(value):
    text=str(value)
    # CSV is for viewing in spreadsheet apps, not for import of approved decisions.
    return "'"+text if text.lstrip().startswith(('=','+','-','@')) else text

def build(run_dir, out_root):
    source=run_dir/'ingredient_candidates.jsonl'
    summary=json.loads((run_dir/'summary.json').read_text(encoding='utf-8'))
    if summary.get('schema_version')!='0.2': raise ValueError('VERSION_02_CANDIDATES_REQUIRED')
    rows=[json.loads(line) for line in source.read_text(encoding='utf-8').splitlines() if line.strip()]
    expected=summary['counts']
    if len(rows)!=expected.get('ingredient_candidate',0)+expected.get('heading',0): raise ValueError('ROW_COUNT_MISMATCH')
    groups={}
    seen=set()
    for row in rows:
        if row.get('approved_for_calculation') is not False: raise ValueError('UNEXPECTED_APPROVAL_STATE')
        identity=(str(row['recipe_id']),tuple(row['source_span']))
        if identity in seen: raise ValueError('DUPLICATE_SOURCE_SPAN')
        seen.add(identity)
        if row['kind']=='heading': continue
        matching=row.get('food_code_matching')
        if not matching or matching.get('confirmed_code') is not None: raise ValueError('UNEXPECTED_CODE_STATE')
        if matching['total']<len(matching['candidates']): raise ValueError('INVALID_CANDIDATE_COUNT')
        key=key_for(row)
        if key not in groups:
            groups[key]={'review_id':hashlib.sha256(key.encode()).hexdigest(),
                         'name_candidate':row['name_candidate'],
                         'descriptor_candidates':row.get('descriptor_candidates',[]),
                         'part_candidates':row.get('part_candidates',[]),
                         'state_candidates':row.get('state_candidates',[]),
                         'preparation_candidate':row.get('preparation_candidate'),
                         'review_flags':review_flags(row),'food_code_matching':matching,
                         'occurrences':[], 'review_status':'PENDING', 'confirmed_code':None,
                         'approved_for_calculation':False}
        groups[key]['occurrences'].append({k:row[k] for k in ('recipe_id','recipe_name','source_span','raw','quantities')})
    records=sorted(groups.values(),key=lambda r:(-len(r['occurrences']),r['review_id']))
    output=out_root/('ingredient_review_'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S_%fZ'))
    output.mkdir(parents=True,exist_ok=False)
    with (output/'review_queue.jsonl').open('w',encoding='utf-8') as f:
        for record in records: f.write(json.dumps(record,ensure_ascii=False)+'\n')
    columns=['review_id','name_candidate','descriptors','part','state','preparation','occurrence_count',
             'candidate_count','candidate_names_and_codes','review_flags','example_recipe','example_raw',
             'review_status','confirmed_code']
    with (output/'review_table.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f);writer.writerow(columns)
        for r in records:
            example=r['occurrences'][0]
            writer.writerow([safe_cell(v) for v in [r['review_id'],r['name_candidate'],
                ' / '.join(r['descriptor_candidates']),' / '.join(r['part_candidates']),
                ' / '.join(r['state_candidates']),r['preparation_candidate'] or '',len(r['occurrences']),
                r['food_code_matching']['total'],
                ' | '.join(c['source_code']+': '+c['name'] for c in r['food_code_matching']['candidates']),
                ' / '.join(r['review_flags']),example['recipe_name'],example['raw'],'PENDING','']])
    counts=Counter()
    for r in records:
        total=r['food_code_matching']['total']
        counts['no_candidate' if total==0 else 'single_candidate_unconfirmed' if total==1 else 'multiple_candidates']+=1
    audit={'schema_version':'0.1','source_schema_version':'0.2','source_rows':len(rows),
           'ingredient_occurrences':sum(len(r['occurrences']) for r in records),'review_groups':len(records),
           'group_counts':dict(counts),'confirmed_codes':0,'approved_for_calculation':False,
           'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),
           'limits':['Grouping includes source descriptors, preparation and uncertainty.',
                     'One candidate does not mean verified identity or cooking state.',
                     'CSV is a viewing aid; edits are not imported or executed.',
                     'Code decisions require per-occurrence review; no global name-only approval.']}
    (output/'summary.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
    return output,audit

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate-run',required=True)
    args=parser.parse_args()
    if Path(args.candidate_run).name!=args.candidate_run or args.candidate_run in {'.','..'}: parser.error('결과 폴더명만 입력하세요.')
    base=ROOT/'python/food_nutrition/data/inspected'
    try: output,audit=build(base/args.candidate_run,base)
    except (OSError,ValueError,KeyError,TypeError) as error:
        print('입력 확인 필요:',type(error).__name__);raise SystemExit(1)
    print(f"재료 구간 {audit['ingredient_occurrences']} / 검토 묶음 {audit['review_groups']}")
    print(json.dumps(audit['group_counts'],ensure_ascii=False))
    print('결과 폴더:',output)
    print('검토표 생성 완료 / 원본 유지 / 코드 확정·영양 계산·API 호출 없음')

if __name__=='__main__':main()
