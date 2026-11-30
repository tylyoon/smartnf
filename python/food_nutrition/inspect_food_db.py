"""Offline inspection of MFDS dishes and RDA 10.4 workbooks. No DB/API use."""
from __future__ import annotations
import argparse, collections, datetime as dt, hashlib, json, math, re, uuid
from pathlib import Path
import openpyxl
FIELDS = {
 'energy':('에너지(kcal)','에너지','kcal'), 'protein':('단백질(g)','단백질','g'),
 'fat':('지방(g)','지방','g'), 'carbohydrate':('탄수화물(g)','탄수화물','g'),
 'sugars':('당류(g)','당류','g'), 'fiber':('식이섬유(g)','총식이섬유','g'),
 'sodium':('나트륨(mg)','나트륨','mg'), 'potassium':('칼륨(mg)','칼륨','mg'),
 'phosphorus':('인(mg)','인','mg'),
 'saturated_fat':('포화지방산(g)','총포화지방산','g'),
 'trans_fat':('트랜스지방산(g)','총트랜스지방산','g'),
 'cholesterol':('콜레스테롤(mg)','콜레스테롤','mg'),
 'calcium':('칼슘(mg)','칼슘','mg'), 'iron':('철(mg)','철','mg'),
 'vitamin_c':('비타민 C(mg)','비타민 C','mg'),
 'vitamin_d':('비타민 D(μg)','비타민 D','μg'),
 'vitamin_b12':('비타민 B12(μg)','비타민 B12','μg')}
def clean(v): return re.sub(r'\s+','',str(v or ''))
def cell(v):
 raw=v
 if v is None or str(v).strip()=='': return {'raw':raw,'value':None,'status':'blank'}
 s=str(v).strip()
 if s=='-':return {'raw':raw,'value':None,'status':'unmeasured'}
 parent=s.startswith('(') and s.endswith(')');token=s[1:-1].strip() if parent else s
 if token.lower()=='tr':return {'raw':raw,'value':None,'status':'trace','quoted_or_calculated':parent}
 if not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)',token.replace(',','')):return {'raw':raw,'value':None,'status':'invalid'}
 value=float(token.replace(',',''))
 if not math.isfinite(value) or value<0:return {'raw':raw,'value':None,'status':'invalid'}
 return {'raw':raw,'value':value,'status':'quoted_or_calculated' if parent else 'numeric'}
def value_json(v):return v.isoformat() if isinstance(v,(dt.date,dt.datetime)) else v
def digest(path):
 h=hashlib.sha256()
 with path.open('rb') as f:
  for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
 return h.hexdigest()
