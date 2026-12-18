import {choiceRows, key, mergeIngredients, preferences, readEnvelope} from './diet-handoff.mjs';
import {mountConsultations} from './diet-consultations.mjs';

const host = document.querySelector('[data-diet-target]');
const target = host.dataset.dietTarget;
const owner = () => document.querySelector('header[data-account-key]')?.dataset.accountKey || 'anonymous';
const form = host.querySelector('[data-input-read]');
const date = form.querySelector('input');
const foods = host.querySelector('[data-input-foods]');
const solution = host.querySelector('[data-input-solution]');
const status = host.querySelector('[data-input-status]');
const koreaDate = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'});
date.value = koreaDate.format(new Date());
let revision = 0;
const query = new URLSearchParams(location.search);
let requirementId = query.get('requirement');
let requiredVersion = Number(query.get('version'));
let solutionRequest=0;
const gateway = '/diet-requirements';
const resolveInputs = (choices = [], directFoodIds = []) => window.SmartNFHealthAPI.request(gateway + '/resolve', {
    target, choices, directFoodIds, ...(requirementId ? {requirementId, version: requiredVersion} : {})
});

function node(tag, text) {
    const result = document.createElement(tag);
    result.textContent = text;
    return result;
}

function button(text, action) {
    const result = node('button', text);
    result.type = 'button';
    result.addEventListener('click', action);
    return result;
}

function addToRecipe(names) {
    const input = document.getElementById('recipe-ingredients');
    if (!input || input.disabled || !names.length) {
        status.textContent = '재료 입력 방식을 열고 추가할 재료를 선택하세요.';
        return;
    }
    const next = mergeIngredients(input.value, names, input.maxLength);
    if (next === null) {
        status.textContent = '재료 입력 한도를 넘었습니다. 입력을 줄인 뒤 다시 시도하세요.';
        return;
    }
    input.value = next;
    input.dispatchEvent(new Event('input', {bubbles: true}));
    status.textContent = '재료 입력에 반영했습니다. 기존 화면에서 재료와 안전 조건을 확인하고 요청하세요.';
}

