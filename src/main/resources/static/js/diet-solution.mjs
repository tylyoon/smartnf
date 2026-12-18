import {preferences} from './diet-handoff.mjs';
import {mountConsultations} from './diet-consultations.mjs';

if(['#dining-plan-guide','#living-plan-workspace','#diet-legacy'].includes(location.hash)){
    location.replace('/preview/health/diet?legacy=1'+location.hash);
}
const root = document.getElementById('diet-solution');
const interview = root.querySelector('#diet-interview');
const confirmed = root.querySelector('#diet-confirm');
const saveButton = confirmed.querySelector('button[type=submit]');
const saveLabel = saveButton.textContent;
const status = root.querySelector('[data-solution-status]');
const list = root.querySelector('[data-preference-options]');
const messages = root.querySelector('[data-diet-messages]');
const evidence = root.querySelector('[data-diet-analysis]');
const owner = document.querySelector('header[data-account-key]')?.dataset.accountKey || 'anonymous';
const member = /^member:\d+$/.test(owner);
const api = (suffix, data) => window.SmartNFHealthAPI.request('/diet-requirements' + suffix, data);
let available = [];
let included = new Set();
let receiptKey;
let saving = false;
let savedVersion;
let dirty = false;
const node = (tag, text) => {
    const result = document.createElement(tag);
    result.textContent = text;
    return result;
};

function showProposals(proposals) {
    const previous = new Set(available);
    included = new Set(proposals.filter(code => included.has(code) || !previous.has(code)));
    available = proposals;
    list.closest('fieldset').hidden=!available.length;
    list.replaceChildren(...available.map(code => {
        const row = node('label','');
        const box = document.createElement('input');
        Object.assign(box,{type:'checkbox',value:code,checked:included.has(code)});
        box.addEventListener('change',()=>{
            if(box.checked)included.add(code);
            else included.delete(code);
            confirmed.hidden=!included.size;
            receiptKey=undefined;
            dirty=true;
            saveButton.disabled=false;
            saveButton.textContent=saveLabel;
        });
        row.append(box,' '+preferences[code].label);
        return row;
    }));
    confirmed.hidden = !included.size;
    receiptKey=undefined;
    dirty=true;
    saveButton.disabled=false;
    saveButton.textContent=saveLabel;
}

const draftInput=interview.querySelector('textarea');
function applyConsultation(item) {
    savedVersion=item.requirement;
    available=[];
    included.clear();
    showProposals(savedVersion.preferences.filter(code=>Object.hasOwn(preferences,code)));
    evidence.replaceChildren(node('dt','문제'),node('dd',item.problems.join(' · ')),node('dt','목표'),node('dd',item.goals.join(' · ')));
    dirty=false;
    saveButton.disabled=true;
    status.textContent='저장된 상담을 열었습니다. 변경 확정 시 다음 버전으로 저장됩니다.';
}
mountConsultations(root.querySelector('[data-consultations]'),(_,item)=>{
    if(saving||interview.querySelector('button').disabled)return;
    if((dirty||draftInput.value.trim())&&!window.confirm('작성 중인 상담을 저장된 상담으로 바꾸시겠습니까?'))return;
    draftInput.value='';
    messages.replaceChildren();
    applyConsultation(item);
},{loadOnOpen:true});

const draft=new URLSearchParams(location.search);
if(member&&draft.get('consultation')&&draft.get('version')){
    api('/consultations/'+encodeURIComponent(draft.get('consultation'))+'/'+encodeURIComponent(draft.get('version')))
        .then(item=>{
            if(dirty||draftInput.value.trim()||savedVersion||interview.querySelector('button').disabled)return;
            savedVersion=item.requirement;
            showProposals(savedVersion.preferences);
            evidence.replaceChildren(node('dt','문제'),node('dd',item.problems.join(' · ')),node('dt','목표'),node('dd',item.goals.join(' · ')));
            dirty=false;
            saveButton.disabled=true;
            status.textContent='저장된 상담을 열었습니다. 추가 문답과 항목 변경은 다음 버전으로 저장됩니다.';
        }).catch(error=>{status.textContent=error.message;});
}

