'use strict';
(()=>{
 const F=window.SmartNFFoodFlow,A=window.SmartNFAllergy,R=window.SmartNFRecommendation,P=window.SmartNFFoodGuidePolicy;if(!F||!A||!R||!P||!document.getElementById('fc-recommend'))return;
 const accountKey=document.querySelector('header[data-account-key^="member:"]')?.dataset.accountKey;
 const managementUrl='/mypage/health/manage#guide';
 const E=F.el,$=id=>document.getElementById(id);let revision=0,dataPromise,sourceIndexPromise,kind='ingredient',category='전체',page=1,lastFingerprint='' ;const pageSize=5;let activeFood=null,viewConditions=[];const N=window.SmartNFNutrientGuide;
 window.SmartNFGuideSelectionContext=()=>viewConditions.slice();
 let eligibleSelection=new Set();
 window.SmartNFGuideFoodEligible=id=>eligibleSelection.has(id);
 const titles={all:'내 관리항목 적용',bp:'혈압 관리',diabetes:'혈당 관리',lipid:'혈중 지질 관리',weight:'체중 관리',kidney:'신장질환',other:'기타 만성질환',allergy:'알레르기'};
 const emptyAllergy={mode:'unset',allergens:[],other:false};
 let temporaryAllergy=emptyAllergy,appliedOther='',personal=null,personalState='',personalRequest=0;
 const careConditions={bp:'bp',glucose:'diabetes',lipid:'lipid',bmi:'weight'};
 const guideFields=new Set(['age','sex','referenceContext','conditions','restriction','medication','weightGoal','height','weight']);
 function currentAllergy(){
  let saved=emptyAllergy;
  if(accountKey){
   try{
    const local=A.profile();
    if(local.source==='health'&&sessionStorage.getItem('smartnf.account-boundary.v1')===accountKey)saved=local;
   }catch{}
  }
  const conditions=[saved,temporaryAllergy].filter(x=>x.mode==='has'||x.mode==='review'||x.other);
  if(!conditions.length)return saved;
  return {mode:conditions.some(x=>x.mode==='review')?'review':'has',allergens:[...new Set(conditions.flatMap(x=>x.allergens))],other:conditions.some(x=>x.other)};
 }
 function context(){return {care:personalEnabled?personal?.care:null,allergy:currentAllergy()};}
 const managementTopics=[...P.purposes,...P.holdPurposes];
 const manualTopics=new Set(['bp']),excludedPersonal=new Set();
 let personalEnabled=false;
 function activeTopics(){
  const loaded=personalEnabled?(personal?.plan.conditions||[]):[];
  return managementTopics.filter(id=>manualTopics.has(id)||(loaded.includes(id)&&!excludedPersonal.has(id)));
 }
 function decision(c){
  const topics=activeTopics();
  const conditions=P.purposes.filter(id=>topics.includes(id));
  const holdCard=topics.find(id=>P.holdPurposes.includes(id));
  if(holdCard)return P.resolve({allowed:false,conditions:[]},holdCard,c);
  if(personalEnabled&&personal&&!personal.plan.allowed)return personal.plan;
  if(!conditions.length)return {allowed:false,code:'no_topic',conditions:[],reason:'건강 관리 주제를 선택해 주세요.'};
  return {allowed:true,conditions,general:!(personalEnabled&&personal),warnings:personal?.plan.warnings||[]};
 }
 const stamp=c=>JSON.stringify([activeTopics(),personalEnabled,personalRequest,c.care,c.allergy]);
 function anchor(text,url){const a=E('a',text);a.href=url;return a;}
 async function applyPersonal(){
  const token=++personalRequest;
  personal=null;excludedPersonal.clear();
  personalState=accountKey?'loading':'guest';
  render();
  if(!accountKey)return;
  try{
   const api=window.SmartNFHealthAPI;
   if(!(await api.request('/consent')).agreed){if(token===personalRequest)personalState='consent';return;}
   if(token!==personalRequest)return;
   const {profile}=await api.request('/profile');
   if(token!==personalRequest)return;
   if(!profile){personalState='missing';return;}
   const {care}=await api.request('/care');
   if(token!==personalRequest)return;
   const verifiedCare=care?.profileId===profile.id&&!care.needsReview?{items:care.items}:null;
   const fields=Object.entries(profile.fields).filter(([name])=>guideFields.has(name)||/^(care_|symptoms_)/.test(name)).map(([name,values])=>({name,values}));
   let plan=R.plan({fields},verifiedCare,null);
   if(plan.allowed||plan.code==='no_supported_condition'){
    const supported=(verifiedCare?.items||[]).flatMap(item=>item.scopes.map(scope=>careConditions[scope])).filter(id=>id&&id!=='weight');
    const conditions=[...new Set([...plan.conditions,...supported])];
    if(conditions.length)plan={...plan,allowed:true,code:'bounded_guide',conditions,general:false};
   }
   const one=name=>fields.find(field=>field.name===name)?.values?.[0];
   personal={plan,care:verifiedCare,holdPotassium:one('medication')!=='해당 없음'||!!one('restriction'),
    fiber:plan.allowed?N.adultFiberReference(one('age'),one('sex'),one('referenceContext'),one('medication'),one('restriction')):null};
   personalState='ready';
  }catch(error){
   if(token===personalRequest)personalState=error.status===401?'guest':error.status===403?'consent':'error';
  }finally{if(token===personalRequest)render();}
 }
 function summary(c,p){
  const status=$('fc-purpose-status');status.replaceChildren();
  if(personalEnabled){
   const messages={loading:['관리항목을 확인하고 있습니다.'],guest:['내 관리항목 적용은 로그인 후 이용할 수 있습니다.','로그인','/login'],consent:['건강정보 활용 동의가 필요합니다.','MyPage 동의 관리','/mypage/consent'],missing:['MyPage에 등록된 건강정보가 없습니다.','MyPage 건강정보 관리',managementUrl],error:['관리항목을 불러오지 못했습니다. 카드를 다시 눌러 주세요.']};
   const message=messages[personalState];
   if(message){status.append(message[0]);if(message[1])status.append(' ',anchor(message[1],message[2]));}
   else if(p.allowed)status.append('동의한 관리항목을 적용했습니다. 개인별 치료 목표는 의료진과 확인하세요.');
  }
  for(const button of $('fc-purpose-buttons').querySelectorAll('[data-guide-purpose]')){
   button.setAttribute('aria-pressed',String(button.dataset.guidePurpose==='all'?personalEnabled:activeTopics().includes(button.dataset.guidePurpose)));
  }
  const allergy=$('fc-allergy-toggle');
  allergy.textContent='알레르기 항목'+(temporaryAllergy.mode==='unset'?'':' · '+temporaryAllergy.allergens.length+'개 적용');
  allergy.setAttribute('aria-expanded',String(!$('fc-allergy-panel').hidden));
  allergy.setAttribute('aria-pressed',String(temporaryAllergy!==emptyAllergy));
  $('fc-allergy-status').textContent=c.allergy.mode==='has'||c.allergy.mode==='review'
   ?'유발 식품 및 원재료 미확인 후보를 제외합니다. 실제 제품 표시와 교차 접촉을 확인하세요.':'알레르기 안전성을 확인한 목록이 아닙니다.';
  $('fc-weight-target').hidden=!activeTopics().includes('weight');
 }
 const topicGroup=$('fc-purpose-buttons');
 for(const id of ['all',...P.purposes,...P.holdPurposes,'allergy']){
  const button=E('button',titles[id]);button.type='button';
  if(id==='allergy'){
   button.id='fc-allergy-toggle';button.setAttribute('aria-controls','fc-allergy-panel');
   button.addEventListener('click',()=>{const panel=$('fc-allergy-panel');panel.hidden=!panel.hidden;if(!panel.hidden){
    for(const input of panel.querySelectorAll('input[name=allergen]'))input.checked=temporaryAllergy.allergens.includes(input.value);
    $('fc-allergy-other').value=appliedOther;
   }button.setAttribute('aria-expanded',String(!panel.hidden));});
  }else{
   button.dataset.guidePurpose=id;
   button.addEventListener('click',()=>{
    category='전체';page=1;
    if(id==='all'){
     personalEnabled=!personalEnabled;
     if(personalEnabled){applyPersonal();return;}
     personalRequest++;personal=null;personalState='';excludedPersonal.clear();
    }else if(activeTopics().includes(id)){
     manualTopics.delete(id);
     excludedPersonal.add(id);
    }else{
     manualTopics.add(id);
     excludedPersonal.delete(id);
    }
    render();
   });
  }
  topicGroup.append(button);
 }
 const allergyForm=$('fc-allergy-panel');
 for(const [code,name] of Object.entries(A.labels)){
  const label=E('label'),checkbox=E('input');checkbox.type='checkbox';checkbox.name='allergen';checkbox.value=code;
  label.append(checkbox,name);$('fc-allergy-options').append(label);
 }
 allergyForm.addEventListener('submit',event=>{
  event.preventDefault();
  const checked=[...allergyForm.querySelectorAll('input[name="allergen"]:checked')].map(input=>input.value);
  const other=$('fc-allergy-other').value.trim(),parsed=other?A.fromText(other):emptyAllergy;
  const allergens=[...new Set([...checked,...parsed.allergens])];
  temporaryAllergy=other||allergens.length?{mode:other&&parsed.mode!=='has'?'review':'has',allergens,other:!!other&&parsed.mode!=='has'}:emptyAllergy;
  appliedOther=other;
  allergyForm.hidden=true;$('fc-allergy-toggle').focus();
  page=1;render();
 });
 allergyForm.addEventListener('reset',event=>{event.preventDefault();for(const input of allergyForm.querySelectorAll('input')){if(input.type==='checkbox')input.checked=false;else input.value='';}});
 window.addEventListener('pagehide',()=>{personalRequest++;personal=null;temporaryAllergy=emptyAllergy;});
 function criteria(p,d){
  const host=$('fc-criteria');host.replaceChildren();
  const topics=activeTopics();
  if(!topics.length){host.append(E('p','건강 관리 주제를 선택하면 식품 선택 기준을 볼 수 있습니다.','fn-muted'));return;}
  for(const id of topics){
   const card=E('article',undefined,'fc-criterion fc-topic-criterion');card.dataset.criterionTopic=id;
   card.append(E('h3',titles[id]));
   N.renderTopic(card,id,{fiber:personalEnabled&&p.allowed?personal?.fiber:null,
    holdPotassium:topics.includes('kidney')||topics.includes('other')||personalEnabled&&(!p.allowed||personal?.holdPotassium)});
   const guidance=d.condition_guidance[id];
   if(!guidance){
    if(id!=='kidney'&&p.holdCard!==id)card.append(E('p','검증된 정량 기준은 아직 제공되지 않습니다.','fn-muted'));
    const refs=E('details');refs.append(E('summary','선택 근거 및 자료 출처'));N.appendTopicReferences(refs,id);card.append(refs);
    host.append(card);continue;
   }

   const refs=E('details');refs.append(E('summary','선택 근거 및 자료 출처'),E('p',guidance.purpose),E('p',guidance.limit));
   N.appendTopicReferences(refs,id);
   for(const id of guidance.source_ids)refs.append(sourceLink(d.sources[id]));
   card.append(refs);host.append(card);
  }
  if(host.querySelector('.food-gauge'))host.append(E('p','반원은 참고 기준을 구분하는 표시입니다.','fn-muted'));
  if(personalEnabled&&personal&&p.warnings?.length)host.append(E('p',p.warnings.join(' · '),'fc-warn'));

 }
 function hold(reason,empty=false,title=null,clinical=false){const box=$('fc-hold');box.hidden=false;box.replaceChildren(E('h3',title||(empty?'조건에 맞는 후보가 없습니다.':'식품 후보 안내를 잠시 보류합니다.')),E('p',reason));if(!clinical)box.append(anchor('건강정보·개인 제한 확인',managementUrl));box.append(anchor('원본 영양정보 비교','/preview/health/foods'));}

 async function load(){if(!dataPromise)dataPromise=Promise.all(['/js/data/recommendation-guide-v1.json','/js/data/food-nutrition/guide-manifest.json'].map(async url=>{const r=await fetch(url,{credentials:'same-origin'});if(!r.ok)throw Error('추천 자료를 불러오지 못했습니다.');return r.json();})).then(async([d,m])=>{R.validate(d);const q=await window.SmartNFFoodDataQuality.read();if(d.quality_version!==q.version)throw Error('자료 검토 버전이 다릅니다. 업데이트 파일을 함께 적용해 주세요.');if(d.nutrition_version!==m.version)throw Error('영양정보 버전과 추천 자료가 다릅니다. 업데이트 파일을 함께 적용해 주세요.');await window.SmartNFFoodTaxonomy.ready(m.version);return d;}).catch(e=>{dataPromise=null;throw e;});return dataPromise;}
 const values={energy:['열량','kcal'],carbohydrate:['탄수화물','g'],sugars:['당류','g'],protein:['단백질','g'],fat:['지방','g'],fiber:['식이섬유','g'],sodium:['나트륨','mg'],saturated_fat:['포화지방','g'],trans_fat:['트랜스지방','g'],potassium:['칼륨','mg'],phosphorus:['인','mg']};

 function sourceLink(s){const a=E('a',s.publisher+' · '+s.title+' ↗');const url=new URL(s.url);if(url.protocol!=='https:'||!['health.kdca.go.kr','www.amc.seoul.kr','www.diabetes.or.kr'].includes(url.hostname))throw Error('출처 주소를 확인할 수 없습니다.');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';return a;}
 const catalog=()=>window.SmartNFFoodCatalogUI;
 let visualizer;
 function detailCard(r,d,p,c){const node=E('article',undefined,'fc-detail-card');
  const links=R.explain(d,r,p.conditions);
  const explanation=E('details');explanation.append(E('summary','자료 출처와 선택 근거'));
  for(const link of links){
   const cond=link.condition,block=E('section');block.dataset.conditionEvidence=cond;
   block.append(E('h4',d.conditions[cond].label),E('p',link.reason),E('p',link.limit,'fn-muted'));
   for(const ref of link.sources){const source=d.sources[ref.source_id];block.append(sourceLink(source),E('small',source.section+' · '+source.checked_at));}
   explanation.append(block);
  }
  explanation.append(E('p','원본 식품명: '+r.name),E('small','식품코드 '+r.source_code));node.append(explanation);
  const core=[...new Set(p.conditions.flatMap(topic=>R.metrics[topic].required))];
  const ancillary=[...new Set(p.conditions.flatMap(topic=>R.metrics[topic].order.map(([key])=>key)))].filter(key=>!core.includes(key));
  for(const [title,keys] of [['기본 확인',core],['보조 비교',ancillary]]){
   if(!keys.length)continue;
   const labels=keys.map(key=>{
    const value=N.number(r,key),[name,unit]=values[key];
    return name+' '+(value===null?'자료 없음':value.toLocaleString('ko-KR')+' '+unit);
   });
   node.append(E('p',title+' · '+N.baseLabel(r)+' · '+labels.join(' · '),'fn-muted'));
  }
  for(const reason of new Set(links.map(link=>link.reason)))node.append(E('p',reason,'fc-reason-label'));
  if(r.food_note)node.append(E('p',r.food_note,'fn-muted'));
  if(P.kind(r)==='dish')node.append(E('p','실제 제품의 원재료·배합과 제공량을 확인하세요.','fn-muted'));
  const actions=E('div',undefined,'fc-detail-pick'),button=E('button'),notice=E('p',undefined,'fc-detail-status');notice.setAttribute('role','status');button.type='button';button.className='fc-select';button.dataset.selectFood=r.id;
  const update=()=>{const selected=F.selection().items.some(x=>x.id===r.id);button.textContent=p.demo?'가상 예시 · 계획 저장 제외':selected?'✓ 선택됨 · 선택 해제':'나의 선택에 담기';button.setAttribute('aria-pressed',String(selected));button.disabled=!!p.demo;};update();actions.append(button,notice);
  button.addEventListener('click',async()=>{button.disabled=true;button.textContent='선택 확인 중…';try{const now=context(),currentPlan=decision(now),before=stamp(now);if(!currentPlan.allowed||JSON.stringify(currentPlan.conditions)!==JSON.stringify(p.conditions))throw Error('건강 조건이 바뀌었습니다. 목록을 다시 확인해 주세요.');const record=await F.record(r.id,d.nutrition_version);if(record.name!==r.name||JSON.stringify(record.nutrients)!==JSON.stringify(r.nutrients))throw Error('최신 영양자료와 다릅니다. 목록을 다시 불러오세요.');if(!A.inspect(record,now.allergy).allowed)throw Error('변경된 알레르기 조건으로 선택할 수 없습니다.');if(stamp(context())!==before)throw Error('선택 조건이 변경되었습니다. 다시 확인해 주세요.');const related=(now.care?.items||[]).filter(x=>x.scopes.some(s=>currentPlan.conditions.includes({bp:'bp',lipid:'lipid',glucose:'diabetes',bmi:'weight'}[s])));F.toggle(record,currentPlan.general?'manual':'recommendation',currentPlan.general?[]:related);notice.textContent='';F.message('');}catch(error){notice.textContent=error.message;}finally{update();}});
  node.append(actions);return node;
 }
 function syncSelection(){const ids=new Set(F.selection().items.map(x=>x.id));document.querySelectorAll('[data-select-food]').forEach(b=>{if(b.disabled)return;const selected=ids.has(b.dataset.selectFood);b.textContent=selected?'✓ 선택됨 · 선택 해제':'나의 선택에 담기';b.setAttribute('aria-pressed',String(selected));});}
 const accordion=catalog().accordion($('fc-food-detail'),null,()=>{activeFood=null;});
 function showFood(r,d,p,c,reason){
  activeFood=r.id;
  const detail=$('fc-nutrient-detail'),standards=E('div');
  const heading=E('h3',window.SmartNFFoodTaxonomy.concise(r));
  detail.replaceChildren(heading,E('p',N.baseLabel(r)||'기준량 미확인','fn-muted'));
  const title=catalog().detailHeading(heading),materials=catalog().materials(detail);
  visualizer??=catalog().visualizer();
  visualizer(detail,r,A.inspect(r,c.allergy),p.conditions,materials);
  detail.append(materials);
  N.renderFood(standards,r,p.conditions,false);const all=E('details');all.append(E('summary','건강 주제별 기준 보기'),standards);
  standards.firstElementChild?.remove();
  if(!r.id.startsWith('mfds_recipes:')&&N.baseLabel(r))materials.append(catalog().allNutrients(r));
  if(p.conditions.length)materials.append(all);catalog().appendOriginals(materials,$('fc-food-detail'));
  if(P.kind(r)==='dish'&&r.related_recipe?.recipe_id&&r.related_recipe?.ingredients_raw){
   const recipe=r.related_recipe,reference=E('details');
   reference.append(E('summary','참고 레시피 보기'),E('p',recipe.ingredients_raw),
    E('p','일치하는 이름의 참고 레시피입니다. 실제 음식의 원재료를 확인할 때는 제품 표시를 이용하세요.','fn-muted'));
   if(recipe.source)reference.append(E('small',recipe.source+' · '+recipe.recipe_id));
   materials.append(reference);
  }
  const actions=detailCard(r,d,p,c);const refs=actions.querySelector('details');refs?.append(E('p','대표값 선정 근거: '+reason));if(refs)materials.append(refs);
  const select=actions.querySelector('button');if(select)title.append(select);$('fc-detail-actions').replaceChildren(actions);
 }
 let rawCandidates;
 function extraCandidates(index,data){
  if(!rawCandidates){
   const known=new Set(data.foods.map(row=>row.id));
   const rows=index.filter(row=>!known.has(row.id)&&P.purposes.some(topic=>R.rawSource(row,topic)));
   rawCandidates=F.recordsFor(rows,data.nutrition_version).then(records=>records.map(record=>R.candidate(record)))
     .catch(error=>{rawCandidates=null;throw error;});
  }
  return rawCandidates;
 }


 window.SmartNFCompareRenalFoods=async ({portion=100,limits})=>{
  const before=stamp(context()),allergy=currentAllergy();
  const data=await load();
  if(before!==stamp(context()))throw Error('식품 비교 조건이 변경되었습니다. 다시 조회하세요.');
  const result=R.evaluateClinical(data.foods,{
   portion,limits,order:['sodium'],
   eligible:row=>P.kind(row)===row.kind&&/100\s*g/i.test(row.basis||row.basis_raw||'')&&
    (row.kind==='ingredient'||row.related_recipe?.relation==='해당 레시피의 원문 재료·조리법'&&!!row.related_recipe.ingredients_raw)&&A.inspect(row,allergy).allowed,
   read:(row,key)=>{
    if(key!=='phosphorus')return N.number(row,key);
    const value=row.nutrients?.phosphorus;
    return value?.unit==='mg'&&['numeric','quoted_or_calculated'].includes(value.status)?value.value:null;
   },
   group:row=>window.SmartNFFoodTaxonomy.classify(row).name
  });
  return result;
 };

 window.SmartNFGoutSamples=async ({limits,portion})=>{
  const before=stamp(context()),allergy=currentAllergy();
  const samples=await fetch('/js/data/clinical-purines-v1.json',{credentials:'same-origin'}).then(response=>{
   if(!response.ok)throw Error('퓨린 연구 자료를 확인하지 못했습니다.');
   return response.json();
  });
  const originals=await F.index('rda_10_4');
  if(before!==stamp(context()))throw Error('식품 비교 조건이 변경되었습니다. 다시 조회하세요.');
  const byId=new Map(originals.map(row=>[row.id,row]));
  return R.evaluateClinical(samples.rows,{portion,limits,order:['purine'],
   eligible:sample=>{
    const original=byId.get(sample.id);
    return original?.name===sample.catalogueName&&sample.basis==='mg/100g'&&A.inspect(original,allergy).allowed;
   },read:sample=>sample.purine,group:sample=>sample.id});
 };

 async function render(){F.setScope(kind);const token=++revision;let c,p;try{c=context();p=decision(c);summary(c,p);}catch{p={allowed:false,conditions:[],reason:'확정 정보를 읽지 못했습니다. 건강정보에서 확인해 주세요.'};}
  accordion.close();const host=$('fc-recommend');host.replaceChildren();activeFood=null;viewConditions=[];eligibleSelection=new Set();window.dispatchEvent(new Event('smartnf-guide-purpose'));$('fc-kind-filters').replaceChildren();$('fc-filters').replaceChildren();$('fc-pagination').replaceChildren();$('fc-criteria').replaceChildren();$('fc-retry').hidden=true;$('fc-hold').hidden=true;
  $('fc-category-credits').hidden=true;
  $('fc-recommend-note').textContent=p.allowed?'근거와 식품 자료를 확인하고 있습니다…':p.reason;
  try{const d=await load();if(token!==revision)return;if(c)criteria(p,d);if(!p.allowed){$('fc-recommend-note').textContent='';if(p.holdCard==='kidney')hold('위 기준 영역에서 먹을 분량과 확인된 상한을 적용하세요. 확인할 수 없는 영양 항목은 원본을 확인하세요.',false,'신장질환 · 원본 식품 비교',true);else if(p.holdCard==='other')hold('위 기준 영역에서 질환별 공식 자료를 확인하세요. 식품별 필수 영양값이 부족하면 원본을 직접 비교할 수 있습니다.',false,'기타 만성질환 · 공식 자료와 식품 비교',true);else hold(p.reason);return;}viewConditions=p.conditions.slice();window.dispatchEvent(new Event('smartnf-guide-purpose'));if(stamp(context())!==stamp(c))return render();
   const fingerprint=stamp(c);
   sourceIndexPromise??=Promise.all([F.index('rda_10_4'),F.index('mfds_dishes')]).then(groups=>groups.flat()).catch(error=>{sourceIndexPromise=null;throw error;});
   const ids=await sourceIndexPromise;if(token!==revision||stamp(context())!==fingerprint)return;
   const reviewed=new Map(d.foods.map(row=>[row.id,row]));
   const extra=await extraCandidates(ids,d);if(token!==revision||stamp(context())!==fingerprint)return;
   const originals=new Map(ids.map(row=>[row.id,row]));
   const candidates=[...ids.map(row=>reviewed.get(row.id)).filter(Boolean),...extra].filter(row=>P.kind(row)===kind);
   const result=R.evaluate(candidates,p.conditions,c.allergy,A.inspect,row=>originals.get(row.id)?.group||row.category||'');
   const represented=result.foods;
   if(lastFingerprint!==fingerprint){category='전체';page=1;lastFingerprint=fingerprint;}

   eligibleSelection=new Set(represented.map(row=>row.id));F.trays();window.dispatchEvent(new Event('smartnf-guide-purpose'));
   for(const [value,label] of [['ingredient','식재료·조리 전/후'],['dish','음식·조리·가공']]){

    const button=E('button',label);button.type='button';button.dataset.guideKind=value;
    button.setAttribute('aria-pressed',String(kind===value));button.addEventListener('click',()=>{kind=value;F.setScope(value);category='전체';page=1;render();});
    $('fc-kind-filters').append(button);
   }
   const byKind=represented;
   const mapping=window.SmartNFFoodCategories,source=kind==='dish'?'mfds_dishes':'rda_10_4';
   const members=new Map();
   const grouped=catalog().group(byKind);
   for(const entry of grouped){
    const row=entry.rows[0],id=mapping.rowCategory(source,originals.get(row.id)||row);
    if(!members.has(id))members.set(id,[]);
    members.get(id).push(entry);
   }
   const groupsByCategory=new Map([['전체',grouped],...members]);
   if(!groupsByCategory.has(category))category='전체';
   catalog().photoCategories($('fc-filters'),$('fc-category-credits'),source,category==='전체'?'':category,
    id=>(groupsByCategory.get(id||'전체')||[]).length,id=>{category=id||'전체';page=1;render();},true);
   for(const button of $('fc-filters').querySelectorAll('button'))button.dataset.recommendCategory=button.dataset.category||'전체';
   const groups=groupsByCategory.get(category),paged=catalog().pageSlice(groups,page-1,pageSize),visible=paged.items;
   page=paged.current+1;
   $('fc-recommend-note').textContent=(p.general?'일반 정보 · ':'입력 조건 함께 반영 · ')+p.conditions.map(x=>titles[x]).join(' + ')+'. 원재료와 실제 분량을 확인하세요.';

   if(!groups.length){
    $('fc-recommend-note').textContent='';
    const stage=result.stages;
    const reasons=[];
    if(stage.composition)reasons.push('원재료를 확인할 수 없는 '+stage.composition+'건');
    if(stage.allergen)reasons.push('알레르기 조건과 일치한 '+stage.allergen+'건');
    if(stage.missing)reasons.push('필수 영양수치·기준량을 확인할 수 없는 '+stage.missing+'건');
    hold(reasons.length?reasons.join(' 및 ')+'을 제외했습니다. 이 종류의 추천 후보를 표시할 수 없습니다.':'이 종류에서 선택한 건강 주제의 근거가 함께 확인된 후보가 없습니다.',true);return;
   }
   for(const [rank,entry] of visible.entries()){
    const card=accordion.card(entry,(row,reason)=>showFood(row,d,p,c,reason));
    const row=entry.rows[0],link=R.explain(d,row,p.conditions)[0];
    if(link){
     const measures=[...new Set(p.conditions.flatMap(topic=>[...R.metrics[topic].required,...R.metrics[topic].order.map(([key])=>key)]))].map(key=>{
      const value=N.number(row,key),[label,unit]=values[key];
      return label+' '+(value===null?'자료 없음':value.toLocaleString('ko-KR')+' '+unit);
     });
     card.querySelector('.food-representative-toggle').append(E('span',(paged.current*pageSize+rank+1)+'위 · '+N.baseLabel(row)+' · '+measures.join(' · '),'fc-visible-reason'));
    }
    host.append(card);
   }
   host.scrollTop=0;syncSelection();
   if(groups.length){
    const pager=$('fc-pagination'),previous=E('button','이전'),next=E('button','다음');
    previous.type=next.type='button';previous.disabled=page===1;next.disabled=page===paged.total;
    previous.addEventListener('click',()=>{page--;render();});next.addEventListener('click',()=>{page++;render();});
    pager.append(previous,E('span',page+' / '+paged.total),next);
   }
  }catch{if(token!==revision)return;host.replaceChildren();$('fc-kind-filters').replaceChildren();$('fc-filters').replaceChildren();$('fc-pagination').replaceChildren();if(!$('fc-criteria').children.length)$('fc-criteria').append(E('p','기준 자료를 확인하지 못했습니다. 다시 불러와 주세요.'));$('fc-recommend-note').textContent='식품 후보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.';$('fc-retry').hidden=false;}
 }
 $('fc-retry').addEventListener('click',()=>{dataPromise=null;render();});window.addEventListener('smartnf-food-selection',syncSelection);for(const name of ['smartnf-allergy-change','smartnf-health-confirmed','smartnf-care-change'])window.addEventListener(name,render);window.addEventListener('pageshow',render);render();
})();
