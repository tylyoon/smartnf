"""Recheck five KDCA records and six recipe records. Never overwrite original inputs."""
import argparse,datetime as dt,hashlib,importlib.util,json,re,shutil,subprocess,time,uuid
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
REL='python/data_audit/data/source_rechecks'
HEALTH={'5283':'홍역, 볼거리, 풍진','6759':'사람면역결핍바이러스','6807':'전해질 이상(저칼륨혈증)','6808':'전해질 이상(고칼륨혈증)','6809':'전해질 이상(고나트륨혈증)'}
RECIPES={'33':'사과 새우 북엇국','36':'저염 된장으로 맛을 낸 황태해장국','691':'호박잎다슬기된장국','692':'양배추두부찜과 양파케첩소스','831':'곤약 콩조림','2980':'비타 오이 물김치'}
LIMIT=12*1024*1024
class CheckError(Exception):pass
def digest(value):return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def save(path,value):path.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')
def code(error):
 value=str(error)
 allowed={'NOT_GIT_PROJECT','OUTPUT_ALREADY_TRACKED','RUN_PREPARE_FIRST','OUTPUT_NOT_IGNORED','EXISTING_COLLECTOR_MISSING','CURL_NOT_FOUND','REQUEST_TIMEOUT','CURL_TRANSFER_FAILED','INVALID_HTTP_STATUS','RESPONSE_TOO_LARGE','SECRET_IN_RESPONSE','INVALID_RECIPE_RESPONSE','RECIPE_API_NOT_SUCCESS','INVALID_RECIPE_TOTAL','EMPTY_RECIPE_RESPONSE','INVALID_RECIPE_ID_OR_NAME','INVALID_RECIPE_FIELD_TYPE','HEALTH_ID_OR_SECTION_MISMATCH','RECIPE_TOTAL_CHANGED','RECIPE_PAGE_COUNT_MISMATCH','RECIPE_DUPLICATE_ID','API_NOT_SUCCESS','RESPONSE_ID_MISSING','RESPONSE_ID_MISMATCH','RESPONSE_TITLE_MISSING','EMPTY_CONTENT','UNSAFE_XML','CURL_TIMEOUT','CURL_TLS_FAILED','CURL_CERTIFICATE_FAILED','CURL_HTTP_NOT_SUCCESS'}
 return value if value in allowed or re.fullmatch(r'HTTP_\d{3}',value) else 'REQUEST_OR_PROCESSING_FAILED'
def git(*args):return subprocess.run(['git','-C',str(ROOT),*args],capture_output=True)
def protected(prepare=False):
 if git('rev-parse','--show-toplevel').returncode:raise CheckError('NOT_GIT_PROJECT')
 if git('ls-files','--',REL).stdout.strip():raise CheckError('OUTPUT_ALREADY_TRACKED')
 probe=REL+'/probe.json'
 if git('check-ignore','-q','--',probe).returncode:
  if not prepare:raise CheckError('RUN_PREPARE_FIRST')
  with (ROOT/'.gitignore').open('a',encoding='utf-8') as f:f.write('\n# Private source recheck results\n/'+REL+'/\n')
 if git('check-ignore','-q','--',probe).returncode:raise CheckError('OUTPUT_NOT_IGNORED')
def load_module(name,path):
 if not path.is_file():raise CheckError('EXISTING_COLLECTOR_MISSING')
 spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
def curl_json(url,key):
 exe=shutil.which('curl.exe') or shutil.which('curl')
 if not exe:raise CheckError('CURL_NOT_FOUND')
 config=('url = "'+url+'"\nheader = "Accept: application/json"\n').encode('ascii')
 try:
  r=subprocess.run([exe,'--disable','--config','-','--silent','--proto','=https','--connect-timeout','10','--max-time','30','--max-filesize',str(LIMIT),'--output','-','--write-out','\nSMARTNF_STATUS:%{http_code}'],input=config,capture_output=True,timeout=35)
 except subprocess.TimeoutExpired:raise CheckError('REQUEST_TIMEOUT') from None
 if r.returncode:raise CheckError('CURL_TRANSFER_FAILED')
 raw,sep,status=r.stdout.rpartition(b'\nSMARTNF_STATUS:')
 if not sep or not re.fullmatch(rb'2\d\d',status):raise CheckError('HTTP_'+status.decode('ascii','ignore') if re.fullmatch(rb'\d{3}',status) else 'INVALID_HTTP_STATUS')
 if len(raw)>LIMIT:raise CheckError('RESPONSE_TOO_LARGE')
 if key.encode() in raw:raise CheckError('SECRET_IN_RESPONSE')
 return raw
