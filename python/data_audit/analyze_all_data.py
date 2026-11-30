#!/usr/bin/env python3
"""Offline full-record inventory. No clinical suitability inference or data mutation."""
import argparse, collections, csv, hashlib, json, re, sys, unicodedata, tempfile
from pathlib import Path
from html import unescape

def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p): return json.loads(p.read_text(encoding='utf-8'))
def norm(s): return re.sub(r'\s+', '', unicodedata.normalize('NFKC', str(s))).lower()
def plain(s): return re.sub(r'\s+', ' ', unescape(re.sub('<[^>]+>', ' ', str(s)))).strip()
def write_csv(p, rows):
    if not rows: return
    with p.open('w', encoding='utf-8-sig', newline='') as f:
        w=csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader()
        for row in rows:
            w.writerow({k:json.dumps(v,ensure_ascii=False) if isinstance(v,(dict,list)) else v for k,v in row.items()})
def save(p,d): p.write_text(json.dumps(d,ensure_ascii=False,indent=2),encoding='utf-8')

def main():
    ap=argparse.ArgumentParser(); ap.add_argument('--workspace',type=Path,required=True); ap.add_argument('--out',type=Path,required=True); a=ap.parse_args()
    w=a.workspace.resolve(); out=a.out.resolve(); out.mkdir(parents=True,exist_ok=True)
    root=w/'work/food-allergy'; data=root/'src/main/resources/static/js/data'; inputs=[]; issues=[]
    def track(p,role): inputs.append({'path':str(p.relative_to(w)),'role':role,'bytes':p.stat().st_size,'sha256':sha(p)})
    # Verify all normalized nutrition chunks against immutable manifest, retain missing states.
    manifest=data/'food-nutrition/manifest.json'; track(manifest,'active_manifest'); m=read(manifest); v=manifest.parent/m['version']; nutrition={}; nr=[]; coverage=[]
    for source in m['sources']:
        rows=[]
        for filename,expected in sorted(m['files_sha256'].items()):
            if not re.fullmatch(re.escape(source)+r'-\d+\.json',filename): continue
            p=v/filename; assert sha(p)==expected, f'CHUNK_HASH_MISMATCH:{filename}'; track(p,'nutrition_chunk'); rows.extend(read(p).values())
        assert len(rows)==m['sources'][source]['count']; assert len({r['id'] for r in rows})==len(rows)
        nutrition[source]=rows; nc=collections.Counter(r['name'] for r in rows); status={}
        for nutrient in sorted({k for r in rows for k in r['nutrients']}):
            counts=collections.Counter(r['nutrients'].get(nutrient,{}).get('status','absent') for r in rows)
            status[nutrient]=dict(counts)
            for st,count in sorted(counts.items()): coverage.append({'source':source,'nutrient':nutrient,'status':st,'count':count,'percent':round(count/len(rows)*100,2)})
        for r in rows:
            numeric=[k for k,n in r['nutrients'].items() if n['status']=='numeric']; missing=[k for k,n in r['nutrients'].items() if n['status'] not in ['numeric','quoted_or_calculated']]
            nr.append({'id':r['id'],'name':r['name'],'group':r['group'],'source':source,'basis':r['basis_raw'],'portion':r.get('portion_raw'),'numeric_fields':numeric,'non_numeric_fields':missing,'same_name_count':nc[r['name']],'composition_available':r.get('ingredient_composition_available',False),'excel_row':r['excel_row'],'source_sheet':r['source_sheet']})
        nutrition[source]={'rows':rows,'count':len(rows),'groups':dict(collections.Counter(r['group'] for r in rows)),'bases':dict(collections.Counter(str(r['basis_raw']) for r in rows)),'duplicate_name_groups':sum(n>1 for n in nc.values()),'records_with_duplicate_name':sum(n for n in nc.values() if n>1),'nutrient_status':status,'portion_present':sum(bool(r.get('portion_raw')) for r in rows),'composition_present':sum(bool(r.get('ingredient_composition_available')) for r in rows)}
    # Manifest input hashes identify inspected JSONL, not workbook bytes.
    import openpyxl
    xlsx=[]
    for name,source in [('식품성분표(10개정판).xlsx','rda_10_4'),('20260828_음식DB_19617건.xlsx','mfds_dishes')]:
        p=w/'upload'/name; track(p,'original_workbook')
        book=openpyxl.load_workbook(p,read_only=True,data_only=True)
        sheet=book['국가표준식품성분 Database 10.4'] if source=='rda_10_4' else book.worksheets[0]
        it=sheet.iter_rows(values_only=True); top=next(it); headers=next(it) if source=='rda_10_4' else top; units=next(it) if source=='rda_10_4' else tuple('' for _ in headers)
        columns=[{'source':source,'sheet':sheet.title,'column':i+1,'heading':str(h or top[i] or ''),'unit':str(units[i] or ''),'nonempty':0,'empty':0,'numeric':0,'zero':0,'negative':0,'dash':0,'trace':0,'parenthesized':0} for i,h in enumerate(headers)]
        rows_seen=0
        for row in it:
            if row[0] is None:continue
            rows_seen+=1
            for c,value in zip(columns,row):
                if value is None or str(value).strip()=='': c['empty']+=1;continue
                c['nonempty']+=1; text=str(value).strip()
                if text=='-':c['dash']+=1
                if text.lower() in ['tr','trace']:c['trace']+=1
                if text.startswith('(') and text.endswith(')'):c['parenthesized']+=1
                try:
                    num=float(value);c['numeric']+=1;c['zero']+=num==0;c['negative']+=num<0
                except (TypeError,ValueError):pass
        write_csv(out/(source+'_all_columns.csv'),columns)
        xlsx.append({'file':name,'sheets':[{'name':s.title,'rows':s.max_row,'columns':s.max_column} for s in book.worksheets],'profiled_sheet':sheet.title,'profiled_records':rows_seen,'profiled_columns':len(columns),'historical_sheets':'10.0~10.3 are version references, not added to current 10.4 corpus'});book.close()
    # Reinspect workbooks to verify normalized exports were derived from these exact inputs.
    sys.path.insert(0,str(root/'python/food_nutrition')); import inspect_food_db as inspector
    reinspect={}
    with tempfile.TemporaryDirectory() as td:
        dest=Path(td)/'normalized'; inspector.inspect(w/'upload/20260828_음식DB_19617건.xlsx',w/'upload/식품성분표(10개정판).xlsx',dest)
        for source in m['sources']:
            actual=sha(dest/(source+'.jsonl')); assert actual==m['input_sha256'][source]
            reinspect[source]={'reinspected_jsonl_sha256':actual,'matches_manifest_input':True}
    # Verify every health JSON against original XML and parser, reuse reviewed title labels.
    hb=w/'work/archive-verification-project/python/health_collection'; sys.path.insert(0,str(hb)); import health_classify as hc
    groups=read(hb/'data/reference/health_keywords.json')['groups']; title_review=read(hb/'data/classified/20261022T070925Z_e00878db/index.json')['records']; prior={r['content_id']:r for r in title_review}
    approved=read(hb/'data/reference/approved_health_catalog.partial.json'); approved_ids={str(x['content_id']) for x in approved['records']}
    health=[]; sect=[]; title_counts=collections.Counter(); body_counts=collections.Counter(); body_only=collections.Counter(); empty_sections=0; approvals=[]; body_hashes=collections.defaultdict(list)
    for p in sorted((hb/'data/api').glob('*.json')):
        d=hc.load_verified(p); track(p,'health_json'); track(p.with_suffix('.xml'),'health_xml'); cid=d['content_id']; tm=hc.matches(d['title'],groups); body=set(); roles=set(); ntext=0; chars=0
        for i,s in enumerate(d['sections']):
            text,reasons=hc.clean_text_with_audit(s['html']); ref=hc.reference_section(s['title']); valid=bool(text) and not ref
            if not text: empty_sections+=1
            if valid:
                ntext+=1;chars+=len(text);matched=hc.matches(s['title']+' '+text,groups);body.update(matched); rm=hc.matches(s['title']+' '+text,hc.ROLE_RULES); roles.update(rm)
                for group,terms in matched.items(): sect.append({'content_id':cid,'title':d['title'],'section_index':i,'section_id':s['section_id'],'section_title':s['title'],'topic':group,'matched_terms':terms,'relevance':'title_topic' if group in tm else 'body_mention_only','clinical_rule_confirmed':False})
        title_counts.update(tm.keys());body_counts.update(body);body_only.update(body-set(tm));body_hashes[hashlib.sha256(json.dumps(d['sections'],ensure_ascii=False,sort_keys=True).encode()).hexdigest()].append(cid)
        if cid not in approved_ids: approvals.append(cid)
        health.append({'content_id':cid,'title':d['title'],'title_topics':list(tm),'body_topics':sorted(body),'body_only_topics':sorted(body-set(tm)),'editorial_topics':prior.get(cid,{}).get('editorial_groups',[]),'roles_keyword_candidates':sorted(roles),'sections':len(d['sections']),'nonempty_nonreference_sections':ntext,'text_characters':chars,'observed_in_partial_approval':cid in approved_ids,'source_sha256':sha(p.with_suffix('.xml')),'runtime_enabled':False,'review_status':'section_and_applicability_review_needed'})
    # Entire recipe corpus and candidate spans, not just the 105 displayed recipes.
    rp=w/'upload/recipes.json';track(rp,'all_recipes'); recipes=read(rp); assert len({r['recipe_id'] for r in recipes})==len(recipes)
    pipeline=w/'work/candidates-qa/food_pipeline_20261023T025218_905886Z'; cp=next(pipeline.rglob('ingredient_candidates.jsonl'));track(cp,'ingredient_candidates');candidate=collections.defaultdict(list)
    for line in cp.read_text().splitlines():
        r=json.loads(line); candidate[str(r['recipe_id'])].append(r)
    rec_by_id={str(r['recipe_id']):r for r in recipes};span_errors=0
    for rid,spans in candidate.items():
        for s in spans:
            start,end=s['source_span'];span_errors+=rec_by_id[rid]['ingredients_raw'][start:end]!=s['raw']
    assert span_errors==0
    guide=read(data/'recommendation-guide-v1.json');track(data/'recommendation-guide-v1.json','current_selection_guide');linked={f['id'].split(':')[1] for f in guide['foods'] if f['id'].startswith('mfds_recipes:')}
    rr=[]; nums=collections.Counter(); methods=collections.Counter(); cats=collections.Counter(); nutrient_fields=collections.Counter(); reasons=collections.Counter(); duplicate_names=collections.Counter(r['name'] for r in recipes)
    for r in recipes:
        rid=str(r['recipe_id']); spans=[s for s in candidate[rid] if s['kind']=='ingredient_candidate']; stepnums=[s['number'] for s in r['steps']]; gaps=[i for i in range(1,max(stepnums,default=0)+1) if i not in stepnums];prefix=sum(bool(re.match(r'^\s*\d+\s*[.)]',s['text'])) for s in r['steps']); ns={}
        for k,value in r['nutrition_raw'].items():
            try: val=float(value); st='numeric' if val>=0 else 'negative_review'
            except (TypeError,ValueError): st='blank' if not str(value or '').strip() else 'non_numeric'
            ns[k]=st;nutrient_fields[(k,st)]+=1
        single=sum(s['food_code_matching']['total']==1 for s in spans); multi=sum(s['food_code_matching']['total']>1 for s in spans);none=sum(s['food_code_matching']['total']==0 for s in spans)
        flags=[]
        if not r['ingredients_raw'].strip():flags.append('ingredients_missing')
        if not str(r['portion_weight_raw'] or '').strip():flags.append('portion_missing')
        if not r['steps']:flags.append('steps_missing')
        if gaps:flags.append('step_number_gap')
        if duplicate_names[r['name']]>1:flags.append('same_name_other_recipe_id')
        if none:flags.append('unmatched_ingredient_segments')
        if multi:flags.append('multiple_code_candidates')
        reasons.update(flags);methods[r['cooking_method']]+=1;cats[r['category']]+=1
        rr.append({'recipe_id':rid,'name':r['name'],'category':r['category'],'method':r['cooking_method'],'ingredients_present':bool(r['ingredients_raw'].strip()),'portion_weight_raw':r['portion_weight_raw'],'steps':len(r['steps']),'step_numbers':stepnums,'missing_step_numbers':gaps,'steps_with_source_number':prefix,'nutrition_status':ns,'nutrition_basis_status':r['nutrition_basis_status'],'ingredient_segments':len(spans),'no_code_candidate_segments':none,'single_code_candidate_segments':single,'multiple_code_candidate_segments':multi,'confirmed_code_segments':sum(bool(s['food_code_matching'].get('confirmed_code')) for s in spans),'in_current_105':rid in linked,'issues':flags,'ready_for_personalized_nutrition_calculation':False})
    # Exact names only: reference candidates, never assert recipe equality.
    dish_names=collections.defaultdict(list)
    for r in nutrition['mfds_dishes']['rows']: dish_names[norm(r['name'])].append(r['id'])
    joins=[]
    for r in recipes:
        ids=dish_names.get(norm(r['name']),[])
        joins.append({'recipe_id':r['recipe_id'],'name':r['name'],'exact_normalized_name_dish_candidates':ids,'candidate_count':len(ids),'same_recipe_confirmed':False,'basis':'NFKC + whitespace removed only; ingredient/portion equivalence not verified'})
    write_csv(out/'health_records.csv',health);write_csv(out/'health_section_topics.csv',sect);write_csv(out/'nutrition_records.csv',nr);write_csv(out/'nutrient_coverage.csv',coverage);write_csv(out/'recipe_records.csv',rr);write_csv(out/'recipe_dish_name_candidates.csv',joins)
    current={'total':len(guide['foods']),'by_prefix':dict(collections.Counter(f['id'].split(':')[0] for f in guide['foods'])),'recipe_categories':dict(collections.Counter(f['category'] for f in guide['foods'] if f['id'].startswith('mfds_recipes:')))}
    summary={'audit_date':'2026-10-27','analysis_type':'full_record_offline_structural_and_keyword_audit_not_clinical_review','source_workbooks':xlsx,'nutrition_version':m['version'],'nutrition':{k:{a:b for a,b in v.items() if a!='rows'} for k,v in nutrition.items()},'health':{'count':len(health),'verified_xml':len(health),'title_topics':dict(title_counts),'body_topics':dict(body_counts),'body_only_topics':dict(body_only),'section_topic_rows':len(sect),'empty_cleaned_sections':empty_sections,'not_observed_in_partial_approval':approvals,'identical_section_groups':[v for v in body_hashes.values() if len(v)>1]},'recipes':{'count':len(rr),'categories':dict(cats),'methods':dict(methods),'issue_counts':dict(reasons),'nutrient_field_status':{k:{s:n for (f,s),n in nutrient_fields.items() if f==k} for k in sorted({f for f,s in nutrient_fields})},'candidate_span_errors':span_errors,'candidate_segments':sum(r['ingredient_segments'] for r in rr),'segments_no_code':sum(r['no_code_candidate_segments'] for r in rr),'segments_single_code_unconfirmed':sum(r['single_code_candidate_segments'] for r in rr),'segments_multiple_codes':sum(r['multiple_code_candidate_segments'] for r in rr),'confirmed_segments':sum(r['confirmed_code_segments'] for r in rr),'exact_name_dish_candidate_recipes':sum(bool(j['candidate_count']) for j in joins),'recipe_ids_not_in_pipeline':sorted(set(rec_by_id)-set(candidate))},'current_runtime_guide':current,'scope_gaps':['가공식품 전용 DB와 건강기능식품 원본은 현재 분석 가능한 파일에서 확인되지 않음. 사용자 PC 보유 여부와 구분.','신청 688건과 부분 승인 목록 668건 및 확보 본문 658건의 차이는 별도 대조 필요.','분류는 검색·검토 후보이며 의학적 적합성 판정 및 처방 아님.','전체 본문의 문장별 의학적 검토·이용조건 확인은 미완료.']}
    summary['original_workbook_reinspection']=reinspect
    save(out/'summary.json',summary);save(out/'input_manifest.json',{'files':inputs});print(json.dumps(summary,ensure_ascii=False,indent=2))

if __name__=='__main__': main()
