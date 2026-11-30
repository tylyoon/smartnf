"""Export inspected food catalogs as versioned, read-only browser data."""
import argparse
from datetime import datetime,timezone
import hashlib
import json
import os
from pathlib import Path
import shutil

ROOT=Path(__file__).resolve().parents[2]
SOURCES={'rda_10_4':('식재료','농촌진흥청 국가표준식품성분표 10.4'),
         'mfds_dishes':('음식','식품의약품안전처 음식 영양성분 DB')}

def write(path,value):
    path.write_text(json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf-8')

def export(input_dir,target):
    catalogs={};input_hashes={}
    for source in SOURCES:
        path=input_dir/(source+'.jsonl')
        raw=path.read_bytes();input_hashes[source]=hashlib.sha256(raw).hexdigest()
        rows=[json.loads(line) for line in raw.decode('utf-8').splitlines() if line.strip()]
        if not rows or len({r['id'] for r in rows})!=len(rows):raise ValueError('EMPTY_OR_DUPLICATE_CATALOG')
        for r in rows:
            if not r['id'].startswith(source+':') or not r.get('name') or not r.get('source_code'):
                raise ValueError('INVALID_SOURCE_RECORD')
            if not isinstance(r.get('nutrients'),dict):raise ValueError('NUTRIENTS_REQUIRED')
        catalogs[source]=rows
    version='v-'+hashlib.sha256(json.dumps(input_hashes,sort_keys=True).encode()).hexdigest()[:20]
    target.mkdir(parents=True,exist_ok=True)
    staging=target/('.building-'+datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S%f'))
    staging.mkdir()
    manifest={'schema_version':'1','version':version,'sources':{},'input_sha256':input_hashes}
    try:
        for source,rows in catalogs.items():
            index=[]
            for start in range(0,len(rows),256):
                name=f'{source}-{start//256:03d}.json'
                chunk=rows[start:start+256]
                write(staging/name,{r['id']:r for r in chunk})
                index.extend({'id':r['id'],'name':r['name'],'group':r.get('group') or '기타',
                              'basis':r.get('basis_raw') or '기준 확인 필요','chunk':name} for r in chunk)
            write(staging/(source+'-index.json'),index)
            manifest['sources'][source]={'label':SOURCES[source][0],'publisher':SOURCES[source][1],
                                        'count':len(index),'index':source+'-index.json'}
        manifest['files_sha256']={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in staging.iterdir()}
        write(staging/'version.json',manifest)
        final=target/version
        if final.exists():
            # Immutable content versions: reuse only if every expected byte agrees.
            for p in staging.iterdir():
                if not (final/p.name).is_file() or p.read_bytes()!=(final/p.name).read_bytes():raise ValueError('EXISTING_VERSION_DIFFERS')
            shutil.rmtree(staging)
        else:staging.rename(final)
        pointer=target/'manifest.json.tmp';write(pointer,manifest);os.replace(pointer,target/'manifest.json')
    except Exception:
        if staging.exists():shutil.rmtree(staging)
        raise
    return manifest

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--nutrition-run',default='20261023_101809_b4b850f8');a=p.parse_args()
    if Path(a.nutrition_run).name!=a.nutrition_run or a.nutrition_run in {'.','..'}:p.error('검사 결과 폴더명만 입력하세요.')
    target=ROOT/'src/main/resources/static/js/data/food-nutrition'
    try:
        manifest=export(ROOT/'python/food_nutrition/data/inspected'/a.nutrition_run,target)
        ignore=ROOT/'.gitignore';rule='/src/main/resources/static/js/data/food-nutrition/'
        text=ignore.read_text(encoding='utf-8') if ignore.exists() else ''
        if rule not in text.splitlines():ignore.write_text(text.rstrip()+'\n\n# Generated food browser data\n'+rule+'\n',encoding='utf-8')
    except (OSError,ValueError,KeyError,TypeError) as error:
        print('화면 데이터 준비 중단:',type(error).__name__);raise SystemExit(1)
    for source,info in manifest['sources'].items():print(info['label']+':',info['count'],'건')
    print('영양정보 화면 데이터 준비 완료 / 원본 유지 / API·DB 사용 없음')
    print('서버 재시작 후 http://localhost:8080/preview/health/foods 접속')

if __name__=='__main__':main()