function localGuest(text) {
    const rules = {
        portions:/과식|폭식|분량|너무 많이/,vegetables:/채소|야채/,legumes:/두부|콩/,
        weightTrend:/체중.{0,10}(늘|증가|오르|올랐)|살이.{0,6}(찌|쪘)|몸무게.{0,10}(늘|증가|오르|올랐)/,
        quickPrep:/간단|바빠|시간 부족/,mealRhythm:/거르|불규칙/,lessSweet:/단 음료|단 간식|설탕/,
        lunch:/점심/,dinner:/저녁/
    };
    const codes = new Set(available);
    for(const clause of text.split(/[,.!?]|대신|하지만/)){
        for(const [code,pattern] of Object.entries(rules)){
            if(!pattern.test(clause))continue;
            if(/빼[고줘]|제외|원하지 않/.test(clause)){codes.delete(code);continue;}
            if(code==='lunch')codes.delete('dinner');
            if(code==='dinner')codes.delete('lunch');
            codes.add(code);
        }
    }
    return {proposals:[...codes],problem:'일반 식생활 점검',goal:[...codes].map(code=>preferences[code].label).join(' · '),
        provider:'guest',reply:codes.has('weightTrend')?'체중 변화와 함께 달라진 식사 습관이 있나요?':codes.size?'검토할 항목을 골라 주세요. 다른 개선점은 대화에 추가할 수 있습니다.':'조리 시간, 먹는 양이나 자주 거르는 끼니 중 어떤 점을 바꾸고 싶나요?'};
}

interview.addEventListener('submit', async event => {
    event.preventDefault();
    const input=interview.querySelector('textarea');
    const send=interview.querySelector('button');
    const message=input.value.trim();
    if(!message||send.disabled||saving)return;
    send.disabled=true;
    const wasHidden=confirmed.hidden;
    confirmed.hidden=true;
    status.textContent='식생활 고민을 분석하고 있습니다.';
    try {
        const result=member?await api('/analysis',{message,selected:available,answered:[]}):localGuest(message);
        const userTurn=node('li','나 · '+message);
        userTurn.dataset.speaker='user';
        messages.append(userTurn);
        const source=result.provider==='gemini'?'AI 질문':'내부 점검';
        messages.append(node('li',source+' · '+result.reply));
        messages.scrollTop=messages.scrollHeight;
        evidence.replaceChildren(node('dt','문제'),node('dd',result.problem),node('dt','목표'),node('dd',result.goal));
        showProposals(result.proposals.filter(code=>Object.hasOwn(preferences,code)));
        input.value='';
        status.textContent=result.state==='quota'?'무료 호출 한도에 도달해 내부 분석을 표시합니다.'
            :result.state==='unavailable'?'AI 응답을 확인하지 못해 내부 분석을 표시합니다.'
            :result.provider==='gemini'?'대화에 따라 요구사항을 갱신했습니다. 전달할 항목을 확인하세요.'
            :member?'서버 내부 분석을 표시합니다.':'게스트 점검입니다. 계정에 보관하려면 로그인하세요.';
    }catch(error){
        confirmed.hidden=wasHidden;
        status.textContent=error.message;
    }finally{send.disabled=false;input.focus();}
});

confirmed.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !included.size || !dirty) return;
    if(!member){status.textContent='오늘의 상담을 저장하려면 로그인하세요.';return;}
    const selected=available.filter(code=>included.has(code));
    const controls = root.querySelectorAll(':is(button,input,textarea,select):enabled');
    saving = true;
    saveButton.textContent = '저장 중…';
    status.textContent = '오늘의 상담을 저장하고 있습니다.';
    controls.forEach(control => { control.disabled = true; });
    try {
        receiptKey ??= crypto.randomUUID();
        const saved = await api('/consultations',{requestKey:receiptKey,preferences:selected,
            ...(savedVersion?{id:savedVersion.id,expectedVersion:savedVersion.version}:{})});
        savedVersion=saved.requirement;
        dirty=false;
        receiptKey=undefined;
        saveButton.textContent = '✓ 저장 완료';
        status.textContent=saved.date+' 오늘의 상담에 저장했습니다. 버전 '+savedVersion.version;
    } catch (error) {
        saveButton.textContent = '다시 저장';
        status.textContent = error.message || '상담을 저장하지 못했습니다. 다시 시도하세요.';
    } finally {
        saving = false;
        controls.forEach(control => { control.disabled = false; });
        saveButton.disabled = !dirty;
    }
});