def parse_page(raw):
 try:d=json.loads(raw.decode('utf-8-sig'));data=d['COOKRCP01'];result=data.get('RESULT',{})
 except (ValueError,KeyError,UnicodeError,TypeError):raise CheckError('INVALID_RECIPE_RESPONSE') from None
 if result.get('CODE') not in (None,'INFO-000'):raise CheckError('RECIPE_API_NOT_SUCCESS')
 try:total=int(data['total_count']);rows=data['row']
 except (ValueError,KeyError,TypeError):raise CheckError('INVALID_RECIPE_TOTAL') from None
 if total<=0 or not isinstance(rows,list) or not rows:raise CheckError('EMPTY_RECIPE_RESPONSE')
 if any(not isinstance(r,dict) or not re.fullmatch(r'\d{1,12}',str(r.get('RCP_SEQ',''))) or not isinstance(r.get('RCP_NM'),str) or not r['RCP_NM'].strip() for r in rows):raise CheckError('INVALID_RECIPE_ID_OR_NAME')
 return total,rows
def normalize(r):
 for field in ['RCP_PARTS_DTLS','INFO_WGT','RCP_WAY2','RCP_PAT2']:
  if r.get(field) is not None and not isinstance(r[field],str):raise CheckError('INVALID_RECIPE_FIELD_TYPE')
 return {'recipe_id':str(r['RCP_SEQ']),'name':r['RCP_NM'],'ingredients_raw':r.get('RCP_PARTS_DTLS','') or '',
  'portion_weight_raw':r.get('INFO_WGT','') or '','cooking_method':r.get('RCP_WAY2','') or '','category':r.get('RCP_PAT2','') or '',
  'steps':[{'number':i,'text':r['MANUAL'+str(i).zfill(2)]} for i in range(1,21) if isinstance(r.get('MANUAL'+str(i).zfill(2)),str) and r['MANUAL'+str(i).zfill(2)].strip()],
  'nutrition_raw':{k:r.get(k,'') for k in ['INFO_ENG','INFO_CAR','INFO_PRO','INFO_FAT','INFO_NA']}}
def canonical_recipe(r):return {k:r.get(k) for k in ['recipe_id','name','ingredients_raw','portion_weight_raw','cooking_method','category','steps','nutrition_raw']}
def recipe_issues(r):
 flags=[];nums=[s['number'] for s in r['steps']]
 if not r['ingredients_raw'].strip():flags.append('ingredients_missing')
 if not r['steps']:flags.append('steps_missing')
 if nums and set(nums)!=set(range(1,max(nums)+1)):flags.append('step_number_gap')
 return flags
def baselines(kdca):
 health={};recipes={};origins={}
 for cid in HEALTH:
  p=ROOT/'python/health_collection/data/api'/(cid+'.xml')
  if p.is_file():
   try:health[cid]=kdca.parse_payload(p.read_bytes(),cid)
   except Exception:pass
 base=ROOT/'python/food_nutrition/data/raw/recipes'
 for p in sorted(base.glob('*/recipes.json'),reverse=True):
  try:
   d=json.loads(p.read_text(encoding='utf-8-sig'));summary=json.loads((p.parent/'summary.json').read_text(encoding='utf-8-sig'))
   if not summary.get('catalog_complete') or not isinstance(d,list):continue
   found={str(r['recipe_id']):r for r in d if str(r.get('recipe_id')) in RECIPES}
   if len(found)==len(RECIPES):recipes=found;origins['recipes']=str(p.relative_to(ROOT));break
  except (OSError,ValueError,TypeError,KeyError):continue
 origins['health']='python/health_collection/data/api (existing XML, if present)'
 return health,recipes,origins
