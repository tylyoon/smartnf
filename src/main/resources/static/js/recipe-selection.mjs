import {mountConsultations} from './diet-consultations.mjs';
import {preferences} from './diet-handoff.mjs';

const root=document.querySelector('#recipe-selection');
const form=document.querySelector('#recipe-finder');
const api=(path,data)=>window.SmartNFHealthAPI.request('/recipe-selection'+path,data);
const labels={bp:'혈압 관리',diabetes:'혈당 관리',lipid:'혈중 지질 관리',weight:'체중 관리'};
const scope={GENERAL:'일반',HEALTH:'건강관리'};
const normalized=name=>name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const nutrients={energy:['열량','kcal'],protein:['단백질','g'],carbohydrate:['탄수화물','g'],fat:['지방','g'],
    sodium:['나트륨','mg'],sugars:['당류','g'],fiber:['식이섬유','g'],saturated_fat:['포화지방','g']};
const node=(tag,text)=>{
    const element=document.createElement(tag);
    if(text)element.textContent=text;
    return element;
};

function memberFetch(path,body) {
    const header=document.querySelector('meta[name="_csrf_header"]').content;
    return fetch('/api/me/health/recipe-selection'+path,{
        method:'POST',cache:'no-store',credentials:'same-origin',
        headers:{Accept:'application/json','Content-Type':'application/json',
            [header]:document.querySelector('meta[name="_csrf"]').content,
            'X-SmartNF-Account':document.querySelector('header[data-account-key]')?.dataset.accountKey||''},
        body:JSON.stringify(body)
    }).then(async response=>{
        if(response.redirected||!response.ok) {
            const error=new Error(({400:'선택이나 입력을 확인해 주세요.',401:'다시 로그인해 주세요.',
                403:'저장 동의와 로그인 상태를 확인해 주세요.',404:'저장된 출처 또는 생성 결과를 찾지 못했습니다.',409:'저장 기록이나 안전 조건이 바뀌었습니다. 다시 조회해 주세요.',
                422:'선택한 식품을 모두 사용하거나 필수 조건을 지키는 레시피를 확인하지 못했습니다. 조건을 확인하고 다시 선택해 주세요.',
                429:'무료 호출 한도에 도달했습니다. 잠시 후 실패 항목만 다시 시도해 주세요.',
                503:'Gemini 설정 또는 무료 호출 가능 상태를 확인해 주세요.'})[response.status]||
                '생성 또는 저장 응답을 확인하지 못했습니다. 같은 요청을 다시 시도해 주세요.');
            error.status=response.status;
            throw error;
        }
        return await response.json();
    });
}

function describePurpose(choice) {
    const purpose=choice.management.map(code=>labels[code]).filter(Boolean).join(' · ');
    return [scope[choice.scope]||'분류 미확인',purpose||(choice.scope==='HEALTH'?'관리 목적 미확인':'')].filter(Boolean).join(' · ');
}

export function describeChoice(choice) {
    return [describePurpose(choice),
        choice.basis,choice.source,choice.version,choice.id,
        Object.entries(nutrients).filter(([key])=>choice.nutrients?.[key]!=null)
            .map(([key,[name,unit]])=>name+' '+choice.nutrients[key]+' '+unit).join(' · ')].filter(Boolean).join(' · ');
}

