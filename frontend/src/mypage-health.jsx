import '../../src/main/resources/static/js/action-confirm.js';
import React,{useEffect,useRef,useState} from 'react';
import {CONDITIONS,copyFields,profileInput,signature,groups,displayValue,fieldLabel,savedTime} from './health-profile-data.mjs';
const api=(p,b)=>window.SmartNFHealthAPI.request(p,b);
const initialMode=()=>location.pathname.endsWith('/history')?'history':location.pathname.endsWith('/consent')?'consent':'latest';
function inputDraft(profile,catalog){
 const fields=profile?.fields||{};
 if(Object.keys(fields).some(key=>!Object.hasOwn(catalog,key)))
  throw Error('현재 양식에서 확인할 수 없는 항목이 이전 저장본에 있습니다. 최신 정보에서 내용을 확인해 주세요.');
 return copyFields(fields);
}

export default function MyHealth({onDirty,onSaved,initialView}){
 const [mode,setMode]=useState(()=>initialView==='edit'?'latest':initialView||initialMode()),[consent,setConsent]=useState(null),[profile,setProfile]=useState(null),[catalog,setCatalog]=useState(null),[rows,setRows]=useState([]),[page,setPage]=useState(0),[historic,setHistoric]=useState(null),[draft,setDraft]=useState(null),[ack,setAck]=useState(false),[agree,setAgree]=useState(false),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false),[status,setStatus]=useState('건강정보를 확인하고 있습니다.');
 const openOnLoad=useRef(initialView==='edit'),editHeading=useRef(null),saveReceipt=useRef(null);
 const [recentlySaved,setRecentlySaved]=useState(false);
 const editing=draft!==null;
 useEffect(()=>{if(editing)editHeading.current?.focus();else if(recentlySaved)saveReceipt.current?.focus();},[editing,recentlySaved]);
 const alive=useRef(true),seq=useRef(0),lock=useRef(false),retry=useRef(null),state=useRef(null);const dirty=draft!==null&&signature(draft)!==signature(profile?.fields||{});state.current={consent,profile,draft,dirty,page,mode};
 useEffect(()=>{onDirty?.(dirty||!!retry.current);return()=>onDirty?.(false);},[dirty,onDirty,busy]);
 function scrub(){setProfile(null);setHistoric(null);setCatalog(null);setRows([]);setDraft(null);setAck(false);retry.current=null;}
 async function load(p=0){if(lock.current)return;window.SmartNFActionConfirm.cancel?.();const ticket=++seq.current;lock.current=true;setBusy(true);setBlocked(false);scrub();setStatus('계정의 최신 건강정보를 확인하고 있습니다…');try{const c=await api('/consent');if(!alive.current||ticket!==seq.current)return;setConsent(c);if(!c.agreed){setStatus('건강정보 저장 안내와 동의를 먼저 확인하세요.');return;}const [latest,defs,list]=await Promise.all([api('/profile'),api('/catalog'),api('/history?page='+p)]);const after=await api('/consent');if(!after.agreed||after.eventId!==c.eventId)throw Error('저장 동의가 바뀌었습니다. 다시 조회하세요.');if(!defs.fields||!Array.isArray(list))throw Error('건강정보 자료 형식을 확인할 수 없습니다.');if(latest.profile)copyFields(latest.profile.fields);if(alive.current&&ticket===seq.current){setProfile(latest.profile);setCatalog(defs.fields);setRows(list);setPage(p);setConsent(after);setStatus(latest.profile?'MyPage에 저장한 최신 건강정보입니다.':'아직 계정에 저장한 건강정보가 없습니다.');
    if(openOnLoad.current){
     openOnLoad.current=false;
     try{setDraft(inputDraft(latest.profile,defs.fields));setStatus('입력을 확인한 뒤 건강정보를 저장하세요.');}
     catch(error){setStatus(error.message);}
    }}}catch(e){if(alive.current&&ticket===seq.current){scrub();setBlocked(true);setStatus(e.message);}}finally{lock.current=false;if(alive.current&&ticket===seq.current)setBusy(false);}}
 async function revalidate(){
  if(lock.current)return;const ticket=seq.current;
  try{const c=await api('/consent');if(!alive.current||ticket!==seq.current||lock.current)return;const old=state.current;
   if(!c.agreed||c.eventId!==old.consent?.eventId){seq.current++;scrub();setConsent(c);setBlocked(true);setStatus('계정·저장 동의가 변경되었습니다. 다시 불러오세요.');return;}
   // An open editor is protected even before its first value changes.
   if(old.draft!==null||retry.current){const latest=await api('/profile');if(!alive.current||ticket!==seq.current||lock.current)return;
    if((latest.profile?.id??null)!==(state.current.profile?.id??null)){setBlocked(true);setStatus('다른 화면에서 건강정보가 변경되었습니다. 입력을 확인하고 최신본을 다시 불러오세요.');}
   }else if(state.current.draft===null&&!retry.current)load(old.page);
  }catch(e){if(alive.current&&ticket===seq.current&&!lock.current){
   if([401,403,409].includes(e.status)){scrub();setBlocked(true);setConsent(null);}
   setStatus(e.message+(state.current?.draft!==null?' 수정 중인 입력은 유지합니다.':''));
  }}
 }

 useEffect(()=>{alive.current=true;load();const leave=e=>{if(state.current?.dirty||retry.current){e.preventDefault();e.returnValue='';}};const hidden=()=>{seq.current++;scrub();};const shown=e=>{if(e.persisted)location.reload();};window.addEventListener('focus',revalidate);window.addEventListener('beforeunload',leave);window.addEventListener('pagehide',hidden);window.addEventListener('pageshow',shown);let channel;if(typeof BroadcastChannel==='function'){channel=new BroadcastChannel('smartnf-health-consent-v1');channel.onmessage=revalidate;}return()=>{alive.current=false;seq.current++;channel?.close();window.removeEventListener('focus',revalidate);window.removeEventListener('beforeunload',leave);window.removeEventListener('pagehide',hidden);window.removeEventListener('pageshow',shown);};},[]);
 function closeEditRoute(){
  openOnLoad.current=false;
  if(location.pathname==='/mypage/health/edit')history.replaceState(null,'','/mypage/health');
 }
 function discard(){
  if((dirty||retry.current)&&!confirm('저장 전 변경을 버리고 최신 건강정보를 다시 불러올까요?'))return;
  retry.current=null;setRecentlySaved(false);closeEditRoute();load(page);
 }
 function switchMode(next){
  if(busy||next===mode)return;
  if((dirty||retry.current)&&!confirm('건강정보 수정을 취소하고 이동할까요?'))return;
  retry.current=null;setDraft(null);setAck(false);setHistoric(null);setRecentlySaved(false);closeEditRoute();setMode(next);
 }
 function edit(){
  if(!catalog||blocked||busy)return;
  try{
   const next=inputDraft(profile,catalog);
   seq.current++;setRecentlySaved(false);setDraft(next);setAck(false);setMode('latest');
   setStatus('입력을 확인한 뒤 건강정보를 저장하세요.');
  }catch(error){setStatus(error.message);}
 }
 function update(k,value){if(retry.current){setStatus('이전 저장 결과를 먼저 확인하거나 같은 내용으로 다시 시도하세요.');return;}setDraft(v=>({...v,[k]:value}));setAck(false);}
 async function save(e){e.preventDefault();if(lock.current||blocked||!draft||!consent?.agreed||!ack)return;const sig=signature(draft);if(retry.current&&retry.current.signature!==sig){setStatus('같은 내용으로 다시 시도하거나 최신 저장본을 확인하세요.');return;}lock.current=true;setBusy(true);setStatus('MyPage에 저장하고 있습니다…');let wrote=false;
 try{const c=await api('/consent');if(!c.agreed||c.eventId!==consent.eventId)throw Object.assign(Error('저장 동의가 변경되었습니다.'),{status:403});if(!retry.current)retry.current={signature:sig,body:{requestId:crypto.randomUUID(),expectedCurrentProfileId:profile?.id??null,consentEventId:consent.eventId,demo:false,confirmedByUser:true,fields:profileInput(draft)}};wrote=true;const result=await api('/profiles',retry.current.body);const after=await api('/consent');if(!after.agreed||after.eventId!==consent.eventId)throw Object.assign(Error('저장 동의가 변경되었습니다.'),{status:403});if(!alive.current)return;retry.current=null;closeEditRoute();setRecentlySaved(true);state.current={...state.current,profile:result,draft:null,dirty:false};setProfile(result);setDraft(null);setAck(false);setHistoric(null);try{sessionStorage.removeItem('smartnf.health-profile.v1');sessionStorage.removeItem('smartnf.food-guide-context.v1');}catch{}onSaved?.(result);window.dispatchEvent(new Event('smartnf-health-account-changed'));window.dispatchEvent(new Event('smartnf:saved'));setStatus('✓ 건강정보 저장 완료');try{const history=await api('/history?page=0');if(alive.current){setRows(history);setPage(0);}}catch{if(alive.current)setStatus('저장은 완료됐습니다. 저장 이력은 다시 불러와 확인하세요.');}
 }catch(e){if(!wrote||e.status&&e.status<500)retry.current=null;if(alive.current){setStatus(e.message+(retry.current?' 저장 결과가 불확실합니다. 같은 요청으로 다시 시도하거나 다시 불러오세요.':''));if([401,403].includes(e.status)){scrub();setBlocked(true);setConsent(null);}else if(e.status===409)setBlocked(true);}}finally{if(wrote)window.dispatchEvent(new Event('smartnf-health-account-changed'));lock.current=false;if(alive.current)setBusy(false);}}
 async function viewHistory(id){if(lock.current)return;lock.current=true;setBusy(true);const ticket=++seq.current;setHistoric(null);try{const c=await api('/consent');if(!c.agreed||c.eventId!==consent.eventId)throw Error('저장 동의가 변경되었습니다.');const value=await api('/profiles/'+id),after=await api('/consent');if(!after.agreed||after.eventId!==c.eventId)throw Error('저장 동의가 변경되었습니다.');if(alive.current&&ticket===seq.current){copyFields(value.fields);setHistoric(value);setStatus('선택한 과거 저장본입니다. 최신 정보와 구분해 조회합니다.');}}catch(e){if(alive.current&&ticket===seq.current){scrub();setBlocked(true);setStatus(e.message);}}finally{lock.current=false;if(alive.current)setBusy(false);}}
 async function decision(withdraw=false){if(lock.current||!consent||!withdraw&&!agree)return;if(withdraw&&!await window.SmartNFActionConfirm('건강정보 저장 동의를 철회하면 건강정보·관리항목·일일 기록·식사 기록 전체가 삭제됩니다. 복원할 수 없습니다. 계속할까요?'))return;lock.current=true;setBusy(true);try{const result=await api('/consent',{documentVersion:consent.version,decision:withdraw?'WITHDRAWN':'AGREED',expectedEventId:consent.eventId});if(withdraw)window.SmartNFHealthAPI.clear();state.current={...state.current,consent:result,profile:null,draft:null,dirty:false};if(!alive.current)return;scrub();setConsent(result);setAgree(false);if(withdraw){window.SmartNFHealthAPI.clear();onSaved?.(null);}window.dispatchEvent(new Event('smartnf-health-account-changed'));lock.current=false;await load(0);if(alive.current)setStatus(withdraw?'건강정보 저장 동의를 철회하고 해당 건강기록을 삭제했습니다. 회원 계정과 별도 선택 식품·장보기·외식 계획은 유지됩니다.':'저장 동의를 확인했습니다. 건강정보를 입력할 수 있습니다.');}catch(e){if(alive.current){scrub();setBlocked(true);setStatus(e.message);}}finally{window.SmartNFHealthAPI.broadcast();window.dispatchEvent(new Event('smartnf-health-account-changed'));lock.current=false;if(alive.current)setBusy(false);}}
 function summary(value){return <section className="nr-card mh-snapshot"><h3>{mode==='history'?'과거 저장본':'최신 건강정보'}</h3><p>입력해 저장한 항목만 표시합니다. 비어 있는 항목을 정상으로 판정하지 않습니다.</p><p className="mh-saved-at">마지막 저장: {savedTime(value.savedAt)} · 저장본 #{value.id}</p>{groups(catalog,value.fields).map(group=><section className="mh-group" key={group.title}><h4>{group.title}</h4><dl>{group.rows.map(([k,f])=><React.Fragment key={k}><dt>{fieldLabel(k,f)}</dt><dd>{displayValue(value.fields[k],k)}</dd></React.Fragment>)}</dl></section>)}{Object.keys(value.fields).filter(k=>!catalog?.[k]).map(k=><p key={k}>{k}: {displayValue(value.fields[k],k)}</p>)}{mode==='history'&&<p>조회용 과거 기록입니다. 현재 저장본으로 자동 적용하지 않습니다.</p>}</section>;}
 function control(k,f){const values=draft[k]||[],value=values[0]||'';if(k==='conditions'||k==='goal')return <fieldset className="mh-conditions"><legend>{k==='conditions'?'진단받은 질환':'관리 목표'} (복수 선택)</legend><div className="mh-condition-options">{(k==='conditions'?CONDITIONS:f.options||[]).map(name=><label key={name}><input type="checkbox" checked={values.includes(name)} onChange={e=>update(k,e.target.checked?[...values,name]:values.filter(v=>v!==name))}/><span>{k==='goal'&&name==='체중 관리'?'다이어트':name}</span></label>)}</div></fieldset>;const attrs={id:'mh-'+k,name:k,value,onChange:e=>update(k,[e.target.value])};return <label className="mh-field" key={k} htmlFor={attrs.id}>{fieldLabel(k,f)}{f.kind==='select'?<select {...attrs}><option value="">미입력</option>{(f.options||[]).filter(v=>v!=='').map(v=><option value={v} key={v}>{v}</option>)}</select>:f.kind==='textarea'?<textarea {...attrs} maxLength={2000} rows={3}/>:<input {...attrs} type={f.kind==='number'?'number':['date','month'].includes(f.kind)?f.kind:'text'} min={f.kind==='number'?f.min:undefined} max={f.kind==='number'?f.max:undefined} step={f.kind==='number'?10**(-f.scale):undefined} maxLength={k==='labSource'?120:2000}/>}</label>;}
 return <div className="my-health"><p>건강정보를 입력·수정하고 저장 이력과 동의를 관리하세요.</p><div className="mh-tabs" role="group" aria-label="나의 건강정보 보기">{[['latest','최신 건강정보'],['history','저장 이력'],['consent','저장 동의·삭제 관리']].map(([k,t])=><button type="button" key={k} disabled={busy} aria-pressed={mode===k} onClick={()=>switchMode(k)}>{t}</button>)}<button type="button" disabled={busy} onClick={discard}>다시 불러오기</button></div><p ref={saveReceipt} tabIndex={recentlySaved?-1:undefined} className={recentlySaved?'mh-save-result':undefined} role="status" aria-live="polite">{status}</p>
 {consent&&!consent.agreed&&<section className="nr-card"><h3>건강정보 저장 동의</h3><p>저장한 건강정보를 조회·수정하려면 별도의 건강정보 저장 동의가 필요합니다.</p><a href="/mypage/consent/document" target="_blank" rel="noopener">저장 안내 전체 보기</a><label className="mh-ack"><input type="checkbox" disabled={busy} checked={agree} onChange={e=>setAgree(e.target.checked)}/><span>안내를 확인하고 건강정보 저장에 동의합니다.</span></label><button disabled={busy||!agree} onClick={()=>decision()}>동의하고 건강정보 열기</button></section>}
 {consent?.agreed&&catalog&&(!blocked||draft!==null)&&<>{mode==='latest'&&<>{!draft&&(profile?<>
   <div className="mh-actions">
    {recentlySaved?<a className="nr-primary mh-action" href="/mypage/health/manage">건강관리 보기</a>:null}
    <button type="button" className={recentlySaved?'mh-action':'nr-primary mh-action'} onClick={edit} disabled={busy}>건강정보 수정</button>
    {!recentlySaved&&<a className="mh-action" href="/mypage/health/manage">건강관리 보기</a>}
   </div>
   {summary(profile)}
  </>:<section className="nr-card"><h3>저장된 건강정보가 없습니다</h3><p>알고 있는 건강 수치와 생활습관부터 입력할 수 있습니다.</p><button type="button" className="nr-primary" disabled={busy} onClick={edit}>건강정보 입력하기</button></section>)}{draft&&<form className="mh-edit" onSubmit={save}><fieldset disabled={busy||blocked||!!retry.current}><legend>나의 건강정보 입력·수정</legend><h3 ref={editHeading} tabIndex={-1} className="mh-edit-title">{profile?'건강정보 수정':'건강정보 입력'}</h3><p>모르는 항목은 비워두세요. 입력 내용으로 진단이나 치료 목표를 자동 확정하지 않습니다. 알레르기는 이 저장 범위에 포함되지 않습니다.</p>{groups(catalog,draft,true).map(group=><section className="mh-group" key={group.title}><h3>{group.title}</h3><div className="mh-fields">{group.rows.map(([k,f])=><React.Fragment key={k}>{control(k,f)}</React.Fragment>)}</div></section>)}</fieldset><div className="mh-save-controls">
   <label className="mh-ack"><input type="checkbox" disabled={busy} checked={ack} onChange={e=>setAck(e.target.checked)}/><span>입력 내용을 확인했으며 나의 계정에 저장합니다.</span></label>
   <div className="mh-actions">
    <button type="submit" className="nr-primary" disabled={busy||blocked||!ack||!dirty&&!retry.current}>{busy?'저장 중…':retry.current?'같은 내용 저장 다시 시도':'건강정보 저장'}</button>
    <button type="button" disabled={busy} onClick={discard}>취소하고 최신 정보 보기</button>
   </div>
  </div></form>}</>}
 {mode==='history'&&<><section className="nr-card"><h3>날짜별 건강정보 저장 이력</h3><p>입력한 건강정보의 저장 이력입니다. 하루 대표 측정·식사 기록과는 별도입니다.</p>{!rows.length?<p>저장 이력이 없습니다.</p>:<ul className="mh-history">{rows.map(row=><li key={row.id}><button type="button" disabled={busy} onClick={()=>viewHistory(row.id)}>{savedTime(row.savedAt)} · 저장본 #{row.id}</button></li>)}</ul>}<div className="mh-tabs"><button disabled={busy||page===0} onClick={()=>load(page-1)}>이전 이력</button><span>{page+1} 페이지</span><button disabled={busy||rows.length<20} onClick={()=>load(page+1)}>다음 이력</button></div></section>{historic&&summary(historic)}</>}
 {mode==='consent'&&<section className="nr-card"><h3>건강정보 저장 동의·삭제 관리</h3><p>현재 건강정보 저장에 동의한 상태입니다. 일반적인 정보 수정은 최신 건강정보에서 진행하세요.</p><a href="/mypage/consent/document" target="_blank" rel="noopener">저장 안내·삭제 범위 전체 확인</a><details className="mh-danger"><summary>동의 철회와 건강기록 전체 삭제</summary><p>건강정보·질환/측정/관리항목·일일 기록·식사 기록이 모두 삭제되며 재동의해도 복원되지 않습니다. 회원 계정·동의 이력 및 별도 선택 식품·장보기·외식 계획은 유지됩니다.</p><button type="button" disabled={busy} onClick={()=>decision(true)}>저장 동의 철회·해당 건강기록 전체 삭제</button></details></section>}</>}
 </div>;
}
