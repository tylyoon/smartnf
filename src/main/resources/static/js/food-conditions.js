import {api, accountKey, element} from './food-studio-core.js';

const path = location.pathname;
const supported = path === '/health/info' || path === '/preview/health/info' ||
    ['/mypage','/mypage/health','/mypage/consent','/mypage/recipes','/mypage/plans',
     '/preview/recipes/recommend','/preview/recipes/simulator'].includes(path);
const owner = accountKey();
if (supported && owner?.startsWith('member:')) mount();

function mount() {
    const endpoint = '/api/me/health/food-conditions';
    const stylesheet = document.createElement('link');
    stylesheet.rel='stylesheet';
    stylesheet.href='/css/food-conditions.css?v=305';
    document.head.append(stylesheet);
    const labels = window.SmartNFAllergy?.labels || {
        egg:'알류',milk:'우유',buckwheat:'메밀',peanut:'땅콩',soy:'대두',wheat:'밀',
        mackerel:'고등어',crab:'게',shrimp:'새우',pork:'돼지고기',peach:'복숭아',
        tomato:'토마토',sulfite:'아황산류',walnut:'호두',chicken:'닭고기',beef:'쇠고기',
        squid:'오징어',shellfish:'조개류',pinenut:'잣'
    };
    const empty = () => ({allergy:{mode:'unset',allergens:[],other:false},excluded:[],
        lowerSodium:false,fiber:false,energy:null,sodium:null});
    const root = element('details');
    root.className = 'ui-notice';
    root.id = 'food-conditions';
    root.append(element('summary','내 식사 개인조건 · 계정 저장'));
    const description = element('p','알레르기·제외 재료·식사 방향과 하루 참고 목표를 이 계정에 저장합니다. 헬스케어·MyPage·추천에서 조회하고 수정·삭제할 수 있습니다. 건강정보 저장 동의 철회와 회원탈퇴 시에도 개인조건 내용을 삭제합니다.');
    const caution = element('p','알레르기 미입력과 없음은 구분됩니다. 추천은 기재된 재료만 대조하며 제품의 숨은 성분·교차접촉은 직접 확인해야 합니다.');
    const form = element('form');
    const fields = element('fieldset');
    const status = element('p');
    status.setAttribute('role','status');
    const mode = select('알레르기 상태', [['unset','아직 입력하지 않음'],['none','없음 (본인 확인)'],
        ['has','항목 선택'],['review','확인 필요']]);
    const allergyGroup = element('fieldset');
    allergyGroup.append(element('legend','알레르기 항목'));
    const checks = Object.entries(labels).map(([key,title]) => {
        const box = checkbox(title);
        box.input.value = key;
        allergyGroup.append(box.label);
        return box.input;
    });
    const other = checkbox('기타 알레르기 · 항목 확인 필요');
    allergyGroup.append(other.label);
    const excluded = input('제외할 재료 · 쉼표 구분','text',1200);
    const sodium = checkbox('나트륨을 줄이는 조리 방향');
    const fiber = checkbox('채소·통곡물 활용 방향');
    const energy = input('직접 정한 하루 열량 참고값 (kcal, 선택)','number');
    energy.input.min=500; energy.input.max=6000; energy.input.step='any';
    const sodiumTarget = input('직접 정한 하루 나트륨 참고값 (mg, 선택)','number');
    sodiumTarget.input.min=100; sodiumTarget.input.max=10000; sodiumTarget.input.step='any';
    fields.append(mode.label,allergyGroup,excluded.label,sodium.label,fiber.label,energy.label,sodiumTarget.label);
    const save = element('button','개인조건 계정 저장');
    save.type='submit';
    const erase = element('button','개인조건 삭제');
    erase.type='button';
    const reload = element('button','저장본 다시 조회');
    reload.type='button';
    const apply = element('button','현재 화면에 적용');
    apply.type='button';
    form.append(fields,save,erase,reload,apply);
    root.append(description,caution,form,status);
    document.querySelector('main')?.prepend(root);

    const recipeForm = document.getElementById('recipe-finder');
    let use;
    if (recipeForm) {
        const choice=checkbox('저장한 개인조건을 이번 추천에 반영');
        use=choice.input;
        use.id='smartnf-use-food-conditions';
        const note=element('p','선택하고 Gemini 전송에 동의하면 알레르기 관련 제외 재료·직접 제외 재료·선택한 식사 방향·하루 참고 목표만 Gemini로 전달합니다. 질환·건강 수치·기록은 첨부하지 않습니다.');
        const section=element('section');
        section.append(choice.label,note);
        const externalConsent=document.getElementById('recipe-ai-consent')?.closest('label');
        if (externalConsent) externalConsent.before(section); else recipeForm.append(section);
        use.addEventListener('change',resetExternal);
    }

    let state=null, dirty=false, busy=false, applying=false, sequence=0;
    const appliedFields=new Map();
    const channel=typeof BroadcastChannel==='function' ? new BroadcastChannel('smartnf-food-conditions') : null;
    function resetExternal() {
        const consent=document.getElementById('recipe-ai-consent');
        if (consent) consent.checked=false;
    }
    function current() { return accountKey()===owner; }
    function block(message) {
        state=null;
        fields.disabled=true;
        save.disabled=true;
        erase.disabled=true;
        apply.disabled=true;
        if(use)use.checked=false;
        resetExternal();
        status.textContent=message;
    }
    function markDirty() {
        dirty=true;
        if(use)use.checked=false;
        resetExternal();
        allergyGroup.hidden=!['has','review'].includes(mode.input.value);
        status.textContent='변경 내용은 계정에 아직 저장되지 않았습니다. 개인조건 계정 저장을 눌러주세요.';
    }
    fields.addEventListener('input',markDirty);
    fields.addEventListener('change',markDirty);
    function display(data) {
        if (state && state.revision!==data.revision) {
            for (const [id,previous] of appliedFields) {
                const node=document.getElementById(id);
                if (!node) continue;
                const actual=node.type==='checkbox'?node.checked:node.value;
                if(actual!==previous) continue;
                if(node.type==='checkbox')node.checked=false;else node.value='';
                node.dispatchEvent(new Event('change',{bubbles:true}));
            }
            appliedFields.clear();
        }
        state=data;
        const value=data.conditions || empty();
        mode.input.value=value.allergy.mode;
        checks.forEach(box=>box.checked=value.allergy.allergens.includes(box.value));
        other.input.checked=value.allergy.other;
        excluded.input.value=value.excluded.join(', ');
        sodium.input.checked=value.lowerSodium;
        fiber.input.checked=value.fiber;
        energy.input.value=value.energy ?? '';
        sodiumTarget.input.value=value.sodium ?? '';
        allergyGroup.hidden=!['has','review'].includes(value.allergy.mode);
        dirty=false;
        fields.disabled=false;
        save.disabled=false;
        erase.disabled=!data.conditions;
        apply.disabled=!data.conditions;
        status.textContent=data.conditions?'계정에 저장한 개인조건을 불러왔습니다.':'계정에 저장한 개인조건이 없습니다.';
        applyAllergy(value);
    }
    function applyAllergy(value) {
        if (!window.SmartNFAllergy) return;
        applying=true;
        try {
            window.SmartNFAllergy.update(value.allergy.mode,value.allergy.allergens,value.allergy.other,'food');
        } finally { applying=false; }
    }
    async function read() {
        if (!current()) throw Error('계정이 변경됐습니다. 화면을 다시 열어주세요.');
        const data=await api(endpoint);
        if (!current()) throw Error('계정이 변경됐습니다. 화면을 다시 열어주세요.');
        return data;
    }
    async function refresh() {
        if (busy) return;
        const seq=++sequence;
        try {
            const data=await read();
            if (seq!==sequence) return;
            if (dirty) {
                if (state?.revision!==data.revision) {
                    if(use)use.checked=false;
                    resetExternal();
                    status.textContent='다른 화면에서 개인조건이 변경됐습니다. 저장본 다시 조회로 확인하세요. 입력 내용은 유지했습니다.';
                }
                return;
            }
            if(state?.revision!==data.revision){if(use)use.checked=false;resetExternal();}
            display(data);
        } catch(error) { if(seq===sequence)block(error.message); }
    }
    async function mutate(remove) {
        if (busy || !state || !current()) return;
        busy=true;
        fields.disabled=true;
        save.disabled=erase.disabled=apply.disabled=reload.disabled=true;
        try {
            let data;
            if(remove) {
                data=await api(endpoint+'/delete',{expectedRevision:state.revision});
            } else {
                const allergy={mode:mode.input.value,allergens:[],other:false};
                if(['has','review'].includes(allergy.mode)){
                    allergy.allergens=checks.filter(box=>box.checked).map(box=>box.value);
                    allergy.other=other.input.checked;
                }
                data=await api(endpoint,{expectedRevision:state.revision,confirmed:true,conditions:{
                    allergy,excluded:excluded.input.value.split(/[,，\n]/).map(value=>value.trim()).filter(Boolean),
                    lowerSodium:sodium.input.checked,fiber:fiber.input.checked,
                    energy:energy.input.value===''?null:Number(energy.input.value),
                    sodium:sodiumTarget.input.value===''?null:Number(sodiumTarget.input.value)
                }});
            }
            if(!current()){block('계정이 변경됐습니다. 화면을 다시 열어주세요.');return;}
            if(use)use.checked=false;
            resetExternal();
            display(data);
            status.textContent=remove?'개인조건을 삭제했습니다.':'개인조건을 계정에 저장했습니다.';
            channel?.postMessage({type:'changed',owner});
        } catch(error) {
            if(use)use.checked=false;
            resetExternal();
            status.textContent=error.message+' 저장본 다시 조회 후 내용을 확인하세요.';
        } finally {
            busy=false;
            if(state && current()){
                fields.disabled=false;
                save.disabled=false;
                erase.disabled=!state.conditions;
                reload.disabled=false;
                apply.disabled=!state.conditions;
            }
        }
    }
    form.onsubmit=event=>{event.preventDefault();mutate(false);};
    erase.onclick=()=>{if(window.confirm('이 계정의 알레르기·제외 재료·식사 목표를 삭제할까요?'))mutate(true);};
    reload.onclick=()=>{
        if(dirty&&!window.confirm('현재 입력을 닫고 계정 저장본을 불러올까요?'))return;
        dirty=false;
        refresh();
    };
    apply.onclick=async()=>{
        if(busy||dirty||!state?.conditions)return;
        try{
            const latest=await read();
            if(latest.revision!==state.revision){display(latest);resetExternal();throw Error('조건이 변경됐습니다. 확인한 뒤 다시 적용해 주세요.');}
            const value=latest.conditions;
            if(!value)throw Error('개인조건이 삭제됐습니다.');
            applyAllergy(value);
            const targets={
                'fs-criteria-excluded':value.excluded.join(', '),
                'fs-criteria-bp':value.lowerSodium,'fs-criteria-fiber':value.fiber,
                'fs-goal-energy':value.energy??'','fs-goal-sodium':value.sodium??'',
                'fs-goal-source':'personal'
            };
            for(const [id,wanted] of Object.entries(targets)){
                const node=document.getElementById(id);
                if(!node)continue;
                if(node.type==='checkbox')node.checked=wanted;else node.value=wanted;
                if(id!=='fs-goal-source')appliedFields.set(id,node.type==='checkbox'?node.checked:node.value);
                node.dispatchEvent(new Event('change',{bubbles:true}));
            }
            status.textContent=recipeForm?'추천의 개인조건 반영을 선택하고 Gemini 전송 동의를 확인하세요.':'저장한 조건을 이 화면에 적용했습니다. 식단 목표는 하루 참고값입니다.';
        } catch(error){status.textContent=error.message;}
    };
    window.addEventListener('smartnf-allergy-change',()=>{
        if(applying||!state||!current()||busy)return;
        const value=window.SmartNFAllergy.profile();
        mode.input.value=value.mode;
        checks.forEach(box=>box.checked=value.allergens.includes(box.value));
        other.input.checked=value.other;
        markDirty();
    });
    channel?.addEventListener('message',event=>{
        if(event.data?.owner!==owner)return;
        if(use)use.checked=false;
        resetExternal();
        refresh();
    });
    window.addEventListener('focus',refresh);
    window.SmartNFFoodConditions={
        async forRecipe(){
            if(!use?.checked)return {};
            if(busy||dirty||!state?.conditions)throw Error('개인조건 저장·조회를 마친 뒤 추천에 반영해 주세요.');
            const latest=await read();
            if(latest.revision!==state.revision){
                display(latest);
                use.checked=false;
                resetExternal();
                throw Error('개인조건이 변경됐습니다. 내용을 확인하고 다시 선택해 주세요.');
            }
            return {useFoodConditions:true,foodConditionRevision:state.revision};
        }
    };
    fields.disabled=true;
    save.disabled=erase.disabled=apply.disabled=true;
    status.textContent='계정의 개인조건을 확인하고 있습니다.';
    refresh();
}

function input(title,type,maxLength){
    const label=element('label',title);
    const node=element('input');
    node.type=type;
    if(maxLength)node.maxLength=maxLength;
    label.append(node);
    return {label,input:node};
}
function checkbox(title){
    const label=element('label');
    const node=element('input');
    node.type='checkbox';
    label.append(node,document.createTextNode(title));
    return {label,input:node};
}
function select(title,values){
    const label=element('label',title);
    const node=element('select');
    for(const [value,text] of values)node.add(new Option(text,value));
    label.append(node);
    return {label,input:node};
}