async function showSolution() {
    const request=++solutionRequest;
    const explicit = query.has('dietHandoff') || requirementId;
    if (!explicit) return;
    host.open = true;
    let raw;
    try { raw = JSON.parse(sessionStorage.getItem(key)); } catch {}
    const initialOwner = owner();
    let confirmed = readEnvelope(raw, initialOwner, target, Date.now());
    let saved;
    if (requirementId) {
        try {
            const response = await resolveInputs();
            if (owner() !== initialOwner || request!==solutionRequest) return;
            saved = response.requirement;
            confirmed = {codes: saved.preferences};
        } catch (error) {
            if(request!==solutionRequest)return;
            solution.replaceChildren(node('p', error.message));
            return;
        }
    }
    solution.replaceChildren(node('h3', 'AI 맞춤 식생활 솔루션'));
    if (!confirmed) {
        solution.append(node('p', '요구사항이 만료되었거나 확인할 수 없습니다. 솔루션에서 다시 확정하세요.'));
        return;
    }
    for (const code of confirmed.codes) {
        const item = preferences[code];
        const row = node('div', item.label);
        if (target === 'meal' && item.meal) row.append(button('끼니에 적용', () => {
            if (saved ? owner() !== initialOwner : !readEnvelope(raw, owner(), target, Date.now())) { void showSolution(); return; }
            const meal = document.getElementById('fs-meal-time');
            if (!meal || meal.disabled) return;
            meal.value = item.meal;
            meal.dispatchEvent(new Event('change', {bubbles: true}));
            status.textContent = '한 끼 구성에 반영했습니다.';
        }));
        else if (target === 'recipe' && item.recipes) row.append(button('예시 재료 추가', () => {
            if (saved ? owner() !== initialOwner : !readEnvelope(raw, owner(), target, Date.now())) { void showSolution(); return; }
            addToRecipe(item.recipes);
        }));
        else row.append(node('small', saved && !item.meal ? ' · 확정 요구사항으로 전달' : item.meal ? ' · 식단 입력에서 사용' : ' · 레시피 입력에서 사용'));
        solution.append(row);
    }
    if (saved) solution.append(button('이 요구사항을 다음 생성 요청에 적용', () => {
        window.SmartNFDietGenerationRef = {id: saved.id, version: saved.version};
        status.textContent = target === 'recipe' ? '다음 레시피 요청에 일반 재료 방향을 전달합니다. 결과의 반영 여부는 확인이 필요합니다.'
            : '기간 식단을 생성할 때 확정한 끼니가 포함되었는지 확인합니다.';
    }));
    solution.append(button('이 화면에서 제외', () => {
        delete window.SmartNFDietGenerationRef;
        solution.replaceChildren(node('p', '이 화면에서 요구사항을 제외했습니다.'));
    }));
    const other = target === 'recipe' ? 'meal' : 'recipe';
    if (saved?.targets.includes(other) || readEnvelope(raw, owner(), other, Date.now())) {
        const go = node('a', other === 'meal' ? 'AI 식단 입력도 열기' : 'AI 레시피 입력도 열기');
        go.href = '/preview/recipes/' + (other === 'meal' ? 'simulator' : 'recommend') + (saved
            ? '?requirement=' + encodeURIComponent(saved.id) + '&version=' + saved.version : '?dietHandoff=1');
        solution.append(go);
    }
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    const captured = ++revision, account = owner(), day = date.value;
    foods.replaceChildren();
    if (!/^member:\d+$/.test(account)) {
        status.textContent = '저장 식품은 로그인 후 확인할 수 있습니다.';
        return;
    }
    status.textContent = '저장 식품 조회 중';
    try {
        const response = await window.SmartNFHealthAPI.request('/plans/day?date=' + encodeURIComponent(day));
        if (captured !== revision || owner() !== account || date.value !== day) return;
        const buckets = choiceRows(response);
        const inputs = [];
        for (const [scope, rows] of Object.entries(buckets)) {
            foods.append(node('h3', (scope === 'GENERAL' ? '식품 영양정보' : '건강별 식품 선택 가이드') + ' · ' + rows.length + '개'));
            for (const food of rows) {
                const label = node('label', '');
                const box = node('input', '');
                box.type = 'checkbox';
                box.disabled = target !== 'recipe' || food.kind !== 'ingredient' || scope === 'HEALTH';
                label.append(box, ' ' + food.name + (box.disabled ? ' · 조회용' : ''));
                inputs.push({box, food, scope});
                foods.append(label);
            }
        }
        if (inputs.some(entry => !entry.box.disabled)) {
            const current = () => captured === revision && owner() === account && date.value === day;
            const apply = button('선택한 재료 입력에 추가', async () => {
                if (!current()) return;
                const selected = new Set(inputs.filter(entry => entry.box.checked && !entry.box.disabled).map(({food}) => food.id));
                if (!selected.size) {
                    status.textContent = '추가할 재료를 선택하세요.';
                    return;
                }
                apply.disabled = true;
                try {
                    const selectedRows = response.plans.filter(plan => plan.type === 'CHOICE' && plan.scope === 'GENERAL')
                        .flatMap(plan => plan.items).filter(item => selected.has(item.foodId));
                    const latest = await resolveInputs(selectedRows.map(item => ({
                        date: day, revision: response.revision, scope: 'GENERAL',
                        foodId: item.foodId, originalVersion: item.version
                    })));
                    if (!current()) return;
                    const allowed = latest.foods.filter(item => item.kind === 'ingredient' && selected.has(item.id));
                    if (allowed.length !== selected.size) {
                        status.textContent = '저장 기록이 바뀌었습니다. 목록을 다시 조회해 주세요.';
                        return;
                    }
                    addToRecipe(allowed.map(item => item.name.split(',')[0].trim()));
                } catch {
                    if (current()) status.textContent = '저장 동의와 로그인 상태를 확인한 뒤 다시 조회해 주세요.';
                } finally {
                    apply.disabled = false;
                }
            });
            foods.append(apply);
        }
        status.textContent = inputs.length ? '건강 기준과 필수 제한은 기존 입력·안전 검증을 확인해 주세요.' : '이 날짜에 선택 기록이 없습니다.';
    } catch (error) {
        if (captured === revision && owner() === account && date.value === day) {
            status.textContent = error.status === 401 || error.status === 403
                ? '로그인 및 저장 동의를 확인해 주세요.' : '저장 식품을 확인하지 못했습니다. 다시 시도해 주세요.';
        }
    }
});
date.addEventListener('change', () => {
    revision++;
    foods.replaceChildren();
    status.textContent = '';
});
mountConsultations(host.querySelector('[data-consultations]'), requirement=>{
    delete window.SmartNFDietGenerationRef;
    requirementId=requirement.id;
    requiredVersion=requirement.version;
    void showSolution();
});
void showSolution();
