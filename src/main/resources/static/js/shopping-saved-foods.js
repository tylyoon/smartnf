import {accountKey, button, element} from './food-studio-core.js';
import {pendingShopping, retryShopping, saveShopping, shoppingBody} from './shopping-client.js?actions267';

const reader = document.getElementById('saved-foods-reader');
const panel = document.getElementById('purchase-draft');
const form = panel.querySelector('form');
const date = form.elements.purchaseDate;
const status = form.querySelector('[data-purchase-status]');
const list = form.querySelector('[data-purchase-items]');
const drafts = new Map();
let sourceDate = '';
let owner = '';
let busy = false;

function update() {
    const pending = pendingShopping();
    panel.hidden = !(drafts.size || pending || status.textContent);
    for (const control of form.querySelectorAll('input,select,button')) control.disabled = busy;
    form.querySelector('[type=submit]').disabled = busy || !drafts.size || Boolean(pending);
    retry.hidden = !pending;
}

const retry = button('이전 저장 결과 확인', async () => {
    if (busy || !pendingShopping()) return;
    await perform(retryShopping);
});
retry.type = 'button';
status.after(retry);

function addItem({foodId, name, date: selected, owner: member}) {
    if (busy || !/^member:\d+$/.test(member || '') || member !== accountKey() || !foodId || !name) return;
    if (drafts.size && (sourceDate !== selected || owner !== member)) {
        status.textContent = '다른 날짜의 식재료를 추가하려면 현재 목록을 저장하거나 비워 주세요.';
        update();
        return;
    }
    if (drafts.has(foodId)) {
        status.textContent = '이미 추가한 식재료입니다. 필요한 수량을 목록에서 확인하세요.';
        update();
        return;
    }
    if (!drafts.size) {
        sourceDate = selected;
        owner = member;
        date.value = new Intl.DateTimeFormat('sv-SE',{timeZone: 'Asia/Seoul'}).format(new Date());
    }
    const row = element('li');
    const quantity = element('input');
    Object.assign(quantity, {type: 'number', min: '.001', max: '10000000', step: '.001', required: true});
    const amountLabel = element('label', '필요 수량');
    amountLabel.append(quantity);
    const unit = element('select');
    for (const [value,label] of [['g','g'],['ml','mL'],['ea','개'],['pack','팩'],['bag','봉'],['bottle','병']]) {
        const option = element('option', label);
        option.value = value;
        unit.append(option);
    }
    const unitLabel = element('label', '단위');
    unitLabel.append(unit);
    const remove = button('제외', () => {
        drafts.delete(foodId);
        row.remove();
        status.textContent = '';
        update();
    });
    remove.type = 'button';
    row.append(element('strong', name), amountLabel, unitLabel, remove);
    drafts.set(foodId, {foodId, name, quantity, unit});
    list.append(row);
    status.textContent = '필요한 구매 수량과 단위를 입력하세요.';
    update();
    quantity.focus();
}

async function perform(save) {
    busy = true;
    status.textContent = '구매 목록을 확인하고 있습니다.';
    update();
    try {
        const result = await save();
        if (result.sourceKind === 'CHOICE') {
            list.replaceChildren();
            drafts.clear();
        }
        status.textContent = result.deleted ? '이전 삭제를 확인했습니다.' : '저장된 구매 목록을 확인했습니다.';
    } catch (error) {
        status.textContent = error.message;
    } finally {
        busy = false;
        update();
    }
}

reader.addEventListener('smartnf:purchase-item', event => addItem(event.detail));
form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !drafts.size || owner !== accountKey() || !form.reportValidity()) return;
    const items = Array.from(drafts.values(), item => ({
        foodId: item.foodId, name: item.name, quantities: [
            {unit: item.unit.value, amount: item.quantity.valueAsNumber, evidence: '오늘의 선택 · 구매 수량 직접 입력'}
        ]
    }));
    await perform(() => saveShopping(shoppingBody({shoppingDate: date.value, from: sourceDate, to: sourceDate, kind: 'CHOICE', items})));
});
update();
