'use strict';
(() => {
    const root = document.querySelector('#health-db-bootstrap');
    const actions = document.querySelector('#hg-summary .hg-summary-actions');
    if (!root || !actions) return;

    const api = window.SmartNFHealthAPI;
    const consentEventId = root.dataset.consentEvent ? Number(root.dataset.consentEvent) : null;
    const profileId = root.dataset.profileId ? Number(root.dataset.profileId) : null;
    let careId = root.dataset.careId ? Number(root.dataset.careId) : null;
    let blocked = root.dataset.failed === 'true' || root.dataset.agreed !== 'true';
    let pending = null, busy = false, frozen = [];

    const panel = document.createElement('div');
    panel.className = 'hg-account-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ui-button';
    save.textContent = '관리 항목 저장';
    save.disabled = blocked;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const notice = document.querySelector('.hg-save-note');
    notice.textContent = '선택한 관리 항목을 MyPage에 보관하려면 관리 항목 저장을 누르세요.';
    const link = document.createElement('a');
    link.href = '/mypage#care';
    link.textContent = '저장한 관리 항목 보기 →';
    if (root.dataset.failed === 'true') status.textContent = '저장된 정보를 준비하지 못했습니다. 새로고침해 주세요.';
    else if (blocked) {
        status.textContent = '관리 항목 저장에는 건강정보 저장 동의가 필요합니다.';
        link.href = '/mypage/consent';
        link.textContent = 'MyPage에서 저장 안내 보기 →';
    } else if (root.dataset.careReview === 'true') {
        status.textContent = '건강정보가 변경되었습니다. 저장할 관리 항목을 다시 확인해 주세요.';
    }
    panel.append(save, status, link);
    actions.append(panel);

    const summary = document.querySelector('#hg-summary-list');
    function lockSelection() {
        summary.inert = true;
        frozen = [...document.querySelectorAll('[data-hi-tab], [data-hi-panel="guide"] button, [data-hi-panel="guide"] input')]
            .filter(control => control !== save && !control.disabled);
        for (const control of frozen) control.disabled = true;
    }

    function unlockSelection() {
        summary.inert = false;
        for (const control of frozen) control.disabled = false;
        frozen = [];
    }

    save.addEventListener('click', async () => {
        if (busy || blocked) return;
        busy = true;
        save.disabled = true;
        try {
            if (!pending) {
                if (document.querySelector('#sl-demo').getAttribute('aria-pressed') === 'true')
                    throw Error('내 건강정보 기준 보기에서 관리 항목을 선택해 주세요.');
                const selected = window.SmartNFHealthGuide.confirmForSave();
                if (!selected.items.length && !await window.SmartNFActionConfirm('관리 항목이 없는 목록을 MyPage에 저장할까요?')) return;
                pending = {requestId: crypto.randomUUID(), expectedCurrentSetId: careId, profileId, consentEventId,
                    demo: false, confirmedByUser: true, items: structuredClone(selected.items)};
                lockSelection();
            }
            save.textContent = '저장 중…';
            status.textContent = '관리 항목을 저장하고 확인하고 있습니다.';
            const result = await api.request('/care', pending);
            const check = await api.request('/care');
            if (check.care?.id !== result.id) throw Error('관리 항목의 저장 결과를 확인하지 못했습니다.');

            const count = pending.items.length;
            careId = result.id;
            pending = null;
            unlockSelection();
            if (!count) window.SmartNFCareState.clear();
            window.SmartNFHealthGuide.saved?.();
            window.dispatchEvent(new Event('smartnf:saved'));
            status.textContent = '✓ 관리 항목 ' + count + '개 저장 완료';
        } catch (error) {
            if (error.status && error.status < 500) {
                pending = null;
                blocked = [401, 403, 409].includes(error.status);
                unlockSelection();
            }
            status.textContent = error.message + (pending ? ' 같은 요청으로 저장 결과를 다시 확인하세요.'
                : blocked ? ' 새로고침하여 최신 건강정보와 동의 상태를 확인하세요.' : '');
        } finally {
            busy = false;
            save.disabled = blocked;
            save.textContent = pending ? '저장 결과 다시 확인' : '관리 항목 저장';
        }
    });

    window.addEventListener('beforeunload', event => {
        if (pending) {
            event.preventDefault();
            event.returnValue = '';
        }
    });
    window.addEventListener('focus', async () => {
        if (busy || pending) return;
        try {
            const consent = await api.request('/consent');
            if (consent.agreed !== (root.dataset.agreed === 'true') || (consent.eventId ?? null) !== consentEventId) {
                api.clear();
                location.reload();
                return;
            }
            if (!consent.agreed) return;
            const latest = await api.request('/profile');
            if ((latest.profile?.id ?? null) !== profileId) location.reload();
        } catch (error) {
            if ([401, 403, 409].includes(error.status)) {
                api.clear();
                location.reload();
            }
        }
    });
})();
