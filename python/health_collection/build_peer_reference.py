"""Normalize supplied NHIS reference XLSX files without network or credential access."""
from pathlib import Path
import argparse, csv, hashlib, io, json, math, re, zipfile
import openpyxl
ROOT = Path(__file__).resolve().parents[2]
SPECS = {
 '한국인_HDL콜레스테롤_참조표준.xlsx': ('hdl','HDL 콜레스테롤','mg/dL',None),
 '한국인_LDL콜레스테롤_참조표준.xlsx': ('ldl','LDL 콜레스테롤','mg/dL',None),
 '한국인_비만지수(체질량지수)_참조표준.xlsx': ('bmi','BMI','kg/m²','2015–2016'),
 '한국인_비만지수(허리둘레)_참조표준.xlsx': ('waist','허리둘레','cm','2013–2014'),
 '한국인_중성지방_참조표준.xlsx': ('tg','중성지방','mg/dL',None),
 '한국인_총콜레스테롤_참조표준.xlsx': ('totalChol','총콜레스테롤','mg/dL','2016–2017'),
 '한국인_혈당_참조표준.xlsx': ('glucose','공복혈당','mg/dL',None),
 '한국인_혈색소_참조표준.xlsx': ('hemoglobin','혈색소','g/dL',None),
 '한국인_혈압_참조표준.xlsx': ('bp','혈압','mmHg','2017–2019'),
 '한국인_혈청크레아티닌_참조표준.xlsx': ('creatinine','크레아티닌','mg/dL',None),
}
RUNTIME = {'bmi','sys','dia','glucose','totalChol','ldl','hdl','tg'}
URL='https://nhiss.nhis.or.kr/lp/f/h/002/lpfh002m01.do?rfrnStndCd=STND00011'
def age_bounds(text):
    clean=re.sub(r'\s+','',str(text))
    match=re.fullmatch(r'(\d+)~(\d+)세',clean)
    if match:return int(match[1]),int(match[2])
    match=re.fullmatch(r'(\d+)세이상',clean)
    if match:return int(match[1]),None
    raise ValueError('Unsupported age label')
def number(value):
    if value is None:return None
    if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value):
        raise ValueError('Non-numeric or non-finite cell')
    return value

