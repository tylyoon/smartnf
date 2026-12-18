'use strict';
(() => {
    const host = document.getElementById('mypage-health-preferences');
    const workspace = document.getElementById('personal-mypage-root');
    if (!host || !workspace) return;

    const nextPageChecks = new WeakMap();

    function syncHistoryPagination(health) {
        const historyList = health.querySelector('.mh-history');
        const pager = [...health.querySelectorAll('.mh-tabs')].find(group =>
            [...group.querySelectorAll('button')].some(button => button.textContent.trim() === '다음 이력'));
        if (!pager) return;
        const [previous, next] = pager.querySelectorAll('button');
        if (!previous || !next) return;
        if (!previous.disabled) {
            pager.hidden = false;
            return;
        }
        const firstRow = historyList?.firstElementChild;
        if (!firstRow || next.disabled) {
            pager.hidden = true;
            return;
        }
        // A full first page alone does not tell us whether another version exists.
        const check = nextPageChecks.get(firstRow);
        pager.hidden = check !== true;
        if (check !== undefined) return;
        const request = window.SmartNFHealthAPI?.request;
        if (!request) {
            pager.hidden = false;
            return;
        }
        nextPageChecks.set(firstRow, 'pending');
        request('/history?page=1').then(rows => {
            nextPageChecks.set(firstRow, !Array.isArray(rows) || rows.length > 0);
        }, () => {
            nextPageChecks.set(firstRow, true);
        }).finally(syncHealthView);
    }

    function syncHealthView() {
        const health = workspace.querySelector('.my-health');
        const activeTab = health?.querySelector('.mh-tabs button[aria-pressed="true"]');
        const latest = activeTab?.textContent.trim() === '최신 건강정보';
        host.hidden = !latest || location.pathname !== '/mypage/health';

        const status = health?.querySelector(':scope > [role="status"]');
        if (!health || !status) return;
        syncHistoryPagination(health);
        const emptyCard = [...health.querySelectorAll('h3')]
            .some(heading => heading.textContent.trim() === '저장된 건강정보가 없습니다');
        const duplicate = status.textContent.trim() === '아직 계정에 저장한 건강정보가 없습니다.';
        status.hidden = duplicate && (emptyCard || !latest);

        const reload = [...health.querySelectorAll('.mh-tabs > button')]
            .find(button => !button.hasAttribute('aria-pressed') &&
                ['다시 불러오기', '저장본 다시 조회'].includes(button.textContent.trim()));
        if (!reload) return;
        const needsRecovery = !health.querySelector('.nr-card') && Boolean(status.textContent.trim());
        reload.hidden = !latest && !needsRecovery;
        if (reload.textContent !== '저장본 다시 조회') reload.textContent = '저장본 다시 조회';
    }

    function placeFoodConditions(observer) {
        const panel = document.getElementById('food-conditions');
        if (!panel || panel.parentElement === host) return;
        const summary = panel.querySelector('summary');
        if (summary) summary.textContent = '식사 조건 관리';
        host.append(panel);
        observer.disconnect();
    }

    if (location.pathname === '/mypage/health') {
        const placementObserver = new MutationObserver(() => placeFoodConditions(placementObserver));
        placementObserver.observe(document.getElementById('main'), { childList: true });
        placeFoodConditions(placementObserver);
    }

    const viewObserver = new MutationObserver(syncHealthView);
    viewObserver.observe(workspace, {
        childList: true, characterData: true, subtree: true, attributes: true,
        attributeFilter: ['aria-pressed']
    });
    syncHealthView();
})();
