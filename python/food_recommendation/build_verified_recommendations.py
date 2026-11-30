"""Build a bounded food-selection guide from reviewed source facts and immutable RDA/MFDS records.
No clinical threshold, exchange-unit conversion, therapeutic ranking or API call.
"""
import argparse, hashlib, json, re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def read(p):return json.loads(p.read_text(encoding='utf-8'))
def write(p,x):p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
def condition_links(food,rules,by_id):
 links={}
 for cond,sids in food['evidence'].items():
  recipe=food['id'].startswith('mfds_recipes:');is_ingredient=food['kind']=='ingredient'
  if recipe:
   applicable=[link for link in food['ingredient_links'] if cond in link['conditions']]
   terms=sorted({link['term'] for link in applicable})
   ingredient_ids=sorted({fid for link in applicable for fid in link['food_ids'] if cond in by_id[fid]['evidence']})
   mode='ingredient_recipe_link';reason='이 조건에서 식품 선택 근거가 연결된 재료가 레시피 제목과 원문 재료에 등장합니다.'
  elif is_ingredient:
   terms=['현미' if 'grain-현미' in food['rule_ids'] else food['name'].split(',')[0].strip()];ingredient_ids=[food['id']]
   mode='food_group_application' if food['group']=='채소류' and cond in ['lipid','weight'] else 'named_food_reference'
   reason='공식 자료의 식품군 선택 방향을 원본 분류와 대조한 후보입니다.' if mode=='food_group_application' else '공식 자료에 등장하는 식품명과 원본 코드·상태를 대조한 후보입니다.'
  else:
   terms=[food['name']];ingredient_ids=[];mode='menu_example' if 'kdca-heart-menu' in sids else 'cooking_form_example'
   reason='공식 식단의 음식명 예시와 이름이 일치하는 일반 음식 자료입니다.' if mode=='menu_example' else '공식 자료의 곡물 선택 방향을 밥 형태로 연결한 예시입니다.'
  roles=[]
  for sid in sids:
   role='name_reference' if sid=='kdca-bp-shopping' and cond in ['lipid','weight'] else 'menu_example' if sid=='kdca-heart-menu' else 'condition_guidance'
   roles.append({'source_id':sid,'role':role})
  links[cond]={'mode':mode,'terms':terms,'ingredient_ids':ingredient_ids,'sources':roles,'reason':reason,'nutrients_to_check':rules['condition_guidance'][cond]['nutrients'],'prescription':False,
   'limit':'연결 재료 외 다른 재료·양념·분량과 음식 전체의 질환 적합성은 미판정입니다.' if recipe else '식품군 방향과 원본 자료를 연결한 것으로 개인 권장량·치료 효과 판정이 아닙니다.'}
 return links
