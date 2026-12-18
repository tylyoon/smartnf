'use strict';
(() => {
    const root = document.getElementById('personal-mypage-root');
    if (!root) return;
    let pending;

    function messageAt(anchor, kind, text) {
        let message = anchor.parentElement.querySelector(':scope > [data-daily-message="' + kind + '"]');
        if (!message) {
            message = document.createElement('p');
            message.dataset.dailyMessage = kind;
            message.setAttribute('role', kind === 'input' ? 'alert' : 'status');
            anchor.after(message);
        }
        if (message.textContent !== text) message.textContent = text;
        return message;
    }

    function bloodPressureError(systolic, diastolic) {
        if (Boolean(systolic) !== Boolean(diastolic)) return '수축기와 이완기 값을 함께 입력하세요.';
        if (systolic && Number(systolic) < Number(diastolic)) {
            return '수축기 값이 이완기보다 낮습니다. 두 입력란에 적은 값을 다시 확인하세요.';
        }
        return '';
    }

    root.addEventListener('submit', event => {
        const form = event.target;
        if (!form.closest('#daily-editor')) return;
        const actions = form.querySelector('.pm-actions');
        if (!actions) return;
        const sys = form.querySelector('input[type="number"][min="30"][max="300"]');
        const dia = form.querySelector('input[type="number"][min="20"][max="200"]');
        const error = bloodPressureError(sys?.value || '', dia?.value || '');
        if (error) {
            event.preventDefault();
            event.stopPropagation();
            messageAt(actions, 'input', error);
            (sys?.value ? dia : sys)?.focus();
            return;
        }
        messageAt(actions, 'input', '');
        pending = { kind: 'record', started: false, initial: dailyStatus() };
    }, true);

    root.addEventListener('invalid', event => {
        const actions = event.target.closest('#daily-editor form')?.querySelector('.pm-actions');
        if (actions) messageAt(actions, 'input', '입력 범위와 형식을 확인하세요. ' + event.target.validationMessage);
    }, true);

    root.addEventListener('input', event => {
        const form = event.target.closest('#daily-editor form');
        const inputMessage = form?.querySelector('[data-daily-message="input"]');
        if (inputMessage) inputMessage.textContent = '';
    });

    root.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button || button.disabled || !button.closest('.member-daily-view')) return;
        const label = button.textContent.trim();
        if (label === '이 날짜 입력·수정') {
            const heading = root.querySelector('#daily-editor h2');
            if (heading) {
                heading.tabIndex = -1;
                heading.focus({preventScroll: true});
                heading.scrollIntoView({block: 'start'});
            }
        } else if (label === '선택 항목 저장') {
            pending = { kind: 'selection', started: false, initial: dailyStatus() };
        } else if (label === '이 날짜 기록 내용 삭제' || label === '최신 기록 다시 불러오기') {
            pending = { kind: 'record', started: false, initial: dailyStatus() };
        }
    }, true);

    function dailyStatus() {
        return root.querySelector('.member-daily-view:not([hidden]) > .pm-status')?.textContent.trim() || '';
    }

    function syncFeedback() {
        const daily = root.querySelector('.member-daily-view:not([hidden])');
        if (!daily) {pending = undefined;return;}
        const selection = [...daily.querySelectorAll('button')]
            .find(button => button.textContent.trim() === '선택 항목 저장');
        const selectionNote = selection?.parentElement.querySelector(':scope > [data-daily-message="selection"]');
        if (selection?.disabled && !dailyStatus().startsWith('처리 중')) {
            if (!selectionNote) {
                const note = document.createElement('small');
                note.dataset.dailyMessage = 'selection';
                note.textContent = '저장할 변경사항이 없습니다.';
                selection.after(note);
            }
        } else if (selectionNote) {
            selectionNote.remove();
        }
        if (!pending) return;
        const text = dailyStatus();
        if (!text || !pending.started && text === pending.initial) return;
        const anchor = pending.kind === 'selection' ? selection : daily.querySelector('#daily-editor form .pm-actions');
        if (anchor) messageAt(anchor, 'result', text);
        if (text.startsWith('처리 중')) pending.started = true;
        else pending = undefined;
    }
    new MutationObserver(syncFeedback).observe(root, {
        childList: true, characterData: true, subtree: true, attributes: true,
        attributeFilter: ['disabled', 'hidden']
    });
    syncFeedback();
})();