def run(dest,health_fetch,recipe_fetch,old_health,old_recipes,sleep=time.sleep):
 dest.mkdir(parents=True,exist_ok=False);results=[];live_health={};found=set();calls={'health':0,'recipe_pages':0};errors=[]
 for cid,name in HEALTH.items():
  try:
   calls['health']+=1;raw,d=health_fetch(cid)
   if d.get('content_id')!=cid or not isinstance(d.get('sections'),list):raise CheckError('HEALTH_ID_OR_SECTION_MISMATCH')
   live_health[cid]=d; (dest/(cid+'.xml')).write_bytes(raw);save(dest/(cid+'.json'),d)
   old=old_health.get(cid);results.append({'dataset':'health','id':cid,'expected_title':name,'observed_title':d['title'],'title_matches':d['title']==name,'baseline_available':bool(old),'body_changed':digest(old['sections'])!=digest(d['sections']) if old else None,'status':'fetched_review_required','automatic_release':False})
   print('건강 '+cid+': fetched_review_required')
  except Exception as e:
   err=code(e);results.append({'dataset':'health','id':cid,'status':'failed','error_code':err});print('건강 '+cid+': '+err)
   if err in ['HTTP_401','HTTP_403','HTTP_429','API_NOT_SUCCESS']:errors.append('HEALTH_REQUESTS_STOPPED');break
  sleep(1)
 seen=set();total=None
 try:
  for page in range(20):
   start=page*100+1;end=min(start+99,total) if total else start+99;calls['recipe_pages']+=1
   raw=recipe_fetch(start,end);observed,rows=parse_page(raw)
   if total is not None and observed!=total:raise CheckError('RECIPE_TOTAL_CHANGED')
   total=observed
   if len(rows)!=min(end,total)-start+1:raise CheckError('RECIPE_PAGE_COUNT_MISMATCH')
   ids=[str(r['RCP_SEQ']) for r in rows]
   if len(set(ids))!=len(ids) or seen.intersection(ids):raise CheckError('RECIPE_DUPLICATE_ID')
   seen.update(ids)
   for row in rows:
    rid=str(row['RCP_SEQ'])
    if rid not in RECIPES:continue
    r=normalize(row);issues=recipe_issues(r);found.add(rid);save(dest/('recipe_'+rid+'.raw.json'),row);save(dest/('recipe_'+rid+'.json'),r);old=old_recipes.get(rid)
    results.append({'dataset':'recipe','id':rid,'expected_title':RECIPES[rid],'observed_title':r['name'],'title_matches':r['name']==RECIPES[rid],'baseline_available':bool(old),'record_changed':digest(canonical_recipe(old))!=digest(r) if old else None,'remaining_issues':issues,'portion_present':bool(r['portion_weight_raw']),'status':'source_issue_remains' if issues else 'source_fields_present_review_required','automatic_release':False})
    print('레시피 '+rid+': '+('source_issue_remains' if issues else 'source_fields_present_review_required'))
   if found==set(RECIPES) or end>=total:break
   sleep(1)
  else:errors.append('RECIPE_CALL_BUDGET_REACHED')
 except Exception as e:errors.append(code(e));print('레시피 목록 조회 중단: '+errors[-1])
 for rid in sorted(set(RECIPES)-found):results.append({'dataset':'recipe','id':rid,'status':'not_observed','automatic_release':False})
 for cid in sorted(set(HEALTH)-{r['id'] for r in results if r['dataset']=='health'}):results.append({'dataset':'health','id':cid,'status':'not_requested'})
 groups={}
 for cid,d in live_health.items():groups.setdefault(digest(d['sections']),[]).append(cid)
 duplicates=[ids for ids in groups.values() if len(ids)>1]
 complete=len(live_health)==len(HEALTH) and found==set(RECIPES) and not errors
 summary={'schema_version':1,'checked_at':dt.datetime.now(dt.timezone.utc).isoformat(),'complete':complete,'health_fetched':len(live_health),'recipe_targets_fetched':len(found),'identical_health_section_groups':duplicates,'duplicate_check_complete':len(live_health)==len(HEALTH),'calls':calls,'errors':errors,'results':results,'originals_modified':False,'runtime_updated':False,'clinical_approval':False}
 save(dest/'summary.json',summary)
 report='# 원본 재조회 결과\n\n원본·서비스 규칙 변경 없음. 결과는 검토 대기이며 문제가 사라져도 자동 적용하지 않습니다.\n\n'
 report+='| 자료 | ID | 결과 |\n|---|---|---|\n'+''.join('| '+r['dataset']+' | '+r['id']+' | '+r['status']+' |\n' for r in results)
 report+='\n동일 건강본문 묶음: '+json.dumps(duplicates,ensure_ascii=False)+'\n\n전체 조회 완료: '+str(complete)+'\n'
 (dest/'REPORT.md').write_text(report,encoding='utf-8');return summary
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--prepare',action='store_true');p.add_argument('--download',action='store_true');args=p.parse_args()
 if args.prepare and args.download:p.error('한 번에 한 가지 모드만 사용하세요.')
 try:
  if args.prepare:protected(True);print('재조회 결과 Git 제외 준비 완료. 기존 인증 설정·서버 스크립트 변경 없음.');return
  if not args.download:print('재조회 대상: 건강5 / 레시피6. 실행하려면 --prepare 후 --download. 인증키 읽기·네트워크 사용 없음.');return
  protected();kdca=load_module('smartnf_existing_kdca',ROOT/'python/health_collection/kdca_bulk.py');mfds=load_module('smartnf_existing_mfds',ROOT/'python/food_nutrition/collect_recipes.py')
  token=kdca.read_token();key=mfds.read_key(ROOT);old_health,old_recipes,origins=baselines(kdca)
  dest=ROOT/REL/(dt.datetime.now().strftime('%Y%m%d_%H%M%S')+'_'+uuid.uuid4().hex[:8])
  def recipe_fetch(start,end):return curl_json('https://openapi.foodsafetykorea.go.kr/api/'+key+'/COOKRCP01/json/'+str(start)+'/'+str(end),key)
  summary=run(dest,lambda cid:kdca.fetch(cid,token,30,'curl'),recipe_fetch,old_health,old_recipes)
  save(dest/'baseline_sources.json',origins)
  print('완료: 건강 '+str(summary['health_fetched'])+'/5 / 레시피 '+str(summary['recipe_targets_fetched'])+'/6 / 전체조회 '+str(summary['complete']))
  print('결과 폴더: '+str(dest));print('확인·공유할 파일: summary.json (인증키·요청URL·본문 없음)')
  if not summary['complete']:raise SystemExit(1)
 except CheckError as e:print('재조회 중단: '+code(e));raise SystemExit(1) from None
 except Exception:print('재조회 중단: CONFIG_OR_LOCAL_PROCESSING_ERROR (키·원본 오류는 출력하지 않습니다.)');raise SystemExit(1) from None
if __name__=='__main__':main()
