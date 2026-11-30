"""Build service quality gates from full offline audit, without clinical inference."""
import argparse,csv,hashlib,json,re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def rows(path):return list(csv.DictReader(path.open(encoding='utf-8-sig')))
def build(audit,out,report):
 summary=json.loads((audit/'summary.json').read_text());recipes=rows(audit/'recipe_records.csv');health=rows(audit/'health_records.csv')
 hold_health={str(cid) for ids in summary['health']['identical_section_groups'] for cid in ids}
 quality={};review=[]
 for r in recipes:
  flags=json.loads(r['issues']);holds=[x for x in flags if x in ['ingredients_missing','steps_missing','step_number_gap']]
  quality[r['recipe_id']]={'status':'hold' if holds else 'source_display_only','reasons':holds,'portion_available':bool(r['portion_weight_raw']),'nutrition_calculation_ready':False}
  if flags:review.append({'dataset':'recipe','id':r['recipe_id'],'name':r['name'],'display_status':quality[r['recipe_id']]['status'],'issues':flags})
 for r in health:
  review.append({'dataset':'health','id':r['content_id'],'name':r['title'],'display_status':'hold_source_correspondence' if r['content_id'] in hold_health else 'content_review_pending','issues':['identical_sections_different_titles'] if r['content_id'] in hold_health else ['section_applicability_and_reuse_review']})
 rules=json.loads((ROOT/'python/food_recommendation/reference/selection_rules_v1.json').read_text())
 for source in rules['sources'].values():
  match=re.search(r'[?&]cntnts_sn=(\d+)',source['url'])
  if match and match[1] in hold_health:raise ValueError('HELD_HEALTH_SOURCE_IN_RECOMMENDATIONS')
 payload={'schema_version':1,'checked_at':'2026-10-27','health_source_holds':sorted(hold_health),'recipe_quality':quality,'limits':['원문 표시 준비 상태이며 질환별 적합성·영양계산 승인이 아님','분량 미제공은 숨기지 않고 표시; 임의 환산 없음']}
 recheck_path=ROOT/'python/data_audit/reference/source_recheck_review.json'
 if recheck_path.exists():
  recheck=json.loads(recheck_path.read_text())
  if recheck.get('decision')!='keep_existing_holds' or set(recheck.get('health_ids',[]))!=hold_health or set(recheck.get('recipe_ids',[]))!={rid for rid,q in quality.items() if q['status']=='hold'}:raise ValueError('RECHECK_DECISION_SCOPE_MISMATCH')
  payload['source_recheck_review']=recheck
 payload['version']='quality-'+hashlib.sha256(json.dumps(payload,ensure_ascii=False,sort_keys=True).encode()).hexdigest()[:16]
 out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(payload,ensure_ascii=False,separators=(',',':')))
 report.mkdir(parents=True,exist_ok=True);(report/'review_queue.json').write_text(json.dumps(review,ensure_ascii=False,indent=2))
 result={'health_records':len(health),'health_source_holds':sorted(hold_health),'recipe_records':len(quality),'recipe_display_holds':sorted(k for k,v in quality.items() if v['status']=='hold'),'clinical_approval':False,'unreviewed_health_auto_published':0}
 (report/'readiness_summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result,ensure_ascii=False))
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--audit',type=Path,default=ROOT/'docs/full-data-audit-20261027');p.add_argument('--output',type=Path,default=ROOT/'src/main/resources/static/js/data/healthcare-quality-v1.json');p.add_argument('--report',type=Path,default=ROOT/'docs/healthcare-implementation-20261027');a=p.parse_args();build(a.audit,a.output,a.report)