def build(nutrition,out,report):
 rules=read(ROOT/'python/food_recommendation/reference/selection_rules_v1.json')
 quality=read(ROOT/'src/main/resources/static/js/data/healthcare-quality-v1.json')
 for source in rules['sources'].values():
  cid=re.search(r'[?&]cntnts_sn=(\d+)',source['url'])
  if cid and cid[1] in quality['health_source_holds']:raise ValueError('HELD_SOURCE_IN_SELECTION_GUIDE')
 manifest=read(nutrition/'manifest.json');base=nutrition/manifest['version'];index=read(base/manifest['sources']['rda_10_4']['index'])
 chunks={};foods=[];excluded=[]
 for row in index:
  if row['chunk'] not in chunks:
   path=base/row['chunk'];actual=hashlib.sha256(path.read_bytes()).hexdigest()
   if actual!=manifest['files_sha256'][row['chunk']]:raise ValueError('SOURCE_HASH_MISMATCH')
   chunks[row['chunk']]=read(path)
  r=chunks[row['chunk']][row['id']];primary=r['name'].split(',')[0].strip()
  matches=[]
  for rule in rules['food_rules']:
   if r['group']!=rule['group'] or primary!=rule['primary']:continue
   if rule.get('contains') and rule['contains'] not in r['name']:continue
   if rule.get('exact_name') and r['name']!=rule['exact_name']:continue
   if rule.get('raw_only',True) and not r['name'].endswith(', 생것'):continue
   if re.search(r'소금|양념|조미|통조림|자반|젓갈|훈제|건조|말린|가루|즙|기름|내장|머리|부산물|알,',r['name']):continue
   matches.append(rule)
  if not matches:continue
  evidence={}
  for rule in matches:
   for cond,sids in rule['conditions'].items():
    required=rules['conditions'][cond]['required_nutrients']
    if any(r['nutrients'].get(n,{}).get('status')!='numeric' or not isinstance(r['nutrients'].get(n,{}).get('value'),(float,int)) for n in required):
     excluded.append({'id':r['id'],'condition':cond,'reason':'필수 영양 수치 미확인'});continue
    evidence.setdefault(cond,[])
    for sid in sids:
     if sid not in rules['sources']:raise ValueError('UNKNOWN_SOURCE')
     if sid not in evidence[cond]:evidence[cond].append(sid)
  if not evidence:continue
  assert r['basis_raw']=='100g edible portion'
  foods.append({'id':r['id'],'name':r['name'],'group':r['group'],'category':matches[0]['category'],
   'source_code':r['source_code'],'basis':r['basis_raw'],'nutrients':r['nutrients'],
   'evidence':evidence,'rule_ids':[x['id'] for x in matches],
   'record_sha256':hashlib.sha256(json.dumps(r,ensure_ascii=False,sort_keys=True).encode()).hexdigest(),
   'kind':'ingredient','scope':'general_food_selection_only','clinical_approval':False})
 recipes_path=ROOT/'src/main/resources/static/js/data/meal-recipes/lifestyle.json'
 recipes_data=read(recipes_path);recipes=recipes_data['recipes']
 if len({r['recipe_id'] for r in recipes})!=len(recipes):raise ValueError('DUPLICATE_RECIPE_ID')
 recipes_by_id={r['recipe_id']:r for r in recipes}
 dishes_index=read(base/manifest['sources']['mfds_dishes']['index'])
 name_codes={}
 for row in dishes_index:name_codes.setdefault(row['name'],[]).append(row['id'])
 recipe_audit={'catalog_recipes':len(recipes),'ingredient_missing':sum(not r.get('ingredients_raw') for r in recipes),
  'portion_missing':sum(not r.get('portion_weight_raw') for r in recipes),
  'exact_name_overlaps':[{'recipe_id':r['recipe_id'],'name':r['name'],'food_ids':name_codes[r['name']],'status':'name_only_not_same_formula'} for r in recipes if r['name'] in name_codes],
  'recipe_source_sha256':hashlib.sha256(recipes_path.read_bytes()).hexdigest(),
  'automatic_formula_joins':0,'nutrition_transfers':0}
 for rule in rules.get('dish_rules',[]):
  for row in dishes_index:
   if row['name']!=rule['name'] or row['basis']!='100g':continue
   if row['chunk'] not in chunks:
    path=base/row['chunk']
    if hashlib.sha256(path.read_bytes()).hexdigest()!=manifest['files_sha256'][row['chunk']]:raise ValueError('SOURCE_HASH_MISMATCH')
    chunks[row['chunk']]=read(path)
   r=chunks[row['chunk']][row['id']]
   evidence={c:sids for c,sids in rule['conditions'].items() if all(r['nutrients'].get(n,{}).get('status')=='numeric' for n in rules['conditions'][c]['required_nutrients'])}
   if not evidence:continue
   for sids in evidence.values():
    if any(sid not in rules['sources'] for sid in sids):raise ValueError('UNKNOWN_SOURCE')
   rec=recipes_by_id.get(rule.get('related_recipe_id'))
   if rec and rec['name']!=r['name']:raise ValueError('RELATED_RECIPE_NAME_MISMATCH')
   foods.append({'id':r['id'],'name':r['name'],'group':r['group'],'category':'밥류' if r['group']=='밥류' else '반찬',
    'kind':'dish','source_code':r['source_code'],'basis':r['basis_raw'],'nutrients':r['nutrients'],
    'evidence':evidence,'rule_ids':[rule['id']],'food_note':rule['note'],
    'nutrition_publisher':'식품의약품안전처 음식 영양성분 DB','source_metadata':r['source_metadata'],
    'record_sha256':hashlib.sha256(json.dumps(r,ensure_ascii=False,sort_keys=True).encode()).hexdigest(),
    'scope':'general_dish_choice_not_same_recipe','clinical_approval':False,
    'related_recipe':None if not rec else {'recipe_id':rec['recipe_id'],'name':rec['name'],
      'ingredients_raw':rec['ingredients_raw'],'steps':rec['steps'],'source':'식품안전나라 COOKRCP01 보유 원본',
      'relation':'이름 일치 참고 레시피; 동일 배합/동일 영양값 아님','nutrition_shown':False}})
 # Candidate recipes: ingredient evidence links only, never nutrition/therapeutic inheritance.
 norm=lambda value:re.sub(r'\s+','',str(value)).casefold()
 ingredient_records=[x for x in foods if x['kind']=='ingredient']
 by_term={}
 for food in ingredient_records:by_term.setdefault(food['name'].split(',')[0].strip(),[]).append(food)
 recipe_candidates=[]
 for rec in recipes:
  if quality['recipe_quality'].get(str(rec['recipe_id']),{}).get('status')!='source_display_only':continue
  if rec.get('category')!='반찬' or not rec.get('ingredients_raw') or not rec.get('steps'):continue
  title=norm(rec['name']);body=norm(rec['ingredients_raw']);steps=' '.join(str(x.get('text','')) for x in rec['steps'])
  if rec.get('cooking_method')=='튀기기' or re.search(r'튀김기름|튀긴|튀겨|튀기',steps):continue
  if re.search(r'김치|(?:장|짱)아[찌지]|절임|피클|훈제',title):continue
  links=[]
  for term,records in by_term.items():
   if records[0]['group'] not in ['채소류','버섯류','어패류 및 그 제품','두류']:continue
   if norm(term) not in title or norm(term) not in body:continue
   if term=='오이' and ('오이고추' in title or ('오이고추' in body and not re.search(r'오이[ \d(]',rec['ingredients_raw']))):continue
   if term=='마늘' and any(x in title for x in ['마늘종','풋마늘']):continue
   links.append({'term':term,'food_ids':[r['id'] for r in records],
    'conditions':{c:sorted({sid for r in records for sid in r['evidence'].get(c,[])}) for c in rules['conditions'] if any(c in r['evidence'] for r in records)}})
  if not links:continue
  terms={x['term'] for x in links}
  category='생선요리' if terms&{'고등어','삼치','연어'} else '두부요리' if '두부' in terms else '채소요리' if any(by_term[x['term']][0]['group']=='채소류' for x in links) else '반찬'
  evidence={c:sorted({sid for x in links for sid in x['conditions'].get(c,[])}) for c in rules['conditions'] if any(c in x['conditions'] for x in links)}
  rid=str(rec['recipe_id'])
  if not re.fullmatch(r'\d{1,12}',rid):raise ValueError('INVALID_RECIPE_ID')
  candidate={'id':'mfds_recipes:'+rid,'name':rec['name'],'kind':'dish','group':'반찬','category':category,
   'source_code':rid,'basis':'레시피 영양 기준량 미검토','basis_raw':'레시피 영양 기준량 미검토','nutrients':{},
   'evidence':evidence,'rule_ids':['ingredient-linked-recipe-v1'],'ingredient_links':links,
   'source_attribution':'식품안전나라 COOKRCP01 보유 원본','source_metadata':{'recipe_id':rid,'cooking_method':rec['cooking_method']},
   'record_sha256':hashlib.sha256(json.dumps(rec,ensure_ascii=False,sort_keys=True).encode()).hexdigest(),
   'scope':'ingredient_linked_recipe_not_therapeutic','clinical_approval':False,
   'food_note':'추천 대상 재료를 활용한 음식 후보입니다. 다른 재료·양념·분량은 적합성을 확인한 것이 아닙니다.',
   'related_recipe':{'recipe_id':rid,'name':rec['name'],'ingredients_raw':rec['ingredients_raw'],'steps':rec['steps'],
      'source':'식품안전나라 COOKRCP01 보유 원본','relation':'해당 레시피의 원문 재료·조리법','nutrition_shown':False}}
  foods.append(candidate);recipe_candidates.append({'recipe_id':rid,'name':rec['name'],'category':category,'terms':sorted(terms)})
 recipe_audit['ingredient_linked_candidates']=recipe_candidates
 recipe_audit['candidate_scope']='제목과 재료 원문에서 확인한 추천재료 활용 후보; 음식 전체의 질환 적합성 미판정'
 write(report.parent/'recipe-dish-audit.json',recipe_audit)
 foods.sort(key=lambda r:(r['category'],r['name'],r['id']))
 by_id={food['id']:food for food in foods}
 for food in foods:food['condition_links']=condition_links(food,rules,by_id)
 payload={'schema_version':1,'rule_version':rules['version'],'nutrition_version':manifest['version'],'quality_version':quality['version'],
  'checked_at':rules['checked_at'],'sources':rules['sources'],'conditions':rules['conditions'],
  'foods':foods,'limits':rules['limits'],'clinical_approval':False,'evidence_schema':1,'condition_guidance':rules['condition_guidance']}
 if not foods or len({r['id'] for r in foods})!=len(foods):raise ValueError('EMPTY_OR_DUPLICATE')
 write(out,payload)
 summary={'rule_version':rules['version'],'nutrition_version':manifest['version'],'foods':len(foods),
   'counts_by_condition':{c:sum(c in r['evidence'] for r in foods) for c in rules['conditions']},
   'kinds':{k:sum(r['kind']==k for r in foods) for k in ['ingredient','dish']},'source_count':len(rules['sources']),'excluded_missing_nutrients':excluded,
   'clinical_approval':False,'scope':'일반 식품 선택 안내',
   'runtime_file_sha256':hashlib.sha256(out.read_bytes()).hexdigest()}
 write(report,summary);print(json.dumps({k:v for k,v in summary.items() if k!='excluded_missing_nutrients'},ensure_ascii=False))
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--nutrition-dir',type=Path,default=ROOT/'src/main/resources/static/js/data/food-nutrition');p.add_argument('--output',type=Path,default=ROOT/'src/main/resources/static/js/data/recommendation-guide-v1.json');p.add_argument('--report',type=Path,default=ROOT/'docs/recommendation-implementation-20261026/build-summary.json');a=p.parse_args();build(a.nutrition_dir,a.output,a.report)
