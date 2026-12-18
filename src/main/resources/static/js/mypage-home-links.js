'use strict';
(() => {
    // Existing assistant links and bookmarks use tabs on the former home page.
    const legacyTabs = new Map([
        ['health', '/mypage/health'], ['plans', '/mypage/plans'],
        ['meals', '/mypage/daily#meals'], ['care', '/mypage/daily'],
        ['daily', '/mypage/daily'], ['feedback', '/mypage/feedback'],
        ['settings', '/mypage/daily#settings']
    ]);
    function followLegacyTab() {
        const target = legacyTabs.get(location.hash.slice(1));
        if (!target) return;
        const destination = new URL(target, location.origin);
        destination.search = location.search;
        location.replace(destination);
    }
    window.addEventListener('hashchange', followLegacyTab);
    followLegacyTab();
})();
