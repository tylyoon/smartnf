"""Offline terminology audit. Official catalog groups are not clinical eligibility rules."""
import argparse, collections, hashlib, json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
# Reviewed vocabulary -> existing RDA 10.4 labels. A broad group never grants food eligibility.
GROUPS={'채소':('채소류','catalog_group'), '버섯':('버섯류','catalog_group'),
        '해조류':('해조류','catalog_group'), '과일':('과일류','catalog_group'),
        '견과류':('견과류 및 종실류','broader_group_requires_subtype')}
NEEDS={
 '생선':'어패류에는 패류·갑각류도 포함됨. 어종별 하위 분류가 필요함.',
 '저지방 어육류':'식품교환군별 지방 기준·분량과 어종/부위 구분이 필요함.',
 '흰살생선':'어종별 분류 근거가 필요함. 이름/지방 수치만으로 확정하지 않음.',
 '살코기':'축종·부위·지방 제거 상태별 정의가 필요함.',
 '무가당 차':'차류 전체가 무가당은 아님. 첨가당/제품·조제 상태가 필요함.',
 '균형 식사':'개별 식품명이 아님. 식품군별 구성·교환량 정보가 필요함.',
 '개인 처방에 맞춘 열량·단백질 식사':'개인 처방과 병기·투석·검사·섭취량 정보가 필요함.',
 '잡곡':'명칭이 일치하는 혼합곡 한 품목으로 전체 잡곡군을 대표할 수 없음. 곡종별 범위 정의가 필요함.'}
def read(p): return json.loads(p.read_text(encoding='utf-8'))
def audit(nutrition,out):
 if out.exists(): raise ValueError('OUTPUT_EXISTS')
 manifest=read(nutrition/'manifest.json');version=manifest['version']
 index=read(nutrition/version/manifest['sources']['rda_10_4']['index'])
 sources=read(ROOT/'python/food_recommendation/reference/specialist_sources.json')
 previous=read(ROOT/'docs/recommendation-review-20261026/term_review.json')
 old_unresolved={(x['source_id'],x['term']) for x in previous if x['match_count']==0}
 result=[]
 for source in sources:
  for term in source['recommended_terms']:
   row={'source_id':source['source_id'],'source_url':source['url'],'condition':source['condition'],
        'term':term,'previously_unresolved':(source['source_id'],term) in old_unresolved,
        'catalog_version':version,'runtime_enabled':False,'clinical_status':'not_validated',
        'food_ids':[],'official_group':None}
   if term in GROUPS:
    group,status=GROUPS[term];matches=[x for x in index if x['group']==group]
    row.update(status=status,official_group=group,food_ids=[x['id'] for x in matches],
       limitation='공식 분류명과의 용어 대조만 완료. 조리·가공·당류·알레르기·질환별 조건은 별도 검토.')
    if term=='견과류': row['limitation']='공식 상위군에 종실류도 포함. 견과류만 분리할 근거가 없어 상위군 전체 추천 금지.'
   elif term in {'곤약','물'}:
    matches=[x for x in index if x['name'].startswith('곤약(구약나물),')] if term=='곤약' else [x for x in index if x['name']=='생수']
    if not matches: raise ValueError('REVIEWED_ALIAS_NOT_FOUND')
    row.update(status='reviewed_name_subset',food_ids=[x['id'] for x in matches],
      matched_names=[x['name'] for x in matches],
      limitation='원본 명칭의 일부 품목 연결. 전체 용어 범위/제품/조리 상태/개인 적용 분량을 확정한 것이 아님.')
   elif term in NEEDS: row.update(status='additional_definition_required',limitation=NEEDS[term])
   else: row.update(status='existing_exact_name_requires_scope_review',limitation='기존 정확명칭 검토표 참조. 권장 여부 미확정.')
   row['member_count']=len(row['food_ids']);result.append(row)
 summary={'source_count':len(sources),'term_occurrences':len(result),'previous_unresolved':len(old_unresolved),
  'previous_unresolved_status':dict(collections.Counter(r['status'] for r in result if r['previously_unresolved'])),
  'additional_semantic_hold':sum(r['term']=='잡곡' for r in result),
  'approved_for_runtime':0,'catalog_version':version,
  'source_group_evidence':'농촌진흥청 국가표준식품성분 Database 10.4 원본 식품군 열 및 원본 식품명',
  'group_definition_sha256':hashlib.sha256(json.dumps(GROUPS,ensure_ascii=False,sort_keys=True).encode()).hexdigest()}
 out.mkdir(parents=True);(out/'term_group_review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
 (out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
 lines=['# 식품군·용어 대조 결과','', '공식 원본의 분류명과 식품명을 대조한 기술 검토입니다. 개별 식품의 질환 적합 판정이나 추천 승인이 아닙니다.','',
 '| 조건 | 원문 용어 | 대조 상태 | 분류/품목 수 | 남은 조건 |','|---|---|---|---:|---|']
 for r in result: lines.append(f"| {r['condition']} | {r['term']} | {r['status']} | {r['official_group'] or ''} {r['member_count']} | {r['limitation']} |")
 lines+=['','‘잡곡’은 기존 정확명칭 연결이 있어도 한 혼합곡으로 식품군을 대표할 수 없어 추가 보류했습니다.',
 '전체 연결 ID는 term_group_review.json에 보존합니다. 식품군 전체를 추천 목록으로 사용하지 않습니다.',
 '추가 확보: 어종·육류 부위/상태 분류, 공식 식품교환군·분량, 무가당 제품/조제 정보, 신장별 개인 제한.']
 (out/'GROUP_REVIEW.md').write_text('\n'.join(lines)+'\n',encoding='utf-8');print(json.dumps(summary,ensure_ascii=False))
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--nutrition-dir',type=Path,default=ROOT/'src/main/resources/static/js/data/food-nutrition');p.add_argument('--output',type=Path,default=ROOT/'docs/recommendation-group-review-20261026');a=p.parse_args();audit(a.nutrition_dir,a.output)
