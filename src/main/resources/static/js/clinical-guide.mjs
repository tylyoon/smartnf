const host=document.getElementById('fc-clinical-check');
const kidney=host.querySelector('[data-renal-panel]');
const other=host.querySelector('[data-other-panel]');
const note=kidney.querySelector('[role=status]');
const viewer=host.querySelector('[data-clinical-result]');
const links={
    gout:['통풍','ACR 2020 통풍 지침','https://rheumatology.org/gout-guideline',
        '등록된 연구 시료는 퓨린 비교에 사용할 수 있습니다. 조리 음식과 고과당 옥수수 시럽 함유 여부는 자료가 부족합니다.'],
    kidney:['만성 신장질환','KDIGO 2024 §3.3, §3.11.5','https://kdigo.org/guidelines/ckd-evaluation-and-management/',
        '병기·투석·검사 추세 및 의료진 제한의 확인이 필요합니다.']
};
let token=0;
let renalState;
const element=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
const update=()=>{
    kidney.hidden=!document.querySelector('[data-guide-purpose=kidney][aria-pressed=true]');
    other.hidden=!document.querySelector('[data-guide-purpose=other][aria-pressed=true]');
    host.hidden=kidney.hidden&&other.hidden;
    comparison.hidden=comparison.dataset.topic==='gout'?(other.hidden||gout.hidden):kidney.hidden;
};
const form=kidney.querySelector('[data-renal-form]');
const references=kidney.querySelector('[data-renal-references]');
const fields=form.querySelector('[data-renal-fields]');
const compare=kidney.querySelector('[data-renal-compare]');
const comparison=document.querySelector('#fc-clinical-comparison');
const gout=other.querySelector('[data-gout-compare]');
const definitions=[
    ['stage','의료진이 확인한 병기',['UNKNOWN','G1','G2','G3A','G3B','G4','G5']],
    ['dialysis','투석 중'],
    ['clinicianReviewed','성인이며 의료진과 식사 조건 확인'],
    ['nutritionRisk','영양불량 또는 대사 불안정'],
    ['sodiumWasting','나트륨 소실성 신장질환']
];
for(const [key,label,values=['UNKNOWN','YES','NO']] of definitions){
    const control=document.createElement('select');
    control.name=key;
    const names={UNKNOWN:'미확인',YES:'예',NO:'아니요'};
    for(const value of values)control.add(new Option(names[value]||value,value));
    const field=element('label',label+' ');
    field.append(control);
    fields.append(field);
}
const weight=element('label','확인한 체중 (kg, 선택) ');
const weightInput=document.createElement('input');
Object.assign(weightInput,{name:'weightKg',type:'number',min:'1',max:'400',step:'0.01'});
weight.append(weightInput);
fields.append(weight);

