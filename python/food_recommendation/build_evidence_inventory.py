"""Offline evidence inventory; never activates food recommendations or calls an API."""
import argparse,hashlib,json
from pathlib import Path

TARGETS={'3388':'당뇨병','6855':'고혈압','6714':'이상지질혈증','6860':'신장질환:투석','6547':'다이어트','6732':'기타 만성질환:통풍','6693':'영양관리:일반'}
def build(health_dir,output):
    if output.exists():raise ValueError('Output already exists; choose a new directory')
    reference=Path(__file__).parent/'reference'
    external=json.loads((reference/'specialist_sources.json').read_text(encoding='utf-8'))
    local=[];missing=[]
    for cid,condition in TARGETS.items():
        path=health_dir/(cid+'.json')
        if not path.is_file():missing.append(cid);continue
        row=json.loads(path.read_text(encoding='utf-8-sig'))
        if str(row.get('content_id'))!=cid or not isinstance(row.get('sections'),list):raise ValueError('Invalid local record: '+cid)
        sections=[{'section_id':x.get('section_id'),'title':x.get('title')} for x in row['sections'] if x.get('html','').strip()]
        local.append({'source_id':'kdca-'+cid,'condition':condition,'title':row['title'],'url':'https://health.kdca.go.kr/healthinfo/biz/health/gnrlzHealthInfo/gnrlzHealthInfo/gnrlzHealthInfoView.do?cntnts_sn='+cid,'source_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'sections':sections,'origin':'previously_collected_api_record','runtime_enabled':False,'clinical_status':'not_validated'})
    restricted=json.loads((reference/'restricted_or_missing.json').read_text(encoding='utf-8'))
    ids=[x['source_id'] for x in external+local]
    if len(ids)!=len(set(ids)):raise ValueError('Duplicate source ID')
    if any(x.get('runtime_enabled') for x in external+local+restricted):raise ValueError('Unreviewed rules must remain disabled')
    summary={'new_specialist_structured_records':len(external),'existing_api_records_indexed':len(local),'local_missing_ids':missing,'restricted_or_unresolved':len(restricted),'runtime_enabled':False,'note':'Web source statements and existing API references; no personal recommendation, no code matching, no new clinical thresholds.'}
    output.mkdir(parents=True)
    for name,data in [('specialist_records.json',external),('existing_api_evidence.json',local),('restricted_or_missing.json',restricted),('summary.json',summary)]:
        (output/name).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(summary,ensure_ascii=False))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--health-dir',required=True,type=Path);p.add_argument('--output',required=True,type=Path);a=p.parse_args();build(a.health_dir,a.output)
