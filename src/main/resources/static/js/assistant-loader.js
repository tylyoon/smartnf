'use strict';
(() => {
  const demo = location.pathname.startsWith('/demo/') || location.pathname.startsWith('/preview/mypage');
  if (!demo) {
    const css=document.createElement('link');css.rel='stylesheet';css.href='/css/smart-assistant.css?v=301';document.head.append(css);
  }
  const script=document.createElement('script');script.src=demo?'/js/chat-widget.js':'/js/smart-assistant.js?v=301';document.body.append(script);
})();
