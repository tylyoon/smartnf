'use strict';
(() => {
    const root = document.getElementById('personal-mypage-root');
    if (!root) return;

    const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
    const metrics = [
        ['체중', 'kg', input => input.weight, input => input.weightTime],
        ['혈압', 'mmHg', input => input.sys == null || input.dia == null ? null : [input.sys, input.dia],
            input => JSON.stringify([input.bpContext, input.bpTime])],
        ['허리둘레', 'cm', input => input.metrics?.waist],
        ['걸음 수', '걸음', input => input.metrics?.steps],
        ['걷기 시간', '분', input => input.metrics?.walkingMinutes],
        ['수면 시간', '시간', input => input.metrics?.sleepHours],
        ['공복혈당', 'mg/dL', input => input.metrics?.fastingGlucose],
        ['총콜레스테롤', 'mg/dL', input => input.metrics?.clinical?.totalCholesterol],
        ['LDL', 'mg/dL', input => input.metrics?.clinical?.ldl],
        ['HDL', 'mg/dL', input => input.metrics?.clinical?.hdl],
        ['중성지방', 'mg/dL', input => input.metrics?.clinical?.triglycerides]
    ];

    let view, version = 0, queued = false;
    let openSummary = location.hash === '#period-summary';
    let jumpToSummary = openSummary;

    function element(tag, text) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        return node;
    }

    function monthRange(month) {
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
        const [year, index] = month.split('-').map(Number);
        const endOfMonth = new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
        return { from: month + '-01', to: endOfMonth < today ? endOfMonth : today };
    }

    function summarize(rows) {
        const records = rows.filter(row => row.input && /^\d{4}-\d{2}-\d{2}$/.test(row.date))
            .sort((a, b) => a.date.localeCompare(b.date));
        return {
            days: new Set(records.map(record => record.date)).size,
            measures: metrics.flatMap(([label, unit, valueOf, groupOf]) => {
                const present = records.flatMap(({ date, input }) => {
                    const value = valueOf(input);
                    return value == null ? [] : [{ date, value, group: groupOf?.(input) }];
                });
                const last = present.at(-1);
                if (!last) return [];
                const first = present.find(row => row.group === last.group && row.date !== last.date);
                return [{ label, unit, first, last }];
            })
        };
    }

    function showSummary(body, rows) {
        const { days, measures } = summarize(rows);
        body.replaceChildren(element('p', days ? '실천·측정 기록 ' + days + '일' : '이달에 저장한 기록이 없습니다.'));
        if (!measures.length) return;
        const list = element('dl');
        function format(row, unit) {
            const values = Array.isArray(row.value) ? row.value : [row.value];
            return row.date.slice(5).replace('-', '.') + ' ' + values.map(value => number.format(value)).join('/') + ' ' + unit;
        }
        for (const { label, unit, first, last } of measures) {
            list.append(element('dt', label), element('dd',
                first ? format(first, unit) + ' → ' + format(last, unit) : format(last, unit) + ' · 비교할 기록 부족'));
        }
        body.append(list);
    }

    async function load(current) {
        const query = monthRange(current.month);
        const request = ++version;
        current.body.replaceChildren(element('p', '기간 요약을 불러오고 있습니다.'));
        try {
            const rows = await window.SmartNFHealthAPI.request('/daily?' + new URLSearchParams(query));
            if (version === request && view === current && current.details.isConnected && current.details.open) {
                showSummary(current.body, rows);
            }
        } catch (error) {
            if (version !== request || view !== current || !current.details.open) return;
            const retry = element('button', '다시 조회');
            retry.type = 'button';
            retry.addEventListener('click', () => load(current));
            current.body.replaceChildren(element('p', '기간 요약 조회 실패 · ' + error.message), retry);
        }
    }

    function refresh() {
        queued = false;
        const daily = root.querySelector('.member-daily-view:not([hidden]):not(.member-history-only)');
        const timeline = daily?.querySelector('.pm-timeline');
        const monthLabel = timeline?.querySelector(':scope > p');
        const month = monthLabel?.textContent.trim().match(/^\d{4}-(?:0[1-9]|1[0-2])\b/)?.[0];
        if (!timeline || !month) {
            if (view) {
                version++;
                view.details.remove();
                view = undefined;
            }
            return;
        }
        const status = daily.querySelector('.pm-status')?.textContent.trim() || '';
        if (view?.timeline === timeline && view.details.isConnected && view.month === month) {
            if (view.status === status) return;
            view.status = status;
            if (view.details.open && /저장했습니다|기록 내용을 삭제했습니다|기간 조회를 갱신하지 못했습니다/.test(status)) void load(view);
            return;
        }
        if (view) view.details.remove();
        version++;
        const details = element('details');
        details.id = 'period-summary';
        details.className = 'mypage-period-summary';
        details.open = openSummary;
        const body = element('div');
        body.setAttribute('aria-live', 'polite');
        const current = { timeline, month, status, details, body };
        view = current;
        details.append(element('summary', '기간 요약 · ' + month.replace('-', '.')), body);
        const raw = timeline.querySelector(':scope > details');
        timeline.insertBefore(details, raw);
        details.addEventListener('toggle', () => {
            if (view !== current || openSummary === details.open) return;
            openSummary = details.open;
            if (openSummary) void load(current);
            else { version++; body.replaceChildren(); }
        });
        if (openSummary) void load(current);
        if (jumpToSummary) {
            jumpToSummary = false;
            details.scrollIntoView({block: 'start'});
        }
    }

    new MutationObserver(() => {
        if (queued) return;
        queued = true;
        queueMicrotask(refresh);
    }).observe(root, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    refresh();
})();
