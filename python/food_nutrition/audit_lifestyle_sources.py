"""Offline inventory only. No API, credential access, clinical rules or source changes."""
import argparse, collections, hashlib, json, re
from pathlib import Path

TOPICS={'shopping':['장보기','식품표시','영양표시','식품 표시','영양 표시','구매'], 'cooking':['조리','양념','소스','굽','찌기','튀김'], 'eating_out':['외식','배달','음식점','식당']}
CULTURES={'한식':['한식','한국식'], '중식':['중식','중국식'], '일식':['일식','일본식'], '이탈리아식':['이탈리아'], '태국식':['태국','타이식'], '베트남식':['베트남'], '퓨전':['퓨전']}

def audit(health_dir, recipes_file, output):
    recipes=json.loads(recipes_file.read_text(encoding='utf-8-sig'))
    if not isinstance(recipes,list): raise ValueError('Recipe list required')
    health=[]; invalid=[]; counts=collections.Counter()
    for path in sorted(health_dir.glob('*.json')):
        try:
            row=json.loads(path.read_text(encoding='utf-8-sig'))
            if not isinstance(row,dict) or not isinstance(row.get('sections'),list):continue
            matches=[]
            for section in row['sections']:
                text=re.sub('<[^>]+>',' ',str(section.get('html','')))
                topics=[t for t,words in TOPICS.items() if any(w in text for w in words)]
                if topics:matches.append({'section_id':section.get('section_id'),'title':section.get('title'),'topics':topics})
            for t in {t for m in matches for t in m['topics']}:counts[t]+=1
            health.append({'content_id':row.get('content_id'),'title':row.get('title'),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'matches':matches,'status':'candidate_not_reviewed'})
        except (ValueError,OSError):invalid.append(path.name)
    culture=[]
    for row in recipes:
        name=str(row.get('name',''));hits=[c for c,words in CULTURES.items() if any(w in name for w in words)]
        culture.append({'recipe_id':row.get('recipe_id'),'name':name,'culture':'미분류','candidates':hits,'status':'needs_source_review','basis':'explicit_title_marker_only' if hits else 'no_explicit_marker'})
    summary={'health_records':len(health),'invalid_files':invalid,'topic_candidate_counts':dict(counts),'recipes':len(recipes),'missing_ingredients':sum(not str(r.get('ingredients_raw','')).strip() for r in recipes),'missing_portion_weight':sum(not str(r.get('portion_weight_raw','')).strip() for r in recipes),'recipe_fields':sorted({k for r in recipes for k in r}),'cooking_methods':dict(collections.Counter(r.get('cooking_method','') for r in recipes)),'menu_categories':dict(collections.Counter(r.get('category','') for r in recipes)),'culture_explicit_title_candidates':sum(bool(r['candidates']) for r in culture),'culture_confirmed':0,'note':'Keyword hits are discovery candidates, not usable guidance or clinical approval. Culture remains unclassified until reviewed.'}
    output.mkdir(parents=True,exist_ok=False)
    for name,data in [('summary.json',summary),('health_evidence_candidates.json',health),('recipe_culture_review.json',culture)]:
        (output/name).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False,indent=2))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--health-dir',required=True,type=Path);p.add_argument('--recipes',required=True,type=Path);p.add_argument('--output',required=True,type=Path);a=p.parse_args();audit(a.health_dir,a.recipes,a.output)
