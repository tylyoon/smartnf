import {api} from './food-studio-core.js';
import {element, money, table} from './business-format.js';

const metrics = {
    quality:'불량·파손 비율', freshness:'최소 잔여 소비기한 충족률', delivery:'납기 준수율',
    accuracy:'상품·규격·수량 일치율', response:'첫 답변 평균 시간', resolution:'기한 내 조치 완료율'
};
const ratingNames = {quality:'품질', freshness:'신선도', delivery:'배송', accuracy:'정확성', response:'응대', resolution:'문제 해결'};
const issues = {NONE:'문제 없음', QUALITY:'품질', FRESHNESS:'신선도', DELIVERY:'배송', ACCURACY:'상품·규격·수량',
    RESPONSE:'응대', RESOLUTION:'문제 해결', OTHER:'기타'};
const $ = id => document.getElementById(id);
const filter = $('partner-metrics-filter');
const result = $('partner-metrics-result');
const status = $('partner-metrics-status');
const org = $('org');
const formField = name => filter.elements.namedItem(name);
let loaded;
let revision = 0;
let saving = false;
let pending;
const stamp = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit'}).format(new Date());
formField('month').value = stamp;

function label(title, input) {
    const wrapper = element('label', title);
    wrapper.append(input);
    return wrapper;
}

function selection(name, values, selected = '') {
    const select = element('select');
    select.name = name;
    for (const [key, title] of values) select.add(new Option(title, key));
    select.value = selected;
    return select;
}

