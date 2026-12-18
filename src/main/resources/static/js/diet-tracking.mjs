const host = document.getElementById('diet-tracking');
const form = host.querySelector('form');
const date = form.querySelector('input');
const output = host.querySelector('[data-tracking-output]');
const status = host.querySelector('[data-tracking-status]');
const owner = () => document.querySelector('header[data-account-key]')?.dataset.accountKey;
date.value = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format();
let request = 0;

function result(label, count) {
    const row = document.createElement('li');
    row.textContent = label + ' ' + count + '건';
    return row;
}

date.addEventListener('change', () => {
    request++;
    output.replaceChildren();
    status.textContent = '';
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    const token = ++request, account = owner(), selected = date.value;
    output.replaceChildren();
    if (!/^member:\d+$/.test(account || '')) return;
    const current = () => token === request && selected === date.value && owner() === account;
    status.textContent = '저장 기록 조회 중';
    try {
        const day = await window.SmartNFHealthAPI.request('/plans/day?date=' + encodeURIComponent(selected));
        if (!current()) return;
        const choices = day.plans.filter(plan => plan.type === 'CHOICE');
        const count = scope => choices.filter(plan => plan.scope === scope).reduce((sum, plan) => sum + plan.items.length, 0);
        output.append(result('일반 선택 식품', count('GENERAL')), result('건강 선택 식품', count('HEALTH')),
            result('저장된 식단', day.plans.filter(plan => plan.simulation).length));
        if (choices.some(plan => !['GENERAL', 'HEALTH'].includes(plan.scope))) {
            output.append(result('출처 미확인 선택 식품', choices.filter(plan => !['GENERAL', 'HEALTH'].includes(plan.scope))
                .reduce((sum, plan) => sum + plan.items.length, 0)));
        }
        status.textContent = '선택한 날짜의 저장 기록입니다. 실제 섭취는 식사 기록에서 확인하세요.';
    } catch (error) {
        if (!current()) return;
        status.textContent = error.status === 401 || error.status === 403
            ? '로그인 및 저장 동의를 확인해 주세요.' : '저장 기록을 불러오지 못했습니다. 다시 시도해 주세요.';
    }
});