def inspect(dishes,ingredients,destination):
 destination.mkdir(parents=True,exist_ok=False)
 report={'schema_version':'0.1','checked_at':dt.datetime.now(dt.timezone.utc).isoformat(),'scope':'offline_catalog_and_quality_only','clinical_rules_enabled':False,'sources':[]}
 for path,kind in [(dishes,'mfds_dishes'),(ingredients,'rda_10_4')]:
  w=openpyxl.load_workbook(path,read_only=True,data_only=True)
  stats={'source':kind,'file':path.name,'sha256':digest(path),'rows':0,'groups':collections.Counter(),'basis':collections.Counter(),'nutrients':{k:collections.Counter() for k in FIELDS},'code_join_errors':[]}
  if kind=='mfds_dishes':
   sheet=w.worksheets[0];iterator=sheet.iter_rows(values_only=True);headers=next(iterator);mapping={str(v).strip():i for i,v in enumerate(headers)};indices={k:mapping[names[0]] for k,names in FIELDS.items()}
   data=((i,r) for i,r in enumerate(iterator,2) if r[0]); stats['material_columns']=[h for h in headers if h and any(k in str(h) for k in ['재료','조리법','알레르'])];stats['portion_reference_blank']=0
  else:
   sheet=w['국가표준식품성분 Database 10.4'];it=sheet.iter_rows(values_only=True);top=next(it);headers=next(it);units=next(it)
   mapping={clean(v):i for i,v in enumerate(headers) if v};# The cholesterol column is identified by the merged group heading, not position.
   mapping['콜레스테롤']=next(i for i,v in enumerate(top) if clean(v)=='콜레스테롤')
   indices={k:mapping[clean(names[1])] for k,names in FIELDS.items()}
   for k,ix in indices.items():
    if units[ix]!=FIELDS[k][2]:raise ValueError('UNIT_MISMATCH:'+k)
   appendix=w['부록2)식품코드,국문명,영문명,학명 정보 '];code_map={}
   for r in appendix.iter_rows(min_row=2,values_only=True):
    if r[0] is None:continue
    if r[0] in code_map:raise ValueError('DUPLICATE_APPENDIX_INDEX')
    code_map[r[0]]=(r[1],r[2])
   data=((i,r) for i,r in enumerate(it,4) if r[0] is not None and r[3]);stats['mapping_rows']=len(code_map)
  seen=set();names=set();examples=[]
  with (destination/(kind+'.jsonl')).open('w',encoding='utf-8') as out:
   for excel_row,r in data:
    if kind=='mfds_dishes':
     code,name,group=r[0],r[1],r[mapping['식품대분류명']]
     basis=r[mapping['영양성분함량기준량']];source=r[mapping['출처명']];portion=r[mapping['식품중량']]
     if r[mapping['1인(회)분량 참고량']] in ('',None):stats['portion_reference_blank']+=1
     metadata={k:value_json(r[mapping[k]]) for k in ['식품기원명','데이터생성방법명','데이터생성일자','데이터기준일자']}
    else:
     link=code_map.get(r[0]);name=r[3];group=r[2];basis='100g edible portion';source=r[4];portion=None;metadata={'index':r[0],'version':'10.4','state_description':name}
     if not link or link[1]!=name:
      stats['code_join_errors'].append({'excel_row':excel_row,'index':r[0]});code=None
     else:code=link[0]
    if code in seen:raise ValueError('DUPLICATE_SOURCE_CODE')
    seen.add(code);names.add(name);stats['rows']+=1;stats['groups'][group]+=1;stats['basis'][basis]+=1
    nutrients={}
    for key,ix in indices.items():
     item=cell(r[ix]);item['unit']=FIELDS[key][2];nutrients[key]=item;stats['nutrients'][key][item['status']]+=1
    record={'id':kind+':'+str(code),'source_code':code,'name':name,'group':group,'source_sheet':sheet.title,'excel_row':excel_row,'basis_raw':basis,'portion_raw':portion,'source_attribution':source,'source_metadata':metadata,'nutrients':nutrients,'ingredient_composition_available':False}
    out.write(json.dumps(record,ensure_ascii=False,default=value_json)+'\n')
    if len(examples)<3:examples.append({k:record[k] for k in ['id','name','basis_raw']})
  stats['distinct_names']=len(names);stats['sample']=examples
  stats['seafood_group_rows']=sum(n for g,n in stats['groups'].items() if g in ['어패류 및 그 제품','해조류'])
  if stats['code_join_errors']:raise ValueError('APPENDIX_JOIN_FAILED')
  report['sources'].append(stats);w.close()
 (destination/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,default=value_json),encoding='utf-8')
 return report

def main():
 root=Path(__file__).resolve().parents[2];parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('--dishes',type=Path,default=root/'python/food_nutrition/data/raw/dishes/20260828_음식DB_19617건.xlsx')
 parser.add_argument('--ingredients',type=Path,default=root/'python/food_nutrition/data/raw/ingredients/식품성분표(10개정판).xlsx')
 parser.add_argument('--prepare',action='store_true',help='원본 폴더와 Git 제외 규칙 준비 후 종료')
 args=parser.parse_args()
 if args.prepare:
  if not (root/'.git').exists():parser.error('SmartNF Git 프로젝트 루트에서 사용하세요.')
  for folder in ['dishes','processed','ingredients','seafood','supplements']:(root/'python/food_nutrition/data/raw'/folder).mkdir(parents=True,exist_ok=True)
  path=root/'.gitignore';text=path.read_text(encoding='utf-8') if path.exists() else ''
  rules=['/python/food_nutrition/data/raw/','/python/food_nutrition/data/inspected/']
  missing=[line for line in rules if line not in text.splitlines()]
  if missing:
   with path.open('a',encoding='utf-8') as f:f.write('\n# Food nutrition local datasets\n'+'\n'.join(missing)+'\n')
  print('폴더와 Git 제외 규칙 준비 완료. 이미 추적 중인 파일은 별도 확인하세요.');return
 for path in [args.dishes,args.ingredients]:
  if not path.is_file():parser.error('파일 없음: '+str(path))
 dest=root/'python/food_nutrition/data/inspected'/(dt.datetime.now().strftime('%Y%m%d_%H%M%S')+'_'+uuid.uuid4().hex[:8])
 report=inspect(args.dishes,args.ingredients,dest)
 for s in report['sources']:print(s['source']+': '+str(s['rows'])+'건 / 코드 연결 오류 '+str(len(s['code_join_errors'])))
 print('결과 폴더: '+str(dest));print('원본 유지 / 네트워크·API·DB 사용 없음 / 개인 건강 평가 규칙 없음')
if __name__=='__main__':main()
