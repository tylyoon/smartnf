import React, {useState, useEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';

function ChatWidget() {
  const [open,setOpen]=useState(false);
  const [input,setInput]=useState('');
  const [messages,setMessages]=useState([]);
  const dialog=useRef(null),inputRef=useRef(null),previousFocus=useRef(null),log=useRef(null);
  const close=()=>{setOpen(false);previousFocus.current?.focus();};
  const show=()=>{previousFocus.current=document.activeElement;setOpen(true);};
  useEffect(()=>{
    const handler=e=>{if(e.target.closest('[data-open-chat]'))show();};
    document.addEventListener('click',handler);
    return ()=>document.removeEventListener('click',handler);
  },[]);
  useEffect(()=>{
    if(open){document.body.classList.add('ui-chat-open');inputRef.current?.focus();}
    else document.body.classList.remove('ui-chat-open');
    return ()=>document.body.classList.remove('ui-chat-open');
  },[open]);
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;},[messages,open]);
  function ask(raw) {
    const text=raw.trim().slice(0,500);if(!text)return;
    const result=/문서|발주|구매/.test(text)
      ? ['문서 검수 화면에서 가상 원문과 추출 품목을 비교할 수 있습니다.','/preview/business/documents','문서 검수 보기']
      : /리포트|저장/.test(text)
      ? ['생성형 리포트의 요청·미리보기·저장 구성을 확인하세요.','/preview/mypage/reports','리포트 보기']
      : /식단|레시피|재료/.test(text)
      ? ['냉장고 재료와 추천 조건을 입력하는 화면을 살펴보세요.','/preview/recipes/recommend','추천 화면 보기']
      : ['식사·영양·체중 기록 화면을 확인할 수 있습니다.','/preview/health','헬스케어 보기'];
    setMessages(old=>[...old,{user:true,text},{user:false,text:result[0],url:result[1],label:result[2]}].slice(-40));
    setInput('');inputRef.current?.focus();
  }
  function keyboard(e) {
    if(e.key==='Escape'){e.preventDefault();close();}
    if(e.key==='Tab'){
      const items=[...dialog.current.querySelectorAll('button,input,a[href]')];
      const first=items[0],last=items[items.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  }
  const topics=location.pathname.includes('/business')
    ? ['문서 검수 화면','발주 관리 화면','리포트 화면']
    : location.pathname.includes('/recipes')
    ? ['추천 식단 화면','냉장고 재료 화면','저장 화면']
    : ['영양 기록 화면','추천 식단 화면','문서 검수 화면'];
  return <>
    <button className="ui-chat-launch" type="button" onClick={show} aria-controls="smartnf-chat" aria-expanded={open}><span aria-hidden="true">✦</span> AI 상담</button>
    {open&&<section className="ui-chat" id="smartnf-chat" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="chat-title" onKeyDown={keyboard}>
      <div className="ui-chat-head"><div><strong id="chat-title">SmartNF AI 상담</strong><small>UI 시연 · 실제 AI 연결 전</small></div><button type="button" onClick={close} aria-label="상담 닫기">×</button></div>
      <div className="ui-chat-messages" ref={log} role="log" aria-live="polite">
        <p className="ui-bubble">어떤 화면을 살펴볼까요? 질문을 선택하거나 입력하세요. 실제 개인정보는 입력하지 마세요.</p>
        {messages.map((m,i)=><p key={i} className={'ui-bubble'+(m.user?' ui-bubble-user':'')}>{!m.user&&'[고정 안내 · AI 연결 전] '}{m.text}{m.url&&<> <a href={m.url}>{m.label}</a></>}</p>)}
      </div>
      <div className="ui-chat-suggestions">{topics.map(t=><button key={t} type="button" onClick={()=>ask(t)}>{t.replace(' 화면','')}</button>)}</div>
      <form className="ui-chat-form" onSubmit={e=>{e.preventDefault();ask(input);}}>
        <label className="sr-only" htmlFor="chat-input">상담 입력 · 시연</label>
        <input id="chat-input" ref={inputRef} value={input} onChange={e=>setInput(e.target.value)} maxLength={500} placeholder="화면에 대해 물어보세요" autoComplete="off" required/>
        <button type="submit" aria-label="질문 보내기">↑</button>
      </form><p className="ui-chat-disclaimer">고정된 안내 응답입니다. 진단·처방·실제 AI 상담을 제공하지 않습니다.</p>
    </section>}
  </>;
}
const root=document.getElementById('smartnf-chat-root');
if(root)createRoot(root).render(<ChatWidget/>);
