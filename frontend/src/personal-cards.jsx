import React,{useEffect,useRef,useState} from 'react';

const TITLES={care:'나의 관리항목',profile:'건강정보 요약',bp:'혈압 기록',weight:'체중·목표',history:'저장 이력',privacy:'내 정보 보호',plans:'장보기·외식 계획'};
const ACTIONS={salt:'짜게 먹는 습관 줄이기',balanced:'균형 잡힌 식사',movement:'걷기 등 신체활동',weightcare:'적정 체중 관리',alcohol:'음주 줄이기·피하기',smoking:'금연',regular:'규칙적인 식사',sugar:'단 음료·첨가당 줄이기',fat:'포화지방 줄이고 지방 종류 살펴보기',late:'야식·늦은 과식 줄이기'};
const SCOPES={bmi:'BMI·체중',bp:'혈압',glucose:'혈당',lipid:'혈중 지질',habits:'식습관',activity:'활동·개인 조건'};
const DEFAULT=['care','profile','history','privacy'];
const api=(path,body)=>window.SmartNFHealthAPI.request(path,body);
const time=v=>new Date(v).toLocaleString('ko-KR');
export default function PersonalCards({embedded=false,onSnapshot}){
 const [layout,setLayout]=useState(null),[draft,setDraft]=useState([]),[data,setData]=useState(null),[text,setText]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[editor,setEditor]=useState(false),[loading,setLoading]=useState(true);
 const queued=useRef(false),running=useRef(false),alive=useRef(true),preserveDraft=useRef(false);
 preserveDraft.current=editor&&layout&&JSON.stringify(draft)!==JSON.stringify(layout.widgets);
 async function refresh(keepDraft=false){
  if(running.current){queued.current=true;return;}running.current=true;setData(null);onSnapshot?.(null);setLoading(true);
  try{
   const config=await api('/layout');const consent=await api('/consent');let snapshot={consent,profile:null,care:null,history:[]};
   if(consent.agreed){
    const profile=await api('/profile'),care=await api('/care'),history=await api('/history?page=0');
    // Do not show a mixed snapshot if consent changed while requests were in flight.
    const latest=await api('/consent');if(!latest.agreed||latest.eventId!==consent.eventId)throw Error('동의 상태가 변경되었습니다. 다시 불러와 주세요.');
    snapshot={consent,profile:profile.profile,care:care.care,history};
   }
   if(alive.current){
    const preserve=keepDraft&&preserveDraft.current;
    if(!preserve){setLayout(config);setDraft(config.widgets);}
    setData(snapshot);onSnapshot?.(snapshot);setMessage(preserve?'계정·동의 상태를 다시 확인했습니다. 저장 전 구성은 유지됩니다. 다른 탭의 구성 변경은 저장 시 검사합니다.':'본인 계정의 화면 구성을 불러왔습니다.');
   }
  }catch(e){if(alive.current){setData(null);onSnapshot?.(null);setMessage(e.message);}}
  finally{running.current=false;if(alive.current){setLoading(false);if(queued.current){queued.current=false;refresh(true);}}}
 }
 useEffect(()=>{alive.current=true;refresh();const focus=()=>{if(!running.current)refresh(true);};window.addEventListener('focus',focus);window.addEventListener('smartnf-health-account-changed',focus);return()=>{alive.current=false;window.removeEventListener('focus',focus);window.removeEventListener('smartnf-health-account-changed',focus);};},[]);
 async function save(){
  if(!layout||busy||loading)return;setBusy(true);
  try{const result=await api('/layout',{expectedRevision:layout.revision,widgets:draft});setLayout(result);setDraft(result.widgets);setEditor(false);setText('');setMessage('이 계정의 MyPage 구성을 저장했습니다.');}
  catch(e){setMessage(e.message+(e.status===409?' 다시 불러온 뒤 구성을 확인해 주세요.':''));if([401,403,409].includes(e.status)){setData(null);onSnapshot?.(null);}}
  finally{setBusy(false);}
 }
 async function suggest(){
  if(busy||loading)return;setBusy(true);
  try{const result=await api('/layout/suggest',{text});if(result.widgets.length)setDraft(result.widgets);setMessage(result.explanation);}
  catch(e){setMessage(e.message);if([401,403,409].includes(e.status)){setData(null);onSnapshot?.(null);}}finally{setBusy(false);}
 }
 function move(index,offset){setDraft(ids=>{const out=[...ids];[out[index],out[index+offset]]=[out[index+offset],out[index]];return out;});}
 function content(id){
  if(id==='plans')return <><p>계정에 저장한 음식·식재료·참고 재료를 날짜별 장보기/외식 계획으로 관리합니다.</p><a href="/mypage/plans">장보기·외식 계획 달력</a></>;
  if(id==='privacy')return <><p>{data.consent.agreed?'건강정보 저장에 동의한 상태입니다.':'건강정보 저장에 동의하지 않은 상태입니다.'}</p><p>화면 구성에는 카드 종류·순서만 저장합니다. 요청 문장은 저장하지 않으며 외부 AI로 전송하지 않습니다.</p><a href="/mypage/consent">저장 동의·철회 관리</a><p className="pm-muted">정보 이용 감사 내역과 외부 AI 목적별 동의는 아직 연결되지 않았습니다.</p></>;
  if(!data.consent.agreed)return <><p>저장된 건강정보를 보려면 별도의 저장 동의가 필요합니다.</p><a href="/mypage/consent">동의 안내 확인</a></>;
  const p=data.profile,f=p?.fields||{},v=key=>f[key]?.[0]??null;
  if(id==='care')return <><p>{data.care?.needsReview?'건강정보 변경으로 관리항목 재확인이 필요합니다.':data.care?'계정에 확정한 실천 행동입니다.':'계정에 확정한 관리항목이 없습니다.'}</p><ul>{(data.care?.items||[]).map(item=><li key={item.id}>{ACTIONS[item.id]||item.id}<br/><span className="pm-badge">{item.scopes.map(s=>SCOPES[s]||s).join(' · ')}</span></li>)}</ul>{data.care&&!data.care.items.length&&<p>전체 해제한 상태입니다.</p>}<a href="/mypage/health/manage#guide">관리항목 확인·변경</a><p className="pm-muted">실천 기록은 오늘 기록하기에서 입력·조회할 수 있습니다. 관리항목 중단·정렬·기간 피드백은 후속 개발 항목입니다. 카드 숨기기는 관리항목 중단이나 기록 삭제가 아닙니다.</p></>;
  if(id==='history')return <>{data.history.length?<ul className="pm-history">{data.history.slice(0,5).map(row=><li key={row.id}>저장본 #{row.id} · {time(row.savedAt)}</li>)}</ul>:<p>저장 이력이 없습니다.</p>}<a href="/mypage/health/history">저장 이력 전체 확인</a><p className="pm-muted">입력 저장 이력이며, 기간별 건강 변화 분석은 아닙니다.</p></>;
  if(!p)return <><p>저장된 건강정보가 없습니다.</p><a href="/mypage/health/edit">건강정보 입력·저장</a></>;
  if(id==='bp')return <><p className="pm-metric">{v('sys')??'미입력'} / {v('dia')??'미입력'} <small>mmHg</small></p><p>측정일: {v('measured')||'미입력'} · 환경: {v('bpContext')||'미확인'}</p><p className="pm-muted">건강정보 화면의 저장본 기준입니다. 일일 기록은 별도로 조회하며 진단·추세 평가를 생성하지 않습니다.</p><a href="/mypage/health/edit">건강정보 측정값 확인·수정</a> · <a href="/mypage/daily">일일 기록 입력·조회</a></>;
  if(id==='weight')return <><p className="pm-metric">{v('weight')??'미입력'} {v('weight')!==null?'kg':''}</p><p>목표 체중: {v('targetWeight')!==null?v('targetWeight')+' kg':'미설정'}</p><p>관리 방향: {v('weightGoal')||'미설정'}</p><p className="pm-muted">측정일: {v('measured')||'미입력'}. 목표 달성률·변화 그래프는 아직 계산하지 않습니다.</p><a href="/mypage/health/edit">건강정보 체중·목표 확인·수정</a> · <a href="/mypage/daily">일일 체중 기록</a></>;
  return <><p>최근 저장: {time(p.savedAt)}</p><dl>{[['키','height','cm'],['체중','weight','kg'],['측정일','measured','']].map(([label,key,unit])=><React.Fragment key={key}><dt>{label}</dt><dd>{v(key)!==null?`${v(key)} ${unit}`:'미입력'}</dd></React.Fragment>)}</dl><a href="/mypage/health">건강정보 저장본 확인</a> · <a href="/mypage/health/edit">입력·수정</a></>;
 }
 const changed=layout&&JSON.stringify(draft)!==JSON.stringify(layout.widgets);
 return <>{!embedded&&<><p className="pm-eyebrow">MY SMARTNF · PERSONAL SPACE</p><h1>나에게 맞춘 MyPage</h1><p>필요한 카드를 고르고 순서를 바꾸세요. 확인한 구성은 내 계정에 저장됩니다.</p>
 <nav className="pm-nav" aria-label="개인 기록 메뉴"><a href="/preview/mypage/review">새 MyPage 구성 미리보기</a><a href="/mypage/daily">오늘 기록하기·기간별 조회</a><a href="/mypage/account">회원정보·계정 설정</a><a href="/mypage/examples">일자별 관리 예시</a><a href="/mypage/health/edit">건강정보 입력·수정</a><a href="/mypage/health/history">저장 이력</a><a href="/mypage/consent">내 정보 보호</a></nav></>}
 <div className="pm-actions"><button type="button" disabled={loading||busy||!data} onClick={()=>setEditor(!editor)}>{editor?'구성 편집 닫기':'내 화면 구성하기'}</button><button type="button" disabled={busy||loading} onClick={()=>refresh(false)}>다시 불러오기</button></div>
 <p className="pm-status" role="status" aria-live="polite">{loading?'본인 계정과 동의 상태를 확인하고 있습니다.':message}</p>
 {editor&&data&&<section className="pm-editor" aria-label="개인 화면 구성 편집"><h2>어떤 화면이 필요한가요?</h2><label htmlFor="mypage-request">구성 요청 · 최대 300자</label><textarea id="mypage-request" maxLength={300} value={text} disabled={busy||loading} onChange={e=>setText(e.target.value)} placeholder="예: 혈압과 관리항목만 간단히 보여줘"/><p className="pm-muted">로컬 키워드 규칙으로 구성만 제안합니다. 건강 수치·이름 등 개인정보는 입력하지 마세요. 외부 LLM은 아직 연결되지 않았습니다.</p><button type="button" disabled={busy||loading||!text.trim()} onClick={suggest}>로컬 구성 제안받기</button>
 <fieldset disabled={busy||loading}><legend>표시할 카드</legend><div className="pm-options">{Object.entries(TITLES).map(([id,title])=><label key={id}><input type="checkbox" checked={draft.includes(id)} onChange={()=>setDraft(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id])}/>{title}</label>)}</div></fieldset>
 <div className="pm-actions"><button className="pm-primary" type="button" disabled={busy||loading||!draft.length||!changed} onClick={save}>확인한 구성 저장</button><button type="button" disabled={busy||loading} onClick={()=>{setDraft(layout.widgets);setMessage('저장된 구성으로 되돌렸습니다.');}}>편집 취소</button><button type="button" disabled={busy||loading} onClick={()=>setDraft(DEFAULT)}>기본 구성 미리보기</button></div><p className="pm-muted">{changed?'저장 전 미리보기입니다.':'현재 계정에 적용된 구성입니다.'} 최소 한 개의 카드를 선택하세요. 위젯 순서는 아래 카드의 위·아래 버튼으로 조정합니다.</p></section>}
 {data&&!loading&&<div className="pm-grid">{(editor?draft:layout.widgets).map((id,index)=><section key={id} className="pm-card" aria-label={TITLES[id]}>{editor&&<div className="pm-order"><button type="button" disabled={busy||index===0} aria-label={TITLES[id]+' 위로 이동'} onClick={()=>move(index,-1)}>위로</button><button type="button" disabled={busy||index===draft.length-1} aria-label={TITLES[id]+' 아래로 이동'} onClick={()=>move(index,1)}>아래로</button></div>}<h2>{TITLES[id]}</h2>{content(id)}</section>)}</div>}
 {!embedded&&<p className="pm-muted">식사·활동 기록, 변화 분석, 생성형 리포트는 후속 개발입니다. 현재는 개발용 가상 입력으로 확인하세요.</p>}</>;
}
