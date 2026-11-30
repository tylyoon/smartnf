"""Collect COOKRCP01 to local files; default is a five-record authenticated trial."""
import argparse, datetime as dt, hashlib, json, re, subprocess, time, urllib.error, urllib.request, uuid
from pathlib import Path

class StopCollection(Exception):pass
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):raise StopCollection('REDIRECT_BLOCKED')
def read_key(root):
 path=root/'.env.local'
 if not path.is_file():raise StopCollection('ENV_FILE_MISSING')
 def git(*args):return subprocess.run(['git','-C',str(root),*args],capture_output=True,text=True)
 if git('rev-parse','--show-toplevel').returncode:raise StopCollection('NOT_GIT_PROJECT')
 tracked=git('ls-files','--','.env.local')
 if tracked.returncode or tracked.stdout.strip():raise StopCollection('ENV_TRACKED_OR_CHECK_FAILED')
 if git('check-ignore','-q','--','.env.local').returncode:raise StopCollection('ENV_NOT_IGNORED')
 if git('check-ignore','-q','--','python/food_nutrition/data/raw/recipes/probe.json').returncode:raise StopCollection('DATA_NOT_IGNORED_RUN_PREPARE')
 values=[]
 for line in path.read_text(encoding='utf-8-sig').splitlines():
  if not line.strip() or line.lstrip().startswith('#'):continue
  name,sep,value=line.partition('=')
  if sep and name.strip()=='MFDS_API_KEY':
   value=value.strip()
   if len(value)>1 and value[0]==value[-1] and value[0] in ['"',"'"]:value=value[1:-1]
   values.append(value)
 if len(values)!=1:raise StopCollection('KEY_MISSING_OR_DUPLICATED')
 key=values[0]
 if not re.fullmatch(r'[A-Za-z0-9]{8,200}',key):raise StopCollection('KEY_FORMAT_CHECK_REQUIRED')
 return key

def decode_response(raw):
 try:body=json.loads(raw.decode('utf-8-sig'))
 except (ValueError,UnicodeError):raise StopCollection('NOT_VALID_JSON') from None
 if not isinstance(body,dict):raise StopCollection('INVALID_RESPONSE')
 data=body.get('COOKRCP01',body);result=data.get('RESULT',body.get('RESULT',{}))
 if result:
  code=result.get('CODE') if isinstance(result,dict) else None
  if code!='INFO-000':raise StopCollection(code if isinstance(code,str) and re.fullmatch(r'(?:INFO|ERROR)-\d{3}',code) else 'API_NOT_SUCCESS')
 if not isinstance(data,dict) or not isinstance(data.get('row'),list):raise StopCollection('NO_RECIPE_ROWS')
 try:total=int(data['total_count'])
 except (ValueError,TypeError,KeyError):raise StopCollection('INVALID_TOTAL') from None
 rows=data['row']
 if total<=0 or not rows:raise StopCollection('EMPTY_RECIPE_RESPONSE')
 for row in rows:
  if not isinstance(row,dict) or not isinstance(row.get('RCP_SEQ'),str) or not re.fullmatch(r'\d{1,12}',row['RCP_SEQ']) or not isinstance(row.get('RCP_NM'),str) or not row['RCP_NM'].strip():raise StopCollection('INVALID_RECIPE_ID_OR_NAME')
 return total,rows