function apply(state){
    renalState=state;
    form.hidden=false;
    form.reset();
    for(const [key] of definitions)form.elements[key].value=state.conditions?.[key]||'UNKNOWN';
    weightInput.value=state.conditions?.weightKg??'';
    references.replaceChildren();
    compare.hidden=!state.references.some(item=>item.nutrient==='sodium');
    compare.reset();comparison.replaceChildren();
    form.querySelector('[data-renal-withdraw]').disabled=!state.conditions;
    for(const item of state.references){
        const label=item.nutrient==='protein'?'단백질 참고량':'나트륨 참고 상한';
        const quantity=item.operator==='<'?'< '+item.value:item.value;
        references.append(element('li',label+' '+quantity+' '+item.unit+' · '+item.sourceSection));
    }
    note.textContent=state.conditions?(state.references.length?'저장한 조건에 적용되는 공식 참고 기준입니다. 식품 1건의 값은 하루 섭취 기준과 구분하세요.':'조건을 저장했습니다. 확인 부족 또는 예외 조건으로 참고 기준을 표시하지 않습니다.'):'저장한 조건이 없습니다.';
}
new MutationObserver(update).observe(document.getElementById('fc-purpose-buttons'),{subtree:true,attributes:true,attributeFilter:['aria-pressed']});
update();
if(location.hash==='#renal-food-conditions'&&kidney.hidden)document.querySelector('[data-guide-purpose=kidney]')?.click();
kidney.querySelector('button').addEventListener('click',async()=>{
    const request=++token;
    const owner=document.querySelector('header[data-account-key]')?.dataset.accountKey;
    if(!/^member:\d+$/.test(owner||'')){note.textContent='MyPage 항목 확인은 로그인 후 이용할 수 있습니다.';return;}
    try{
        const api=window.SmartNFHealthAPI;
        const consent=await api.request('/consent');
        if(request!==token)return;
        if(!consent.agreed){note.textContent='기존 건강정보 조회 동의가 필요합니다.';return;}
        const {profile}=await api.request('/profile');
        if(request!==token||kidney.hidden||document.querySelector('header[data-account-key]')?.dataset.accountKey!==owner)return;
        const state=await api.request('/renal-food');
        if(request!==token||kidney.hidden||document.querySelector('header[data-account-key]')?.dataset.accountKey!==owner)return;
        apply(state);
        const fields=profile?.fields||{};
        if(!state.conditions&&fields.weight?.[0])weightInput.value=fields.weight[0];
        const status=(label,key)=>label+' '+(fields[key]?.some(value=>value&&!['미확인','선택하지 않음'].includes(value))?'등록됨':'미확인');
        note.textContent=[note.textContent,status('체중','weight'),status('복약','medication'),status('의료진 제한','restriction'),
            '칼륨·인 상한은 아래 비교에만 사용하며 계정에 저장하지 않습니다.'].join(' · ');
    }catch{if(request===token)note.textContent='로그인과 건강정보 조회 동의를 확인해 주세요.';}
});
form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!renalState)return;
    const values=new FormData(form);
    const conditions=Object.fromEntries(definitions.map(([key])=>[key,values.get(key)]));
    conditions.weightKg=values.get('weightKg')?Number(values.get('weightKg')):null;
    const turn=++token;
    try{
        const state=await window.SmartNFHealthAPI.request('/renal-food',{revision:renalState.revision,consentVersion:renalState.version,agreed:values.has('agreed'),conditions});
        if(turn===token)apply(state);
    }catch(error){if(turn===token)note.textContent=error.message;}
});
form.querySelector('[data-renal-withdraw]').addEventListener('click',async()=>{
    if(!renalState)return;
    const turn=++token;
    try{
        const state=await window.SmartNFHealthAPI.request('/renal-food/withdraw',{revision:renalState.revision});
        if(turn!==token)return;
        apply(state);
        note.textContent='내부 활용 동의를 철회하고 저장된 조건을 지웠습니다.';
    }catch(error){note.textContent=error.message;}
});

