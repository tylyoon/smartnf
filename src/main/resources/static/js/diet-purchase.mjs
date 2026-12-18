import {pendingShopping, saveShopping, shoppingBody, retryShopping} from './shopping-client.js?actions267';

const root = document.getElementById('diet-purchase');
const form = root.querySelector('form');
const result = root.querySelector('[data-draft-results]');
const status = root.querySelector('[data-draft-status]');
const recipeOptions = root.querySelector('[data-recipe-options]');
const planOptions = root.querySelector('[data-plan-options]');
const api = (suffix, data) => window.SmartNFHealthAPI.request('/diet-requirements' + suffix, data);
let generation = 0;

function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text || '';
    return node;
}

function click(label, callback) {
    const button = element('button', label);
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
}

function options(select, rows) {
    select.replaceChildren(...rows.map(row => {
        const option = element('option', row.label);
        option.value = JSON.stringify(row);
        return option;
    }));
}

root.querySelector('[data-draft-load]').addEventListener('click', async () => {
    const captured = ++generation;
    try {
        status.textContent = '저장 원본을 조회합니다.';
        const [recipes, plans] = await Promise.all([api('/available?type=recipe'), api('/available?type=plan')]);
        if (captured !== generation) return;
        options(recipeOptions, recipes);
        options(planOptions, plans);
        form.hidden = !(recipes.length || plans.length);
        status.textContent = form.hidden ? '가져올 저장 원본이 없습니다.' : '';
    } catch (error) {
        if (captured === generation) status.textContent = error.message;
    }
});

const choices = control => [...control.selectedOptions].map(item => JSON.parse(item.value));
form.addEventListener('change', () => {
    generation++;
    result.replaceChildren();
});
form.addEventListener('submit', async event => {
    event.preventDefault();
    const captured = ++generation;
    result.replaceChildren();
    const recipes = choices(recipeOptions).map(ref => ({number: Number(ref.id), revision: ref.revision}));
    const plans = choices(planOptions).map(ref => ({date: ref.label, revision: ref.revision, meal: form.elements.meal.value}));
    try {
        status.textContent = '원본과 구매 수량을 대조합니다.';
        const draft = await api('/purchase-draft', {recipes, plans});
        if (captured !== generation) return;
        status.textContent = draft.unresolved ? '확인할 수 없는 재료 ' + draft.unresolved + '건은 제외했습니다.' : '';
        if (!draft.items.length) return;
        const rows = draft.items.map(item => {
            const label = element('label');
            label.style.display = 'block';
            const check = element('input');
            check.type = 'checkbox';
            label.append(check, ' ' + item.name + ' · ' + item.amount + ' ' + item.unit + ' · ' + item.source);
            result.append(label);
            return {item, check};
        });
        const label = element('label', '구매 예정일 ');
        const date = element('input');
        date.type = 'date';
        date.value = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format();
        label.append(date);
        const save = click('선택한 수량 합산 후 구매 목록 저장', async () => {
            const selected = rows.filter(row => row.check.checked).map(row => row.item);
            if (!selected.length || !date.value || captured !== generation) {
                status.textContent = '예정일과 포함할 재료를 선택하세요.';
                return;
            }
            save.disabled = true;
            try {
                const refreshed = await api('/purchase-draft', {recipes, plans});
                if (captured !== generation) return;
                if (JSON.stringify(refreshed.items) !== JSON.stringify(draft.items)) throw Error('원본이 변경되었습니다. 다시 조회하세요.');
                const byId = new Map();
                for (const original of selected) {
                    if (!byId.has(original.foodId)) byId.set(original.foodId, {foodId: original.foodId, name: original.name, quantities: []});
                    const food = byId.get(original.foodId);
                    const prior = food.quantities.find(item => item.unit === original.unit);
                    if (prior) {
                        prior.amount += original.amount;
                        const origins = new Set(prior.evidence.split(' · '));
                        origins.add(original.source);
                        prior.evidence = [...origins].join(' · ');
                    } else food.quantities.push({unit: original.unit, amount: original.amount, evidence: original.source});
                }
                const dates = plans.map(plan => plan.date).sort();
                const saved = await saveShopping(shoppingBody({kind: 'IMPORT', shoppingDate: date.value,
                    from: dates[0] || date.value, to: dates.at(-1) || date.value, items: [...byId.values()]}));
                status.textContent = '구매 목록을 저장하고 다시 조회했습니다.';
                result.replaceChildren();
                const link = element('a', '나의 구매 목록');
                link.href = '/mypage/shopping?date=' + encodeURIComponent(saved.shoppingDate);
                result.append(link);
            } catch (error) {
                if (captured === generation) status.textContent = error.message;
            } finally {
                save.disabled = false;
            }
        });
        result.append(label, save);
    } catch (error) {
        if (captured === generation) status.textContent = error.message;
    }
});

if (pendingShopping()) root.append(click('이전 구매 저장 결과 확인', async () => {
    try {
        await retryShopping();
        status.textContent = '이전 저장 결과를 확인했습니다.';
    } catch (error) { status.textContent = error.message; }
}));