def build(input_path, output, runtime_path):
    if input_path.is_dir():files={p.name:p.read_bytes() for p in input_path.glob('*.xlsx')}
    else:
        with zipfile.ZipFile(input_path) as archive:
            entries=[n for n in archive.namelist() if n.endswith('.xlsx')]
            if len({Path(n).name for n in entries})!=len(entries):raise ValueError('Duplicate filenames')
            files={Path(n).name:archive.read(n) for n in entries}
    if set(files)!=set(SPECS):raise ValueError('Expected exactly the 10 supplied NHIS workbook names')
    records=[];sources={};inventory=[];keys=set()
    for name,(metric,label,unit,period) in SPECS.items():
        raw=files[name];source_id=metric
        sources[source_id]={'file':name,'sha256':hashlib.sha256(raw).hexdigest(),'provider':'국민건강보험공단','url':URL,'unit':unit,'period':period,'period_note':'공식 제공 안내 확인' if period else '원본 파일에 수검연도 미표기 · 추가 확인 필요','license':'공공누리 제2유형 · 출처표시·상업적 이용금지','population':'한국인 건강검진 수검자 참조표준 · 항목별 포함/제외 조건은 원문 확인','checked_at':'2026-10-27'}
        wb=openpyxl.load_workbook(io.BytesIO(raw),read_only=True,data_only=True)
        before=len(records)
        for sheet in wb:
            rows=sheet.iter_rows(values_only=True);headers=next(rows);cols={str(h).strip():i for i,h in enumerate(headers) if h is not None}
            for row_number,row in enumerate(rows,2):
                if all(v is None for v in row):continue
                def get(prefix):
                    matches=[i for h,i in cols.items() if h==prefix or h.startswith(prefix+' (')]
                    if len(matches)!=1:raise ValueError('Missing/ambiguous header: '+prefix)
                    return row[matches[0]]
                age_text=get('나이');lo,hi=age_bounds(age_text)
                if lo<20 or (hi is not None and hi<lo):raise ValueError('Invalid age range')
                region=get('지역');sex=get('성별')
                if sex not in ('남성','여성') or not isinstance(region,str):raise ValueError('Invalid cohort')
                mk=metric
                if metric=='bp':
                    mk={'수축기':'sys','이완기':'dia'}.get(get('수축기/이완기'))
                    if not mk:raise ValueError('Unknown BP metric')
                cohort_key=next((h for h in cols if '포함여부' in h or '포함 여부' in h),None)
                cohort=row[cols[cohort_key]] if cohort_key else '원본 집단'
                if cohort_key and cohort not in ('포함','제외'):raise ValueError('Unknown inclusion group')
                mean=number(get('측정값'));n=number(get('측정 수'))
                if mean is None or mean<=0 or n is None or n<=0:raise ValueError('Invalid mean/sample size')
                ident=(mk,region,sex,lo,hi,cohort)
                if ident in keys:raise ValueError('Duplicate reference cohort')
                keys.add(ident)
                record={'metric':mk,'region':region,'sex':sex,'age_min':lo,'age_max':hi,'age_label':age_text,'cohort':cohort,'mean':mean,'n':n,'source':source_id,'sheet':sheet.title,'row':row_number,'unit':unit,'measure':get('측정량'),'expanded_uncertainty':number(get('확장불확도')),'coverage_factor':number(get('포함인자')),'confidence':get('신뢰의 수준')}
                for header,index in cols.items():
                    if header.startswith('표준편차'):record['standard_deviation']=number(row[index])
                    elif '분위수' in header or header.startswith('분포 '):record.setdefault('distribution',{})[header]=number(row[index])
                records.append(record)
        wb.close()
        subset=records[before:];inventory.append({'file':name,'metric':metric,'rows':len(subset),'national_rows':sum(r['region']=='전국' for r in subset),'region_count':len({r['region'] for r in subset}),'sha256':sources[source_id]['sha256']})
    national=[r for r in records if r['region']=='전국' and r['metric'] in RUNTIME]
    for metric in RUNTIME:
        for sex in ('남성','여성'):
            for cohort in (('포함','제외') if metric in ('sys','dia') else ('원본 집단',)):
                part=sorted((r for r in national if (r['metric'],r['sex'],r['cohort'])==(metric,sex,cohort)),key=lambda r:r['age_min'])
                if not part or part[0]['age_min']!=20 or part[-1]['age_max'] is not None:raise ValueError('Incomplete national cohort')
                if any(a['age_max']+1!=b['age_min'] for a,b in zip(part,part[1:])):raise ValueError('Age gap/overlap')
    output.mkdir(parents=True,exist_ok=True);runtime_path.parent.mkdir(parents=True,exist_ok=True)
    full={'schema_version':1,'sources':sources,'records':records}
    (output/'normalized_all.json').write_text(json.dumps(full,ensure_ascii=False),encoding='utf-8')
    runtime={'schema_version':1,'version':'nhis-20261027-v1','region':'전국','sources':{k:v for k,v in sources.items() if k in RUNTIME or k=='bp'},'records':national}
    runtime_path.write_text(json.dumps(runtime,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    report={'files':len(inventory),'total_rows':len(records),'runtime_rows':len(national),'runtime_metrics':sorted(RUNTIME),'inventory':inventory,'deferred':{'waist':'원본에 전국 행 없음 · 임의 합산하지 않음','hemoglobin':'집단 선택 포함/제외 보존, 이번 차트 범위 밖','creatinine':'집단 선택 포함/제외 보존, 이번 차트 범위 밖','hba1c':'자료 없음','postGlucose':'자료 없음'}}
    (output/'inspection.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print('원본10개 / 전체',len(records),'행 / 전국 비교',len(national),'행 / 8지표. 원본 변경·API·DB 사용 없음.')
    return report
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--input',type=Path,default=ROOT/'python/health_collection/data/raw/peer_statistics/nhis');parser.add_argument('--output',type=Path,default=ROOT/'python/health_collection/data/processed/peer_statistics/nhis-20261027');parser.add_argument('--runtime-output',type=Path,default=ROOT/'src/main/resources/static/js/data/nhis-peer-reference-v1.json');args=parser.parse_args()
    build(args.input,args.output,args.runtime_output)
