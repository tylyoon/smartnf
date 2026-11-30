"""Export existing recipe facts. Does not infer portion units or ingredient codes."""
import argparse,hashlib,json
from pathlib import Path

def export(source,output):
 rows=json.loads(source.read_text(encoding='utf-8-sig'))
 if not isinstance(rows,list):raise ValueError('recipe list required')
 seen=set();out=[]
 for r in rows:
  rid=str(r['recipe_id'])
  if rid in seen:raise ValueError('duplicate recipe id')
  seen.add(rid)
  if not r.get('ingredients_raw','').strip():continue
  out.append({k:r.get(k) for k in ['recipe_id','name','ingredients_raw','portion_weight_raw','cooking_method','category','steps','nutrition_raw','nutrition_basis_status']})
 output.parent.mkdir(parents=True,exist_ok=True)
 output.write_text(json.dumps({'version':1,'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'source':'식품안전나라 COOKRCP01 사용자 수집 원본','count':len(out),'recipes':out},ensure_ascii=False,separators=(',',':')),encoding='utf-8')
 print('exported',len(out))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--source',required=True,type=Path);p.add_argument('--output',required=True,type=Path);a=p.parse_args();export(a.source,a.output)