def collect(key,dest,all_records=False,fetch=None):
 dest.mkdir(parents=True,exist_ok=False);seen=set();total=None;records=[];pages=[]
 def online(start,end):
  url='https://openapi.foodsafetykorea.go.kr/api/'+key+'/COOKRCP01/json/'+str(start)+'/'+str(end)
  try:
   opener=urllib.request.build_opener(NoRedirect())
   with opener.open(urllib.request.Request(url,headers={'User-Agent':'SmartNF/0.1','Accept':'application/json'}),timeout=30) as response:
    raw=response.read(12*1024*1024+1)
   if len(raw)>12*1024*1024:raise StopCollection('RESPONSE_TOO_LARGE')
   if key.encode() in raw:raise StopCollection('RESPONSE_CONTAINS_CREDENTIAL')
   return raw
  except urllib.error.HTTPError as e:raise StopCollection('HTTP_'+str(e.code)) from None
  except (urllib.error.URLError,TimeoutError,OSError):raise StopCollection('NETWORK_OR_TLS_ERROR') from None
 fetch=fetch or online
 try:
  start=1
  while True:
   size=100 if all_records else 5;end=min(start+size-1,total) if total else start+size-1
   raw=fetch(start,end);observed,rows=decode_response(raw)
   if total is not None and total!=observed:raise StopCollection('TOTAL_CHANGED')
   total=observed
   expected=min(end,total)-start+1
   if len(rows)!=expected:raise StopCollection('PAGE_COUNT_MISMATCH')
   if any(r['RCP_SEQ'] in seen for r in rows) or len({r['RCP_SEQ'] for r in rows})!=len(rows):raise StopCollection('DUPLICATE_RECIPE_ID')
   path=dest/('page_'+str(start)+'_'+str(end)+'.json');path.write_bytes(raw);pages.append({'file':path.name,'sha256':hashlib.sha256(raw).hexdigest(),'count':len(rows)})
   for row in rows:
    seen.add(row['RCP_SEQ']);records.append({'recipe_id':row['RCP_SEQ'],'name':row['RCP_NM'],'ingredients_raw':row.get('RCP_PARTS_DTLS',''),'portion_weight_raw':row.get('INFO_WGT',''),'cooking_method':row.get('RCP_WAY2',''),'category':row.get('RCP_PAT2',''),'steps':[{'number':i,'text':row['MANUAL'+str(i).zfill(2)]} for i in range(1,21) if row.get('MANUAL'+str(i).zfill(2),'').strip()],'nutrition_raw':{k:row.get(k,'') for k in ['INFO_ENG','INFO_CAR','INFO_PRO','INFO_FAT','INFO_NA']},'nutrition_basis_status':'requires_source_unit_and_portion_review','ingredient_code_matching':'not_started'})
   print('수집'+': '+str(len(records))+'건 / 응답 전체 '+str(total)+'건')
   if not all_records or len(records)==total:break
   if len(pages)>=50:raise StopCollection('CALL_BUDGET_REACHED')
   start=end+1;time.sleep(1)
  (dest/'recipes.json').write_text(json.dumps(records,ensure_ascii=False,indent=2),encoding='utf-8')
  summary={'schema_version':'0.1','service':'COOKRCP01','mode':'all' if all_records else 'trial','run_complete':True,'catalog_complete':len(records)==total,'observed_total':total,'collected':len(records),'missing_ingredients':sum(not r['ingredients_raw'].strip() for r in records),'missing_portion_weight':sum(not r['portion_weight_raw'].strip() for r in records),'missing_steps':sum(not r['steps'] for r in records),'ambiguous_quantity_mentions':sum(bool(re.search(r'약간|적당량|기호',r['ingredients_raw'])) for r in records),'pages':pages,'checked_at':dt.datetime.now(dt.timezone.utc).isoformat(),'clinical_rules_enabled':False}
  (dest/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
  print('완료: '+str(len(records))+'건 / 재료 공란 '+str(summary['missing_ingredients'])+' / 1인분 중량 공란 '+str(summary['missing_portion_weight']))
 except BaseException:
  (dest/'INCOMPLETE.txt').write_text('수집 미완료. 이전 성공 폴더는 유지됩니다. 이 폴더를 전체 수집 결과로 사용하지 마세요.',encoding='utf-8');raise
 return summary

def prepare_launcher(root):
 if not (root/'.git').exists():raise StopCollection('NOT_GIT_PROJECT')
 path=root/'run_local.sh'
 if not path.is_file():print('서버 실행 스크립트 없음: 레시피 수집은 별도 실행합니다.');return
 text=path.read_text(encoding='utf-8');marker='*) fail ".env.local에 지원하지 않는 설정 줄이 있습니다." ;;'
 if 'MFDS_API_KEY=*)' in text:print('MFDS_API_KEY 예외가 이미 있습니다.');return
 if text.count(marker)!=1:print('서버 실행 스크립트 자동 수정 대상 아님. 기존 파일 유지.');return
 backup=root/'run_local.sh.before_mfds.bak'
 if backup.exists():raise StopCollection('LAUNCHER_BACKUP_EXISTS')
 backup.write_bytes(path.read_bytes())
 path.write_text(text.replace(marker,'MFDS_API_KEY=*) ;;\n        '+marker),encoding='utf-8')
 print('run_local.sh에 레시피 키 건너뛰기 예외 추가. 원본 백업 유지.')

def main():
 root=Path(__file__).resolve().parents[2];p=argparse.ArgumentParser(description=__doc__);p.add_argument('--all',action='store_true',help='5건 확인 후 전체 수집');p.add_argument('--prepare',action='store_true',help='서버 실행 스크립트의 MFDS 키 호환 예외 준비');args=p.parse_args()
 try:
  if args.prepare:prepare_launcher(root);return
  key=read_key(root);dest=root/'python/food_nutrition/data/raw/recipes'/(dt.datetime.now().strftime('%Y%m%d_%H%M%S')+'_'+uuid.uuid4().hex[:8]);collect(key,dest,args.all)
  print('결과 폴더: '+str(dest));print('인증키/요청 URL 출력 없음. 재료명·단위 임의 변환/식품코드 자동 확정 없음.')
 except StopCollection as e:print('수집 중단: '+str(e));raise SystemExit(1) from None
 except Exception:print('수집 중단: LOCAL_PROCESSING_ERROR (원본 오류 메시지는 인증정보 보호를 위해 출력하지 않습니다.)');raise SystemExit(1) from None
if __name__=='__main__':main()