const nutrientLabels={sodium:['나트륨','mg'],protein:['단백질','g'],potassium:['칼륨','mg'],phosphorus:['인','mg'],purine:['연구 시료 퓨린','mg']};
function draw(result,topic,portion){
    comparison.dataset.topic=topic;
    comparison.hidden=false;
    comparison.replaceChildren(element('p',portion+' g 비교 · '+(topic==='gout'?'연구 시료의 퓨린 함량 순으로 표시합니다.':'확인된 입력 상한만 적용했습니다.')),
        element('p',topic==='gout'?'연구 시료 실측값입니다. 연결한 국내 식품의 실측값으로 옮기지 않았습니다.':'섭취 기준의 영양량이 입력 상한 이내인 후보입니다. 전체 식사 제한과 별도로 확인하세요.'));
    for(const [kind,rows] of Object.entries(result.groups)){
        comparison.append(element('h4',(kind==='ingredient'?'식재료':'음식')+' 후보 '+rows.length+'건'));
        if(!rows.length){comparison.append(element('p',topic==='gout'&&kind==='dish'?'동일 조리법·분량으로 검증된 퓨린 자료가 없습니다.':'자료와 조건을 모두 확인한 후보가 없습니다.'));continue;}
        const renderList=items=>{
            const list=element('ol','');
            list.className='food-catalog-cards';
            for(const row of items){
                const values=Object.entries(row.amounts).filter(([,value])=>value!==null)
                    .map(([key,value])=>nutrientLabels[key][0]+' '+new Intl.NumberFormat('ko-KR',{maximumFractionDigits:3}).format(value)+' '+nutrientLabels[key][1]);
                const item=element('li','');
                item.className='food-representative';
                item.append(element('strong',row.name),element('small',values.join(' · ')));
                const link=element('a',' 원본 영양정보에서 확인·선택');
                link.href='/preview/health/foods?food='+encodeURIComponent(row.id);
                item.append(link);list.append(item);
            }
            return list;
        };
        comparison.append(renderList(rows.slice(0,5)));
        if(rows.length>5){const details=element('details','');details.append(element('summary','추가 후보 '+(rows.length-5)+'건'),renderList(rows.slice(5)));comparison.append(details);}
    }
    if(result.excluded.missing)comparison.append(element('p','필수 영양값 미확인으로 '+result.excluded.missing+'건 제외했습니다.'));
    if(result.excluded.source)comparison.append(element('p','기준량·원재료 또는 알레르기 조건을 확인할 수 없거나 일치하지 않아 '+result.excluded.source+'건 제외했습니다.'));
}
async function runComparison(topic,evaluate,portion,limits){
    const turn=++token;
    comparison.hidden=false;
    comparison.textContent='원본 영양정보를 비교하고 있습니다.';
    try{
        const result=await evaluate({portion,limits});
        if(turn!==token||(topic==='gout'?other.hidden:kidney.hidden))return;
        draw(result,topic,portion);
    }catch(error){if(turn===token)comparison.textContent=error.message;}
}
function compareWith(form,topic,evaluate){
    form.addEventListener('submit',async event=>{
        event.preventDefault();
        if(form.hidden)return;
        const portion=form.elements.portion.valueAsNumber;
        const limits=Object.fromEntries([...form.querySelectorAll('input[name]:not([name=portion])')].map(input=>[input.name,input.valueAsNumber]).filter(([,value])=>Number.isFinite(value)));
        await runComparison(topic,evaluate,portion,limits);
    });
}
compareWith(compare,'renal',input=>window.SmartNFCompareRenalFoods(input));
compareWith(gout,'gout',input=>window.SmartNFGoutSamples(input));
window.addEventListener('smartnf-allergy-change',()=>{token++;comparison.replaceChildren();});
window.addEventListener('pagehide',()=>{token++;renalState=null;form.reset();form.hidden=true;references.replaceChildren();compare.hidden=true;compare.reset();comparison.replaceChildren();note.textContent='';});
other.querySelector('form').addEventListener('submit',event=>{
    event.preventDefault();
    const input=other.querySelector('input');
    const name=input.value.trim().normalize('NFKC');
    const key=new Map([['통풍','gout'],['만성신장질환','kidney'],['만성콩팥병','kidney']]).get(name.replace(/\s/g,''));
    input.value='';
    viewer.replaceChildren();
    gout.hidden=key!=='gout';gout.reset();comparison.replaceChildren();update();
    if(!key){viewer.append(element('p','검증된 공식 기준을 등록하지 않은 질환입니다. 원본 영양정보를 비교할 수 있습니다.'));return;}
    const [title,source,url,limit]=links[key];
    const anchor=element('a',source);anchor.href=url;anchor.target='_blank';anchor.rel='noopener noreferrer';
    const criterion=key==='gout'?'핵심 확인: 퓨린 · 보조 확인: 고과당 옥수수 시럽':'핵심 확인: 나트륨 · 보조 확인: 단백질과 적용 조건';
    viewer.append(element('h4',title),element('p',criterion),element('p',limit),anchor);
    if(key==='gout'){const assay=element('a','Kaneko 외, 2014 표 3 · 식품별 퓨린 연구');assay.href='https://www.jstage.jst.go.jp/article/bpb/37/5/37_b13-00967/_html/-char/en';assay.target='_blank';assay.rel='noopener noreferrer';viewer.append(element('p','연구 시료의 비교 범위만 사용합니다.'),assay);}
    if(key==='gout')void runComparison('gout',window.SmartNFGoutSamples,100,{purine:Infinity});
    if(/^member:\d+$/.test(document.querySelector('header[data-account-key]')?.dataset.accountKey||'')){
        const focus=element('button','공식 자료에서 관련 항목 찾기');
        const result=element('p','공개 질환 분류와 공식 자료 항목만 사용합니다.');
        focus.type='button';
        focus.addEventListener('click',async()=>{
            focus.disabled=true;
            try{
                const response=await window.SmartNFHealthAPI.request('/diet-requirements/evidence-focus/'+key,{});
                result.textContent=(response.provider==='gemini'?'Gemini가 선택한 검증 자료 항목 · ':'등록된 공식 자료 항목 · ')+response.section;
            }catch(error){result.textContent=error.message;focus.disabled=false;}
        });
        viewer.append(focus,result);
    }
});
