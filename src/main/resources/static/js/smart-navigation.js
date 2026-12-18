'use strict';
(() => {
  if (location.pathname.startsWith('/demo/') || location.pathname.startsWith('/preview/mypage')) return;
  const inputs = new Map();
  const handoffKey = 'smartnf.assistant.handoff.v297';
  const account = () => document.querySelector('[data-account-key]')?.dataset.accountKey || 'anonymous';
  const value = element => /^(checkbox|radio)$/.test(element.type) ? element.checked : element.value;
  document.addEventListener('focusin', event => {
    const element = event.target;
    if (element.matches?.('main input,main textarea,main select') && !inputs.has(element)) inputs.set(element, value(element));
  });
  document.addEventListener('input', event => {
    const element = event.target;
    if (element.matches?.('main input,main textarea,main select') && !inputs.has(element)) inputs.set(element, element.defaultValue ?? '');
  });
  const hasChanges = () => [...inputs].some(([element, initial]) => element.isConnected && value(element) !== initial);
  function refreshCurrent() {
    const path = location.pathname, hash = location.hash;
    let id = hash.slice(1);
    if (path.startsWith('/mypage/shopping')) id = 'shopping';
    else if (path === '/mypage/feedback') id = 'feedback';
    else if (path === '/mypage/privacy/activity') id = 'health';
    else if (!id) {
      if (path.startsWith('/mypage/health') || path === '/mypage/consent') id = 'health';
      else if (path === '/mypage/plans') id = 'plans';
      else if (path === '/mypage/daily') id = 'care';
      else if (path === '/mypage/recipes') id = 'recipes';
      else if (path === '/mypage/account') id = 'settings';
      else id = 'dashboard';
    }
    if (id === 'daily' || id === 'period-summary') id = 'care';
    for (const link of document.querySelectorAll('[data-smart-page]')) {
      if (link.dataset.smartPage === id) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    }
  }
  async function go(page) {
    const href = page?.href;
    if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//') || /[\\\r\n]/.test(href)) return false;
    const target = new URL(href, location.origin);
    if (target.origin !== location.origin) return false;
    if (target.pathname + target.search + target.hash === location.pathname + location.search + location.hash) return true;
    if (hasChanges()) {
      const question = '입력한 내용이 변경되었습니다. 저장 여부를 확인해 주세요. 현재 입력을 두고 다른 화면으로 이동할까요?';
      const confirmed = window.SmartNFActionConfirm ? await window.SmartNFActionConfirm(question) : window.confirm(question);
      if (!confirmed) return false;
    }
    try {sessionStorage.setItem(handoffKey, JSON.stringify({id: page.id, account: account(), created: Date.now()}));} catch {}
    // The existing React bundle selects hash tabs at startup. Reload for same-path tabs.
    if (target.pathname === location.pathname && target.search === location.search) {
      history.pushState(null, '', href); location.reload();
    } else location.assign(href);
    return true;
  }
  function consume(pages) {
    try {
      const raw = sessionStorage.getItem(handoffKey);sessionStorage.removeItem(handoffKey);
      if (!raw) return null;
      const item = JSON.parse(raw);
      if (item.account !== account() || Date.now() - item.created > 120000) return null;
      return pages.find(p => p.id === item.id && new URL(p.href,location.origin).pathname === location.pathname) || null;
    } catch {return null;}
  }
  document.addEventListener('click', event => {
    const link = event.target.closest?.('[data-smart-page]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();void go({id:link.dataset.smartPage,href:link.getAttribute('href')});
  });
  const originalReplace = history.replaceState.bind(history);
  history.replaceState = function(...args) {const result = originalReplace(...args);refreshCurrent();return result;};
  window.addEventListener('hashchange', refreshCurrent);
  window.addEventListener('smartnf:saved', () => {for (const [input] of inputs) inputs.set(input,value(input));});
  window.SmartNFNavigation = {go,consume,hasChanges};
  refreshCurrent();
})();
