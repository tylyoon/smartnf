'use strict';
(()=>{
 function start(){
  const key=location.pathname.replace(/\/$/,'').split('/').pop();
  const main=document.querySelector('main');
  if(!['foods','recommendations','diet'].includes(key)||!main||main.querySelector('.hc-workspace'))return;
  const host=main.querySelector(':scope > .container')||main;
  const nav=host.querySelector('nav.fn-tabs[aria-label="건강 식생활 서비스"]');
  const current=nav?.querySelector('[aria-current="page"]');
  if(!current)return;
  document.body.classList.add('hc-page');
  const E=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  for(const old of host.querySelectorAll('[class*="breadcrumb"],nav[aria-label="현재 위치"]'))old.remove();
  const breadcrumb=E('nav',null,'hc-breadcrumb');breadcrumb.setAttribute('aria-label','현재 위치');
  const home=E('a','홈');home.href='/';const health=E('a','헬스케어');health.href='/preview/health';
  const here=E('span',current.textContent);here.setAttribute('aria-current','page');
  const slash=()=>{const n=E('span','/');n.setAttribute('aria-hidden','true');return n;};
  breadcrumb.append(home,slash(),health,slash(),here);
  const layout=E('div',null,'hc-layout'),content=E('div',null,'hc-content');
  nav.classList.replace('fn-tabs','hc-workspace');
  layout.append(nav,content);
  content.append(...host.childNodes);
  host.append(breadcrumb,layout);
  const hero=content.querySelector('.fn-hero');if(hero)hero.classList.add('hc-compact-hero');
  if(key==='foods')return;
  const jump=E('nav',null,'hc-section-links');jump.setAttribute('aria-label','? ?현재 위치??');
  function sections(){jump.replaceChildren();const headings=[...content.querySelectorAll('h2')].filter(h=>!h.closest('[hidden],details:not([open])'));const seen=new Set();
   for(const h of headings){const text=h.textContent.trim();if(!text||seen.has(text)||jump.children.length>=6)continue;seen.add(text);const b=E('button',text);b.type='button';b.addEventListener('click',()=>{h.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});const previous=h.getAttribute('tabindex');h.setAttribute('tabindex','-1');h.focus({preventScroll:true});h.addEventListener('blur',()=>{if(previous===null)h.removeAttribute('tabindex');else h.setAttribute('tabindex',previous);},{once:true});});jump.append(b);}
   jump.hidden=jump.children.length<2;
  }
  if(hero)hero.after(jump);else content.prepend(jump);sections();
  let timer;new MutationObserver(records=>{if(records.every(r=>jump.contains(r.target)))return;clearTimeout(timer);timer=setTimeout(sections,120);}).observe(content,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','open']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