function input(name, type, value) {
    const field = element(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') field.type = type;
    field.name = name;
    field.value = value ?? '';
    return field;
}

async function call(action, payload) {
    const response = await api('/api/me/business-trade/' + action, payload);
    if (response.error) throw Error(response.error);
    return response;
}

function periodStart() {
    const [year, month] = formField('month').value.split('-');
    const first = formField('period').value === 'QUARTER' ? Math.floor((Number(month) - 1) / 3) * 3 + 1 : month;
    return year + '-' + String(first).padStart(2, '0') + '-01';
}

function reset() {
    revision++;
    loaded = null;
    status.textContent = '';
    result.replaceChildren();
}

async function load(page = 1) {
    const company = org.value;
    if (!company) {
        status.textContent = '작업 업체를 선택하세요.';
        return;
    }
    const version = ++revision;
    loaded = null;
    result.replaceChildren();
    status.textContent = '목표와 피드백을 조회하는 중입니다.';
    const query = {org:company, period:formField('period').value, periodStart:periodStart(),
        side:formField('side').value, partner:formField('partner').value, page};
    try {
        const data = await call('partnerOverview', query);
        if (version !== revision || org.value !== company) return;
        formField('partner').replaceChildren(new Option('전체', ''), ...data.partners.map(p => new Option(p.name + ' · ' + p.id, p.id)));
        formField('partner').value = query.partner;
        loaded = query;
        render(data);
        status.textContent = data.start + ' ~ ' + data.end;
    } catch (error) {
        if (version === revision && org.value === company) status.textContent = error.message;
    }
}

function actionForm(action, caption, fields, context) {
    const form = element('form', null, 'business-panel');
    const controls = element('div', null, 'business-form-grid');
    controls.append(...fields);
    const submit = element('button', caption);
    submit.type = 'submit';
    const notice = element('p', '', 'business-note');
    notice.setAttribute('role', 'status');
    form.append(controls, submit, notice);
    const query = loaded;
    form.onsubmit = async event => {
        event.preventDefault();
        if (saving || query !== loaded || org.value !== query.org) return;
        saving = true;
        submit.disabled = true;
        notice.textContent = '';
        const payload = {...Object.fromEntries(new FormData(form)), ...context, org:query.org};
        const key = JSON.stringify([action, payload]);
        if (pending?.key !== key) pending = {key, id:crypto.randomUUID()};
        try {
            await call(action, {...payload, requestId:pending.id});
            pending = null;
            if (query === loaded && org.value === query.org) await load(query.page);
        } catch (error) {
            notice.textContent = error.message;
        } finally {
            saving = false;
            submit.disabled = false;
        }
    };
    return form;
}

function metricValue(key, metric) {
    if (metric.value === null) return '자료 없음';
    if (key === 'response') return metric.value + '분';
    return metric.value + '%';
}

function render(data) {
    const {role, side} = data;
    const canEdit = role === 'ADMIN' || role === side;
    if (data.targets.length) {
        result.append(element('p', '목표 실적은 주문 등록일에 귀속한 검수금액입니다. 구매 예산은 기존 기간 예산을 사용합니다.', 'business-note'));
        result.append(element('h4', '기간 목표·실적'));
        table(result, '기간 목표·실적', data.targets, [
            ['name','업체·거래처'], ['goal','목표',v => v === null ? '자료 없음' : money(v)],
            ['actual','실적',money], ['rate','달성률',v => v === null ? '자료 없음' : v + '%']
        ]);
        if (data.budget) {
            const b = data.budget;
            const budget = b['기간 예산'];
            result.append(element('p', '기간 예산 ' + (budget === null ? '자료 없음' :
                money(budget) + ' · 잔액 ' + money(b['예산 잔액'])) + ' · 검수 지출 ' + money(b['전체 검수 기준 구매지출'])));
        }
        if (canEdit || role === 'FINANCE') {
            const partners = selection('partner', data.targets.map(target => [target.partner, target.name]), loaded.partner);
            const amount = input('amount', 'number');
            amount.required = true;
            amount.min = 1;
            amount.max = 10 ** 12;
            function selectedGoal() {
                amount.value = data.targets.find(target => target.partner === partners.value)?.goal ?? '';
            }
            partners.onchange = selectedGoal;
            selectedGoal();
            result.append(actionForm('partnerGoal', '목표 저장', [label('목표 적용 범위', partners), label('목표 금액(원)', amount)],
                {period:loaded.period, periodStart:loaded.periodStart, side}));
        }
    }
    const latest = data.trend.at(-1);
    result.append(element('p', '검수 완료 주문 ' + latest.orders + '건 · 평가 ' + latest.rated + '건 · 미평가 ' + (latest.orders - latest.rated) + '건'));
    result.append(element('p', '검수 입고일 기준. 괄호 안 건수는 지표별 확인 자료 수입니다. 신선도는 합의 조건과 입고 로트, 배송은 모든 출고의 도착 기록을 사용합니다.', 'business-note'));
    const current = Object.entries(metrics).map(([key, name]) => ({name, ...latest.metrics[key], key}));
    result.append(element('h4', '항목별 지표와 고객 평가'));
    table(result, '항목별 지표와 고객 평가', current, [
        ['name','항목'], ['value','자동 지표',(_,row) => metricValue(row.key, row)],
        ['count','지표 자료 수'], ['rating','고객 평균',v => v === null ? '미평가' : v + ' / 5'], ['ratingCount','평가 건수']
    ]);
    result.append(element('h4', '최근 6개 기간 자동 지표 추이'));
    table(result, '최근 6개 기간 자동 지표 추이', data.trend, [
        ['start','기간',(_,row) => row.start + ' ~ ' + row.end], ['rated','평가 건수'],
        ...Object.entries(metrics).map(([key, name]) => ['metrics', name, values => {
            const metric = values[key];
            return metric.value === null ? '자료 없음' : metricValue(key, metric) + ' (' + metric.count + '건)';
        }])
    ]);
    result.append(element('h4', '최근 6개 기간 고객 평가 추이'));
    table(result, '최근 6개 기간 고객 평가 추이', data.trend, [
        ['start','기간',(_,row) => row.start + ' ~ ' + row.end],
        ...Object.entries(ratingNames).map(([key, name]) => ['metrics', name, values => {
            const metric = values[key];
            return metric.rating === null ? '미평가' : metric.rating + ' / 5 (' + metric.ratingCount + '건)';
        }])
    ]);
    result.append(element('h4', '납품 완료 주문 평가'));
    if (!data.feedback.length) result.append(element('p', '조회 기간에 확인할 납품 완료 주문이 없습니다.', 'business-note'));
    for (const row of data.feedback) renderFeedback(row, side, role);
    if (data.pages > 1) {
        const nav = element('div', null, 'business-actions');
        for (const [offset, title] of [[-1, '이전 주문'], [1, '다음 주문']]) {
            const button = element('button', title, 'secondary');
            button.type = 'button';
            button.disabled = data.page + offset < 1 || data.page + offset > data.pages;
            button.onclick = () => load(data.page + offset);
            nav.append(button);
        }
        nav.append(element('span', data.page + ' / ' + data.pages));
        result.append(nav);
    }
    if (data.openOrders.length && canEdit) {
        const section = element('details');
        section.append(element('summary', '출고 전 최소 잔여 소비기한 합의'));
        for (const row of data.openOrders) {
            const term = row.freshness;
            section.append(element('p', row.name + ' · ' + row.partner + ' · ' + row.id +
                (term ? ' · ' + term.min_days + '일 ' + (term.agreed ? '합의 완료' : '동의 대기') : ' · 자료 없음')));
            if (term?.agreed || side === 'BUY' && !term) continue;
            const days = input('minDays', side === 'SELL' ? 'number' : 'hidden', term?.min_days);
            days.min = 0;
            days.max = 3650;
            days.required = true;
            section.append(actionForm('orderFreshness', side === 'SELL' ? '조건 제시' : term.min_days + '일 조건에 동의',
                [side === 'SELL' ? label('최소 잔여 소비기한(일)', days) : days], {id:row.id}));
        }
        result.append(section);
    }
}

function renderFeedback(row, side, role) {
    const card = element('details', null, 'business-panel');
    const buyer = side === 'BUY' && (role === 'ADMIN' || role === 'BUY');
    const seller = side === 'SELL' && (role === 'ADMIN' || role === 'SELL');
    card.append(element('summary', row.name + ' · ' + row.partner + ' · ' + row.id + ' · ' + row.receiptDay +
        ' · ' + (row.review ? '평가 작성' : '미평가')));
    if (row.freshness?.agreed) {
        card.append(element('p', '합의한 최소 잔여 소비기한 · ' + row.freshness.min_days + '일', 'business-note'));
    }
    if (row.review) {
        card.append(element('p', Object.entries(ratingNames).map(([key, name]) => name + ' ' + row.review[key] + '점').join(' · ')),
            element('p', '문제 유형 · ' + issues[row.review.issue]));
        if (row.review.opinion) card.append(element('p', '고객 의견 · ' + row.review.opinion));
        if (row.reply) card.append(element('p', '공급자 답변 · ' + row.reply.reply));
        else if (seller) {
            const reply = input('reply', 'textarea');
            reply.maxLength = 2000;
            reply.required = true;
            card.append(actionForm('orderReviewReply', '답변 등록', [label('답변', reply)], {id:row.id}));
        } else card.append(element('p', '공급자 답변 대기'));
    } else if (buyer) {
        const fields = Object.entries(ratingNames).map(([key, name]) => {
            const choices = [['','선택하세요'], ...[1,2,3,4,5].map(score => [score, score + '점'])];
            const select = selection(key, choices);
            select.required = true;
            return label(name, select);
        });
        const issue = selection('issue', [['','선택하세요'], ...Object.entries(issues)]);
        issue.required = true;
        const opinion = input('opinion', 'textarea');
        opinion.maxLength = 2000;
        fields.push(label('문제 유형', issue), label('의견 (선택)', opinion));
        card.append(actionForm('orderReview', '고객 평가 등록', fields, {id:row.id}));
    }
    if (side === 'BUY' && (role === 'ADMIN' || role === 'STORE')) {
        const checks = [['qualityOk','quality_ok','품질 확인'], ['productOk','product_ok','상품 일치'], ['specOk','spec_ok','규격 일치']];
        const controls = checks.map(([key, stored, title]) => label(title, selection(key,
            [['','미확인'], ['1','적합'], ['0','부적합']], String(row.inspection?.[stored] ?? ''))));
        card.append(actionForm('orderInspection', '실물 검수 결과 저장', controls, {id:row.id}));
    }
    result.append(card);
}

filter.onsubmit = event => { event.preventDefault(); load(); };
filter.onchange = reset;
function clearCompany() {
    reset();
    formField('partner').replaceChildren(new Option('전체', ''));
}
org.addEventListener('change', clearCompany);
org.addEventListener('smartnf-org-context', () => {
    clearCompany();
    if (org.value) load();
});
if (org.value) load();
