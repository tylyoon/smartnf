'use strict';
(() => {
    const root = document.getElementById('saved-foods-reader');
    if (!root) return;
    const date = root.querySelector('[data-saved-date]');
    const tabs = root.querySelector('[data-saved-types]');
    const items = root.querySelector('[data-saved-items]');
    const detail = root.querySelector('[data-saved-detail]');
    const status = root.querySelector('[data-saved-status]');
    const account = () => document.querySelector('header[data-account-key]')?.dataset.accountKey;
    const types = new Map([
        ['GENERAL:ingredient', '일반 식재료'], ['GENERAL:dish', '일반 음식'],
        ['HEALTH:ingredient', '건강 식재료'], ['HEALTH:dish', '건강 음식'],
        ['unknown', '출처 미확인']
    ]);
    const koreaDate = Object.fromEntries(new Intl.DateTimeFormat('en', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts().map(({type, value}) => [type, value]));
    date.value = [koreaDate.year, koreaDate.month, koreaDate.day].join('-');
    let active = types.keys().next().value;
    let records = [];
    let revision = 0;
    let detailRevision = 0;
    let ready = false;

    function element(tag, label) {
        const node = document.createElement(tag);
        node.textContent = label;
        return node;
    }

    function showFood(food) {
        const view = ++detailRevision;
        detail.replaceChildren(element('h3', food.name));
        if (food.basis) detail.append(element('p', '영양정보 기준량 ' + food.basis + ' · 원본 분석 기준'));
        if (food.source) detail.append(element('p', '출처 ' + food.source));
        if (root.dataset.mode === 'diet') {
            if (food.kind === 'ingredient') detail.append(element('p', '조리할 때는 기름과 양념을 덜 사용하고 실제 먹는 양을 따로 확인하세요.'));
            if (food.kind === 'dish') detail.append(element('p', '외식 메뉴는 매장의 1회 제공량과 영양표를 확인하세요.'));
        }
        if (food.recipeName && food.ingredients?.length) {
            detail.append(element('h4', food.recipeName));
            const ingredients = element('ul', '');
            food.ingredients.forEach(item => ingredients.append(element('li', item.text)));
            detail.append(ingredients);
        } else if (root.dataset.mode === 'shopping' && food.kind === 'dish') {
            detail.append(element('p', '연결된 레시피의 재료 정보가 없습니다.'));
        }
        if (root.dataset.mode === 'shopping' && food.kind === 'ingredient' && active !== 'unknown') {
            const add = element('button', '구매할 식재료에 추가');
            add.type = 'button';
            add.addEventListener('click', () => root.dispatchEvent(new CustomEvent('smartnf:purchase-item', {
                detail: {foodId: food.foodId, name: food.name, date: date.value, owner: account()}
            })));
            detail.append(add);
        }
        detail.hidden = false;
        if (root.dataset.mode === 'diet') void showOriginalNutrition(food, view);
    }

    async function showOriginalNutrition(food, view) {
        const owner = account();
        const note = element('p', '원본 영양정보 확인 중');
        detail.append(note);
        const current = () => detailRevision === view && owner === account();
        try {
            const flow = window.SmartNFFoodFlow;
            const manifest = await flow.manifest();
            const savedVersion = food.version;
            if (!/^v-[a-f0-9]{20}$/.test(savedVersion || '')) throw new Error('Unverified source version');
            const row = await flow.record(food.foodId, savedVersion === manifest.version ? undefined : savedVersion);
            if (!current()) return;
            if (!food.basis || row.basis_raw !== food.basis) {
                note.textContent = '저장 시점과 동일한 영양정보 원본·기준량을 확인할 수 없습니다.';
                return;
            }
            const labels = {energy: '열량', carbohydrate: '탄수화물', protein: '단백질',
                fat: '지방', sodium: '나트륨', fiber: '식이섬유'};
            const values = Object.entries(labels).flatMap(([key, label]) => {
                const field = row.nutrients?.[key];
                if (!field || !['numeric', 'quoted_or_calculated'].includes(field.status) ||
                    !Number.isFinite(field.value) || !field.unit) return [];
                const citation = field.status === 'quoted_or_calculated' ? ' (인용·산출)' : '';
                return [label + ' ' + field.value.toLocaleString('ko-KR') + ' ' + field.unit + citation];
            });
            note.textContent = values.length ? values.join(' · ') : '확인 가능한 영양수치가 없습니다.';
        } catch {
            if (current()) note.textContent = '원본 영양정보를 불러오지 못했습니다.';
        }
    }

    function render() {
        detailRevision++;
        tabs.replaceChildren();
        items.replaceChildren();
        detail.replaceChildren();
        detail.hidden = true;
        for (const [key, label] of types) {
            const matching = records.filter(record => record.key === key);
            if (key === 'unknown' && !matching.length) continue;
            const tab = element('button', label + (ready ? ' ' + matching.length + '개' : ''));
            tab.type = 'button';
            tab.disabled = !ready;
            tab.setAttribute('aria-pressed', String(key === active));
            tab.addEventListener('click', () => {
                active = key;
                render();
                tabs.querySelector('[aria-pressed="true"]')?.focus();
            });
            tabs.append(tab);
            if (key !== active) continue;
            for (const {food} of matching) {
                const row = element('li', '');
                const card = element('button', food.name);
                card.type = 'button';
                card.addEventListener('click', () => showFood(food));
                row.append(card);
                items.append(row);
            }
        }
        if (ready) status.textContent = items.children.length ? '' : '이 분류에 저장된 식품이 없습니다.';
    }

    async function read() {
        const request = ++revision;
        const owner = account();
        const day = date.value;
        records = [];
        ready = false;
        render();
        if (!/^member:\d+$/.test(owner || '')) {
            status.textContent = '저장 식품은 로그인 후 확인할 수 있습니다.';
            return;
        }
        if (!date.checkValidity() || !day) {
            status.textContent = '저장 날짜를 선택해 주세요.';
            return;
        }
        status.textContent = '저장 식품 확인 중';
        try {
            const data = await window.SmartNFHealthAPI.request('/plans/day?date=' + encodeURIComponent(day));
            if (request !== revision || account() !== owner || date.value !== day) return;
            const choices = data.plans.filter(plan => plan.type === 'CHOICE');
            records = choices.flatMap(plan => plan.items.map(food => {
                const key = plan.scope + ':' + food.kind;
                return {key: types.has(key) ? key : 'unknown', food};
            }));
            if (active === 'unknown' && !records.some(record => record.key === active)) active = types.keys().next().value;
            ready = true;
            render();
            const recipe = document.querySelector('[data-diet-recipe]');
            if (recipe) recipe.href = '/preview/recipes/recommend?choiceDate=' + encodeURIComponent(day);
        } catch (error) {
            if (request !== revision || account() !== owner || date.value !== day) return;
            status.textContent = error.status === 401 || error.status === 403
                ? '로그인 및 저장 동의를 확인해 주세요.'
                : '저장 식품을 불러오지 못했습니다. 다시 시도해 주세요.';
            const retry = element('button', '다시 시도');
            retry.type = 'button';
            retry.addEventListener('click', read);
            status.append(' ', retry);
        }
    }

    date.addEventListener('change', read);
    read();
})();
