'use strict';
(() => {
  const root=document.getElementById('smartnf-chat-root');if(!root)return;
  const element=(tag,text,className)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(className)n.className=className;return n;};
  const toggle=element('button','✦ AI 도움','smart-chat-toggle');toggle.type='button';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','smart-chat-panel');
  const panel=element('section',null,'smart-chat-panel');panel.id='smart-chat-panel';panel.hidden=true;panel.setAttribute('aria-label','SmartNF 페이지 안내와 레시피 추천');
  const heading=element('div',null,'smart-chat-heading');heading.append(element('h2','SmartNF 이용 도우미'));
  const close=element('button','닫기');close.type='button';heading.append(close);
  const log=element('div',null,'smart-chat-log');log.setAttribute('role','log');log.setAttribute('aria-live','polite');log.setAttribute('aria-relevant','additions');
  const form=element('form'),label=element('label','이동할 페이지 또는 추천받을 재료');
  const input=element('textarea');input.id='smart-chat-message';input.rows=2;input.maxLength=500;input.placeholder='예: 소고기 버섯으로 레시피 추천해줘';label.htmlFor=input.id;
  const controls=element('div',null,'smart-chat-controls');const send=element('button','보내기');send.type='submit';
  const consentLabel=element('label',null,'smart-chat-ai');const consent=element('input');consent.type='checkbox';consentLabel.append(consent,document.createTextNode('AI 안내·레시피 추천 사용'));
  const privacy=element('p','선택하면 입력한 메시지·공개 기능 설명 또는 요청한 재료·인분·제외 조건을 Gemini로 전송합니다. 추천 조건은 세션에서 15분간 이어집니다. 건강 기록·현재 입력란·메일 원문은 자동 첨부하지 않습니다. 민감정보와 비밀값은 입력하지 마세요.','smart-chat-privacy');
  controls.append(send,consentLabel);form.append(label,input,controls,privacy);panel.append(heading,log,form);root.append(panel,toggle);
  let pages=[],busy=false,configured=false,authenticated=false,loaded=false;
  function open() {panel.hidden=false;toggle.setAttribute('aria-expanded','true');input.focus();}
  function shut() {panel.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.focus();}
  toggle.onclick=()=>panel.hidden?open():shut();close.onclick=shut;
  panel.addEventListener('keydown',event=>{if(event.key==='Escape')shut();});
  function append(text,role='assistant',links=[]) {
    const message=element('div',null,'smart-chat-message '+role);message.append(element('p',text));
    if(links.length) {
      const choices=element('div',null,'smart-chat-choices');
      for(const page of links) {const button=element('button',page.label);button.type='button';button.onclick=()=>navigate(page);choices.append(button);}message.append(choices);
    }
    log.append(message);while(log.children.length>24)log.firstElementChild.remove();log.scrollTop=log.scrollHeight;return message;
  }
  async function navigate(page) {
    if(!pages.some(item=>item.id===page.id&&item.href===page.href))return;
    const moved=await window.SmartNFNavigation?.go(page);
    if(!moved)append('입력한 내용을 유지하고 현재 화면에 머물렀습니다.');
  }
  const account=()=>document.querySelector('[data-account-key]')?.dataset.accountKey||'anonymous';
  const headers=()=>({Accept:'application/json','Content-Type':'application/json',
    [document.querySelector('meta[name="_csrf_header"]')?.content||'X-CSRF-TOKEN']:document.querySelector('meta[name="_csrf"]')?.content||'',
    'X-SmartNF-Account':account()});
  async function load() {
    try {
      const response=await fetch('/api/me/navigation',{headers:headers(),cache:'no-store',credentials:'same-origin'});
      if(response.redirected||!response.ok||!response.headers.get('content-type')?.includes('json'))throw Error();
      const data=await response.json();pages=Array.isArray(data.pages)?data.pages:[];configured=!!data.aiConfigured;authenticated=true;
      consent.disabled=!configured;consentLabel.title=configured?'직접 입력한 메시지만 AI로 전송합니다.':'AI 설정을 사용할 수 없습니다. 메뉴 안내는 계속 이용할 수 있습니다.';
      const handoff=window.SmartNFNavigation?.consume(pages);
      if(handoff){append(handoff.label+': '+handoff.help);open();}
      else append('페이지 이동과 기능 안내를 돕습니다. AI 사용을 선택하면 “소고기 버섯으로 레시피 추천해줘”처럼 바로 추천받을 수 있습니다. 예: ‘내 레시피 열어줘’, ‘이 화면에서 뭘 할 수 있어?’');
    } catch {
      consent.disabled=true;append('로그인 후 개인 메뉴와 기능 안내를 이용할 수 있습니다.');
      const login=element('a','로그인');login.href='/login';log.lastElementChild.append(login);
    } finally {loaded=true;}
  }
  form.onsubmit=async event=>{
    event.preventDefault();const message=input.value.trim();if(!message||busy||!loaded)return;
    if(!authenticated){append('로그인 상태를 확인한 뒤 다시 이용해 주세요.');return;}
    busy=true;send.disabled=true;input.value='';append(message,'user');panel.setAttribute('aria-busy','true');
    const pending=append('요청을 확인하고 있습니다. 레시피 추천은 최대 45초 정도 걸릴 수 있습니다.');
    const owner=account();
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),60000);
    try {
      const response=await fetch('/api/me/assistant',{method:'POST',headers:headers(),credentials:'same-origin',cache:'no-store',signal:controller.signal,
        body:JSON.stringify({message,current:location.pathname+location.hash,useAi:configured&&consent.checked})});
      if(response.redirected||!response.headers.get('content-type')?.includes('json'))throw Error('로그인 상태가 바뀌었습니다. 새로고침 후 다시 이용하세요.');
      if(!response.ok)throw Error(response.status===429?'요청이 많습니다. 잠시 후 다시 이용하세요.':response.status===400?'재료는 200자 이내, 인분은 1~24로 입력하세요.':'요청을 완료하지 못했습니다. 로그인 상태를 확인하고 다시 시도하세요.');
      const reply=await response.json();const allowed=(reply.pages||[]).map(p=>pages.find(item=>item.id===p.id&&item.href===p.href)).filter(Boolean);
      if(owner!==account())throw Error('로그인 계정이 바뀌었습니다. 새로고침 후 다시 이용하세요.');
      const entry=append((reply.source==='GEMINI_RECIPE'?'AI 레시피 추천 · ':reply.source==='GEMINI'?'AI 기능 안내 · ':'기능 안내 · ')+reply.text,'assistant',allowed);
      if(reply.action==='RECIPES'&&Array.isArray(reply.recipes)) {
        const {renderRecipeCards}=await import('/js/assistant-recipes.js?v=301');
        if(owner!==account())throw Error('로그인 계정이 바뀌었습니다.');
        renderRecipeCards(entry,reply.recipes,owner);log.scrollTop=log.scrollHeight;
      }
      if(reply.action==='NAVIGATE'&&allowed.length===1)await navigate(allowed[0]);
    } catch(error) {append(error.name==='AbortError'?'응답 시간이 초과됐습니다. 아래 메뉴로 이동할 수 있습니다.':error.message,'assistant',pages.filter(p=>['dashboard','recipes','documents'].includes(p.id)));}
    finally {clearTimeout(timeout);pending.remove();panel.removeAttribute('aria-busy');busy=false;send.disabled=false;input.focus();}
  };
  input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();form.requestSubmit();}});
  window.addEventListener('pagehide',()=>{log.replaceChildren();input.value='';consent.checked=false;});
  void load();
})();