if(root&&form){
    const find=selector=>root.querySelector(selector);
    const date=find('[data-selection-date]');
    const foods=find('[data-selection-foods]');
    const choicePanel=find('[data-selection-choice]');
    const consultationPanel=find('[data-selection-consultation]');
    const countField=find('[data-selection-count-field]');
    const count=find('[data-selection-count]');
    const options=find('[data-selection-options]');
    let day, consultation, savedConsultation;
    let request=0;
    let mode='ingredients';
    const query=new URLSearchParams(location.search);
    date.value=/^\d{4}-\d{2}-\d{2}$/.test(query.get('choiceDate')||'')?query.get('choiceDate'):
        new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    const checked=()=>[...foods.querySelectorAll('input:checked')]
        .map(input=>!input.disabled&&day?.choices.find(item=>item.key===input.value)).filter(Boolean);
    const textItems=id=>document.getElementById(id).value.split(/[,，;]/).map(value=>value.trim()).filter(Boolean);
    const recipePreferenceLabel = code => code === 'dinner' ? '저녁 메뉴로 추천' : preferences[code]?.label;
    function hasRecipeTarget() {
        return checked().some(item => mode !== 'ingredients' || item.kind === 'ingredient')
            || mode === 'ingredients' && textItems('recipe-ingredients').length > 0
            || mode === 'food-name' && textItems('recipe-food-name').length > 0;
    }
    function activeConsultation() {
        if (!savedConsultation || !hasRecipeTarget()) return savedConsultation;
        const activePreferences = savedConsultation.preferences.filter(code => code !== 'dinner');
        return activePreferences.length ? {...savedConsultation, preferences:activePreferences} : undefined;
    }
    function payload(settings) {
        return {date:day?.date??null,revision:day?.revision??null,keys:checked().filter(item=>mode!=='ingredients'||item.kind==='ingredient').map(item=>item.key),
            ingredients:mode==='ingredients'?textItems('recipe-ingredients'):[],
            dishes:mode==='food-name'?textItems('recipe-food-name'):[],
            consultation:activeConsultation(), count:Number(count.value), settings};
    }
    function describe(){
        const input=payload();
        const items=checked();
        const ingredients=items.some(item=>item.kind==='ingredient')||input.ingredients.length;
        const savedDishes=items.filter(item=>item.kind==='dish');
        const dishes=new Set(savedDishes.map(item=>item.id+':'+item.version)).size+
            new Set(input.dishes.map(normalized).filter(name=>!savedDishes.some(item=>normalized(item.name)===name))).size;
        const hasTarget=Boolean(ingredients||dishes);
        countField.hidden=hasTarget||!input.consultation;
        const expected=hasTarget?Number(Boolean(ingredients))+dishes:input.consultation?Number(count.value):0;
        const dinnerOption = options.querySelector('input[value="dinner"]');
        if (dinnerOption) {
            dinnerOption.disabled = hasTarget;
            dinnerOption.closest('label').hidden = hasTarget;
        }
        if (savedConsultation) {
            const applied = find('[data-selection-applied]');
            applied.textContent = input.consultation
                ? applied.dataset.source + ' · ' + input.consultation.preferences.map(recipePreferenceLabel).join(' · ')
                : '저녁 메뉴 조건은 음식이나 재료를 지정하지 않은 자동 추천에만 적용됩니다.';
        }
        find('[data-selection-summary]').textContent='저장 식품 '+items.length+'개 · 생성 예정 '+expected+'개';
    }
    function changed() {
        document.getElementById('recipe-ai-consent').checked=false;
        window.dispatchEvent(new Event('smartnf-recipe-scope-change'));
        describe();
    }
    function clearFoods() { ++request; day=undefined; foods.replaceChildren(); changed(); }
    async function read(){
        clearFoods();
        const id=request, value=date.value;
        if(!value)return;
        const status=find('[data-selection-choice-status]');
        status.textContent='저장한 식품을 불러오고 있습니다.';
        try{
            const result=await api('/choices?date='+encodeURIComponent(value));
            if(id!==request||date.value!==value)return;
            day=result;
            for(const [kind,title] of [['ingredient','식품·식재료'],['dish','음식·조리식품'],['review','분류 확인 필요']]){
                const choices=day.choices.filter(item=>item.kind===kind);
                if(!choices.length)continue;
                const group=node('fieldset');
                group.dataset.choiceKind=kind;
                group.hidden=mode==='ingredients'&&kind!=='ingredient';
                group.append(node('legend',title+' '+choices.length+'개'));
                for(const choice of choices){
                    const row=node('label'),input=node('input');
                    const unavailable=kind==='review'||!scope[choice.scope]||choice.scope==='HEALTH'&&!choice.management.length;
                    Object.assign(input,{type:'checkbox',value:choice.key});
                    input.dataset.unavailable=String(unavailable);
                    input.dataset.ordinaryIngredient=String(kind==='ingredient'&&choice.scope==='GENERAL');
                    input.disabled=unavailable||mode==='ingredients'&&input.dataset.ordinaryIngredient!=='true';
                    row.append(input,node('span',choice.name));
                    const origin=node('details');
                    origin.className='recipe-choice-origin';
                    origin.append(node('summary','영양정보·출처'),node('small',describeChoice(choice)));
                    group.append(row,node('small',describePurpose(choice)),origin);
                }
                foods.append(group);
            }
            status.textContent=value+(day.choices.length?' · 생성에 사용할 식품만 선택하세요.':' · 오늘의 선택에 저장한 식재료·음식이 없습니다.');
        }catch(error){if(id===request)status.textContent=error.message;}
    }
    const calendar = document.getElementById('recipe-choice-calendar');
    const days = calendar.querySelector('[data-calendar-days]');
    const calendarStatus = calendar.querySelector('[data-calendar-status]');
    const consultationRead = consultationPanel.querySelector('[data-consultation-read]');
    const consultationDate = consultationRead.querySelector('input[type="date"]');
    let calendarMonth, calendarRequest = 0, calendarMode;
    const calendarNames = {choice:'오늘의 선택', consultation:'오늘의 상담'};
    async function renderCalendar() {
        const id = ++calendarRequest;
        const month = calendarMonth.toISOString().slice(0,7);
        const firstWeekday = calendarMonth.getUTCDay();
        const lastDay = new Date(Date.UTC(calendarMonth.getUTCFullYear(), calendarMonth.getUTCMonth()+1, 0)).getUTCDate();
        const last = month+'-'+String(lastDay).padStart(2,'0');
        calendar.querySelector('[data-calendar-month]').textContent = month;
        days.replaceChildren();
        calendarStatus.textContent = '저장 날짜를 확인하고 있습니다.';
        let counts;
        try {
            const consultationCalendar = calendarMode === 'consultation';
            const path = consultationCalendar ? '/diet-requirements/consultations/counts' : '/plans/range';
            const rows = await window.SmartNFHealthAPI.request(path+'?from='+month+'-01&to='+last);
            counts = new Map(rows.map(row=>[row.date,consultationCalendar ? row.count : row.choice]));
        } catch {
            if (id === calendarRequest) calendarStatus.textContent = '저장 여부를 확인하지 못했습니다. 날짜를 골라 직접 조회할 수 있습니다.';
        }
        if (id !== calendarRequest || !calendar.open) return;
        if (counts) calendarStatus.textContent = '';
        for (const weekday of ['일','월','화','수','목','금','토']) days.append(node('span',weekday));
        for (let i=0;i<firstWeekday;i++) days.append(node('span'));
        for (let i=1;i<=lastDay;i++) {
            const value = month+'-'+String(i).padStart(2,'0');
            const count = counts?.get(value) || 0;
            const button = node('button',String(i));
            button.type = 'button';
            if (count) button.dataset.hasChoices = 'true';
            button.setAttribute('aria-label', value+(counts ? ' · '+calendarNames[calendarMode]+' '+count : ''));
            button.addEventListener('click',()=>{
                calendar.close();
                if (calendarMode === 'choice') {
                    date.value = value;
                    void read();
                } else {
                    consultationDate.value = value;
                    consultationPanel.open = true;
                    consultationRead.querySelector('button').click();
                }
            });
            days.append(button);
        }
    }
    calendar.querySelector('[data-calendar-close]').addEventListener('click',()=>calendar.close());
    for (const button of calendar.querySelectorAll('[data-calendar-move]')) {
        button.addEventListener('click',()=>{
            calendarMonth.setUTCMonth(calendarMonth.getUTCMonth()+Number(button.dataset.calendarMove));
            void renderCalendar();
        });
    }
    for (const modeName of Object.keys(calendarNames)) {
        form.querySelector('[name="recipe-mode"][value="'+modeName+'"]').addEventListener('click',()=>{
            if (calendar.open) return;
            calendarMode = modeName;
            calendar.querySelector('h3').textContent = calendarNames[modeName]+' 날짜';
            calendar.querySelector('[data-calendar-legend]').textContent = '빨간색 날짜에 '+calendarNames[modeName]+' 기록이 있습니다.';
            const selected = modeName === 'consultation' ? consultationDate.value || date.value : date.value;
            calendarMonth = new Date(selected.slice(0,7)+'-01T00:00:00Z');
            calendar.showModal();
            void renderCalendar();
        });
    }
    foods.addEventListener('change',changed);
    count.addEventListener('change',changed);
    function chooseConsultation(version,item){
        consultation={version,item};
        options.replaceChildren(...version.preferences.filter(code=>preferences[code]).map(code=>{
            const row=node('label'),input=node('input');
            Object.assign(input,{type:'checkbox',value:code,checked:savedConsultation?.id===version.id&&savedConsultation?.version===version.version&&savedConsultation.preferences.includes(code)});
            row.append(input,node('span',recipePreferenceLabel(code)));
            return row;
        }));
        find('[data-selection-preferences]').hidden=false;
        describe();
    }
    mountConsultations(consultationPanel.querySelector('[data-consultations]'),chooseConsultation,{loadOnOpen:false});
    async function useHandoff(id,version){
        if(!id||!Number.isSafeInteger(version)||version<1)return;
        const control=form.querySelector('[name=recipe-mode][value=consultation]');
        control.checked=true;control.dispatchEvent(new Event('change',{bubbles:true}));
        try{
            const item=await window.SmartNFHealthAPI.request('/diet-requirements/consultations/'+encodeURIComponent(id)+'/'+version);
            chooseConsultation(item.requirement,item);
        }catch(error){find('[data-selection-applied]').textContent=error.message;}
    }
    void useHandoff(query.get('requirement'),Number(query.get('version')));
    find('[data-selection-apply]').addEventListener('click',()=>{
        const selected=[...options.querySelectorAll('input:checked:not(:disabled)')].map(input=>input.value);
        if(!consultation||!selected.length){
            find('[data-selection-applied]').textContent='적용할 개선 요구사항을 선택하세요.';
            return;
        }
        const {version,item}=consultation;
        window.SmartNFDietGenerationRef=undefined;
        savedConsultation={id:version.id,version:version.version,preferences:selected};
        find('[data-selection-applied]').dataset.source=item.date+' 버전 '+version.version;
        changed();
    });
    find('[data-selection-clear]').addEventListener('click',()=>{
        savedConsultation=undefined;
        window.SmartNFDietGenerationRef=undefined;
        options.querySelectorAll('input').forEach(input=>input.checked=false);
        find('[data-selection-applied]').textContent='상담 조건을 해제했습니다.';
        changed();
    });
    form.addEventListener('input',event=>{if(['recipe-ingredients','recipe-food-name'].includes(event.target.id))describe();});
    window.SmartNFRecipeSelection={
        mode(value) {
            mode=value;
            root.hidden=['goal','conditions'].includes(value);
            choicePanel.hidden=value!=='choice';
            if(!choicePanel.hidden){
                for(const fieldset of foods.querySelectorAll('[data-choice-kind]')){
                    fieldset.hidden=value==='ingredients'&&fieldset.dataset.choiceKind!=='ingredient';
                    for(const input of fieldset.querySelectorAll('input'))input.disabled=input.dataset.unavailable==='true'||
                        value==='ingredients'&&input.dataset.ordinaryIngredient!=='true';
                }
            }
            consultationPanel.hidden=value!=='consultation';
            if(value==='consultation')consultationPanel.open=true;
            describe();
        },
        payload,
        requiresSensitiveConsent:()=>Boolean(activeConsultation()||checked().some(item=>item.scope==='HEALTH')),
        preview:input=>api('/preview',input),
        generate:request=>memberFetch('/recommend',request),
        alternatives:request=>memberFetch('/recommend-alternatives',request),
        recommendations:request=>memberFetch('/recommendations',request),
        confirm:request=>memberFetch('/confirm',request),
        save:request=>memberFetch('/save',request),
        sources(unit,preview) {
            const section=node('details');
            section.className='recipe-generation-sources';
            section.append(node('summary','적용 요청과 확인 결과'));
            for(const choice of unit.choices)section.append(node('p',choice.name+' · '+describeChoice(choice)));
            if(preview.consultation){
                const saved=preview.consultation;
                section.append(node('p',saved.date+' 상담 · 버전 '+saved.requirement.version+' · '+preview.preferences.map(recipePreferenceLabel).join(' · ')));
            }
            section.append(node('p',unit.kind==='ingredients'?'지정한 재료명이 생성된 재료 목록에 포함됐습니다.':unit.kind==='dish'?'지정한 음식명이 레시피 제목에 포함됐습니다.':'확정된 상담 항목을 생성에 요청했습니다.'));
            section.append(node('p','영양 수치, 질환 적합성 및 알레르기 교차접촉은 별도 확인이 필요합니다.'));
            return section;
        }
    };
    window.SmartNFRecipeSelection.mode(form.querySelector('[name=recipe-mode]:checked').value);
    if (mode==='choice' && query.get('choiceDate')) void read();
}
