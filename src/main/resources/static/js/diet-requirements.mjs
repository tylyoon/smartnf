import {preferences} from './diet-handoff.mjs';

const root = document.getElementById('diet-requirements');
const status = root.querySelector('[data-requirement-status]');
const list = root.querySelector('[data-requirement-list]');
const detail = root.querySelector('[data-requirement-detail]');
const api = (path = '', body) => window.SmartNFHealthAPI.request('/diet-requirements' + path, body);
const labels = {recipe: 'MyRecipe', shopping: '구매 목록', plan: '식단 계획'};
const states = {current: '연결됨', changed: '원본 버전 변경', unavailable: '원본 확인 불가'};
const route = version => '/' + encodeURIComponent(version.id) + '/versions/' + version.version;
let sequence = 0;

function node(tag, value) {
    const entry = document.createElement(tag);
    if (value) entry.textContent = value;
    return entry;
}

function button(value, action) {
    const entry = node('button', value);
    entry.type = 'button';
    entry.addEventListener('click', action);
    return entry;
}

async function display(version) {
    const token = ++sequence;
    detail.replaceChildren();
    status.textContent = '버전 확인 중';
    try {
        const result = await api(route(version));
        if (token !== sequence) return;
        detail.append(node('h3', '버전 ' + version.version));
        const links = node('ul');
        for (const row of result.links) links.append(node('li', labels[row.type] + ' · ' + states[row.status]));
        if (!result.links.length) links.append(node('li', '연결된 저장 기록이 없습니다.'));
        detail.append(links);
        const choose = node('select');
        choose.setAttribute('aria-label', '연결할 저장 유형');
        for (const [key, label] of Object.entries(labels)) {
            const option = node('option', label);
            option.value = key;
            choose.append(option);
        }
        const options = node('div');
        let sourceVersion = 0;
        choose.addEventListener('change', () => { sourceVersion++; options.replaceChildren(); });
        detail.append(choose, button('연결 가능한 기록 조회', async () => {
            const type = choose.value;
            const selected = ++sourceVersion;
            options.replaceChildren();
            try {
                const records = await api('/available?type=' + type);
                if (token !== sequence || selected !== sourceVersion) return;
                if (!records.length) options.append(node('p', '연결 가능한 기록이 없습니다.'));
                for (const record of records) options.append(button(record.label + ' · 연결', async event => {
                    event.currentTarget.disabled = true;
                    try {
                        await api(route(version) + '/links', {type, id: record.id, revision: record.revision});
                        if (token === sequence) await display(version);
                    } catch (error) {
                        if (token === sequence) status.textContent = error.message;
                        if (event.target.isConnected) event.target.disabled = false;
                    }
                }));
            } catch (error) {
                if (token === sequence && selected === sourceVersion) status.textContent = error.message;
            }
        }), options);
        const edit = node('fieldset');
        edit.append(node('legend', '새 버전의 개선 항목'));
        for (const [code, item] of Object.entries(preferences)) {
            const label = node('label');
            const box = node('input');
            Object.assign(box, {type: 'checkbox', value: code, checked: version.preferences.includes(code)});
            label.append(box, item.label);
            edit.append(label);
        }
        let receipt;
        edit.addEventListener('change', () => { receipt = undefined; });
        const revise = button('새 버전 확정', async () => {
            revise.disabled = true;
            status.textContent = '새 버전 저장 중';
            try {
                receipt ??= crypto.randomUUID();
                const preferences = [...edit.querySelectorAll('input:checked')].map(box => box.value);
                await api('', {requestKey: receipt, id: version.id, expectedVersion: version.version, preferences, targets: version.targets});
                if (token === sequence) await refresh();
            } catch (error) {
                if (token === sequence) status.textContent = error.message;
            } finally {
                revise.disabled = false;
            }
        });
        edit.append(revise);
        detail.append(edit);
        status.textContent = '기존 연결은 확정 당시 버전에 보관됩니다.';
    } catch (error) {
        if (token === sequence) status.textContent = error.message;
    }
}

async function refresh() {
    const token = ++sequence;
    list.replaceChildren();
    detail.replaceChildren();
    status.textContent = '저장 기록 확인 중';
    try {
        const versions = await api();
        if (token !== sequence) return;
        for (const version of versions) {
            const caption = version.preferences.map(code => preferences[code]?.label).filter(Boolean).join(' · ');
            list.append(button('버전 ' + version.version + ' · ' + caption, () => display(version)));
        }
        status.textContent = versions.length ? '' : '확정된 요구사항이 없습니다.';
    } catch (error) {
        if (token === sequence) status.textContent = error.message;
    }
}
root.querySelector('[data-requirement-load]').addEventListener('click', refresh);
