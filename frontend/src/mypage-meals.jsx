import '../../src/main/resources/static/js/action-confirm.js';
import IngredientSelector from './ingredient-selector.jsx';
import React,{useState,useEffect,useRef} from 'react';
import MealCalendar from './meal-calendar.jsx';
import {iso,koreaToday,moveMonth} from './meal-calendar-data.mjs';
import IngredientReferences from './ingredient-references.jsx';
import {MEALS} from './mypage-review-data.mjs';
const api=(p,b)=>window.SmartNFHealthAPI.request(p,b);
const empty=(meal='breakfast')=>({meal,name:'',time:'',note:'',ingredientIds:[],ingredientsConfirmed:false});
const canonical=i=>({meal:i.meal,name:i.name,time:i.time||'',note:i.note||'',ingredientIds:[...(i.ingredientIds||i.ingredients?.filter(r=>r.kind==='CONFIRMED').map(r=>r.foodId)||[])].sort(),ingredientsConfirmed:!!i.ingredientsConfirmed});
export default function MealRecords({initialDate,onDateChange,onDirty}){
 const [date,setDate]=useState(initialDate),[pick,setPick]=useState(initialDate),[day,setDay]=useState(null),[consent,setConsent]=useState(null),[form,setForm]=useState(empty),[baseline,setBaseline]=useState(''),[editorOpen,setEditorOpen]=useState(false),[editing,setEditing]=useState(null),[editorMeal,setEditorMeal]=useState('breakfast'),[reference,setReference]=useState(null),[message,setMessage]=useState('계정·저장 동의를 확인합니다.'),[busy,setBusy]=useState(true),[conflict,setConflict]=useState(false),[month,setMonth]=useState(initialDate.slice(0,7)),[rows,setRows]=useState([]),[loadedMonth,setLoadedMonth]=useState(null),[calendarMessage,setCalendarMessage]=useState('달력 기록 조회 대기'),[reload,setReload]=useState(0);
 const lock=useRef(false),alive=useRef(true),active=useRef(null),retry=useRef(null),editorRef=useRef(null),nameRef=useRef(null);active.current=consent;const today=koreaToday();
 const dirty=editorOpen&&JSON.stringify(canonical(form))!==baseline;
 useEffect(()=>{onDirty?.(dirty);return()=>onDirty?.(false);},[dirty,onDirty]);
 useEffect(()=>{const leave=e=>{if(dirty){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',leave);return()=>window.removeEventListener('beforeunload',leave);},[dirty]);
 useEffect(()=>{if(editorOpen){editorRef.current?.scrollIntoView({block:'start'});nameRef.current?.focus({preventScroll:true});}},[editorOpen,editing,editorMeal]);
 function closeEditor(){setEditorOpen(false);setEditing(null);setForm(empty());setBaseline('');}
 function clear(){setConsent(null);setDay(null);setRows([]);setLoadedMonth(null);closeEditor();setReference(null);retry.current=null;}
 async function load(d){
  if(lock.current)return;window.SmartNFActionConfirm.cancel?.();lock.current=true;setBusy(true);
  try{
   const c=await api('/consent');if(!c.agreed){clear();setMessage('식사 기록이 포함된 저장 안내에 동의해 주세요.');return;}
   const saved=await api('/meals/day?date='+d),latest=await api('/consent');
   if(!latest.agreed||latest.eventId!==c.eventId)throw Error('동의 상태가 변경되었습니다.');
   if(!alive.current)return;setConsent(c);setDay(saved);setDate(d);setPick(d);onDateChange?.(d);closeEditor();setReference(null);setConflict(false);retry.current=null;setMessage(saved.items.length?'저장된 식사를 불러왔습니다.':'이 날짜에는 저장된 식사가 없습니다. 음식 추가로 기록해 보세요.');setReload(v=>v+1);
  }catch(e){if(alive.current){clear();setMessage(e.message);}}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 useEffect(()=>{alive.current=true;load(initialDate);const focus=async()=>{
  if(lock.current||!active.current)return;
  try{const c=await api('/consent');if(!c.agreed||c.eventId!==active.current?.eventId){clear();setMessage('저장 동의가 변경되었습니다. 안내 확인 후 다시 불러와 주세요.');}}
  catch(e){clear();setMessage(e.message);}
 };window.addEventListener('focus',focus);return()=>{alive.current=false;window.removeEventListener('focus',focus);};},[]);
 useEffect(()=>{
  if(!consent?.agreed)return;let cancelled=false;setLoadedMonth(null);setRows([]);setCalendarMessage('달력 기록을 불러오는 중입니다.');
  const endMonth=moveMonth(month,1)+'-01',last=new Date(Date.parse(endMonth+'T00:00:00Z')-86400000).toISOString().slice(0,10),to=last>today?today:last;
  (async()=>{try{const days=await api('/meals?from='+month+'-01&to='+to),latest=await api('/consent');if(cancelled||!alive.current)return;if(!latest.agreed||latest.eventId!==consent.eventId){clear();setMessage('동의가 변경되어 기록을 숨겼습니다.');return;}setRows(days.flatMap(d=>d.items.map(i=>({...i,date:d.date}))));setLoadedMonth(month);setCalendarMessage('');}catch(e){if(cancelled||!alive.current)return;setRows([]);setLoadedMonth(null);setCalendarMessage('달력 조회 실패: '+e.message);if([401,403,409].includes(e.status))clear();}})();return()=>{cancelled=true;};
 },[month,consent?.eventId,reload]);
 const leave=()=>!dirty||confirm('저장하지 않은 음식 입력을 버릴까요?');
 function selectDate(d){if(busy)return;if(d===date){setPick(d);return;}if(!iso(d)||d<'1900-01-01'||d>today){setMessage('조회 날짜를 확인하세요.');return;}if(leave())load(d);}
 function openEditor(index=null,meal='breakfast'){
  if(busy||conflict||!day||!leave())return;
  const value=index===null?empty(meal):canonical(day.items[index]);setEditing(index);setEditorMeal(value.meal);setForm(value);setBaseline(JSON.stringify(canonical(value)));setEditorOpen(true);setReference(null);setMessage(index===null?'새 음식을 입력하고 식사 저장을 눌러 주세요.':'저장된 음식의 수정 화면입니다. 변경 후 수정 저장을 눌러 주세요.');
 }
 async function write(items,operation){
  if(lock.current||!day||!consent||conflict)return false;
  const remove=items.length===0;
  if(!remove&&day.items.some(i=>i.legacy)&&!await window.SmartNFActionConfirm('이 날짜의 이전 형식 참고 식품·과거 무게는 다시 저장할 때 정리됩니다. 확인한 재료를 선택했는지 확인하고 저장할까요?'))return false;
  lock.current=true;setBusy(true);const body={date,expectedRevision:day.revision,consentEventId:consent.eventId,...(remove?{}:{items:items.map(canonical)})},key=JSON.stringify({remove,...body});
  try{
   if(!retry.current||retry.current.key!==key){if(!crypto.randomUUID)throw Error('localhost 또는 HTTPS의 최신 브라우저에서 요청 ID를 생성할 수 있어야 합니다.');retry.current={key,id:crypto.randomUUID()};}
   const saved=await api('/meals'+(remove?'/delete':''),{...body,requestId:retry.current.id}),latest=await api('/consent');
   if(!latest.agreed||latest.eventId!==consent.eventId){clear();setMessage('동의가 변경되어 기록을 숨겼습니다.');return false;}
   if(!alive.current)return false;setDay(saved);closeEditor();setReference(null);retry.current=null;setReload(v=>v+1);setMessage(operation==='delete'?'선택한 식사를 삭제했습니다.':'식사 기록을 계정에 저장했습니다.');return true;
  }catch(e){setMessage(e.message);if([401,403].includes(e.status))clear();else if(e.status===409){setConflict(true);setMessage('기록 또는 동의가 변경되었습니다. 입력을 확인한 뒤 다시 불러와 주세요.');try{const c=await api('/consent');if(!c.agreed||c.eventId!==consent.eventId)clear();}catch{clear();}}return false;}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 function save(e){e.preventDefault();if(!form.name.trim()||(form.ingredientIds.length&&!form.ingredientsConfirmed)||(editing===null&&day.items.length>=50)){setMessage('음식명을 입력하고 선택한 재료 확인란을 체크해 주세요. 날짜당 최대 50개입니다.');return;}
  const item=canonical({...form,name:form.name.trim()});const items=editing===null?[...day.items,item]:day.items.map((i,n)=>n===editing?item:i);write(items,'save');
 }
 async function remove(index){if(busy||conflict)return;if(!await window.SmartNFActionConfirm((dirty?'저장하지 않은 입력을 버리고, ':'')+'「'+day.items[index].name+'」 식사 기록을 삭제할까요? 복원할 수 없습니다.'))return;write(day.items.filter((_,n)=>n!==index),'delete');}
 const editorPanel=editorOpen&&<section className="nr-card meal-editor" ref={editorRef} aria-label={editing===null?'음식 추가 화면':'음식 수정 화면'}><h3>{date} · {MEALS[editorMeal]} · {editing===null?'음식 추가':'음식 수정'}</h3>{dirty&&<p className="meal-unsaved" role="status">저장하지 않은 변경사항이 있습니다.</p>}<fieldset disabled={busy||conflict}><form onSubmit={save}><label>음식명<input ref={nameRef} maxLength={120} required value={form.name} onChange={e=>setForm(v=>({...v,name:e.target.value}))} placeholder="예: 점심에 먹은 비빔밥"/></label><label>끼니<select aria-label="끼니" value={form.meal} onChange={e=>setForm(v=>({...v,meal:e.target.value}))}>{Object.entries(MEALS).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label><label>시간 (선택)<input type="time" value={form.time} onChange={e=>setForm(v=>({...v,time:e.target.value}))}/></label><label>메모 (선택)<textarea maxLength={500} value={form.note} onChange={e=>setForm(v=>({...v,note:e.target.value}))}/></label>
 <fieldset><legend>관련 재료·식품 선택 (선택)</legend><IngredientSelector foodName={form.name} ids={form.ingredientIds} onChange={ids=>setForm(v=>({...v,ingredientIds:ids,ingredientsConfirmed:false}))}/>{form.ingredientIds.length>0&&<label className="ingredient-confirm"><input type="checkbox" checked={form.ingredientsConfirmed} onChange={e=>setForm(v=>({...v,ingredientsConfirmed:e.target.checked}))}/>선택한 자료가 기록한 재료·식품에 해당함을 확인했습니다. 전체 재료를 확인했다는 뜻은 아닙니다.</label>}</fieldset>
 <div className="meal-actions"><button className="nr-primary" type="submit" disabled={!dirty}>{editing===null?'식사 저장':'수정 저장'}</button><button type="button" onClick={()=>{if(leave()){closeEditor();setMessage('저장된 식사를 확인하세요.');}}}>취소</button></div></form></fieldset><p className="nr-muted">음식명만 저장할 수 있습니다. 재료·식품 성분은 원자료에 표시된 기준량의 참고 자료이며 섭취량·합계를 계산하지 않습니다.</p></section>;
 return <><p role="status" aria-live="polite">{busy?'처리 중입니다.':message}</p>
 {!consent?.agreed?<p><a href="/mypage/consent">식사 기록·재료 연결을 포함한 저장 안내·동의 확인</a> <button type="button" disabled={busy} onClick={()=>load(date)}>다시 불러오기</button></p>:<>
 <div className="meal-query"><label>조회 날짜<input type="date" min="1900-01-01" max={today} disabled={busy} value={pick} onChange={e=>setPick(e.target.value)}/></label><button className="meal-query-submit" type="button" disabled={busy} onClick={()=>selectDate(pick)}>조회</button></div>
 <div className="mc-layout"><MealCalendar selected={date} onSelect={selectDate} rows={rows} today={today} onMonthChange={setMonth} available={loadedMonth===month} availableMonth={loadedMonth} unavailableText={calendarMessage||'달력 조회 상태 확인 필요'} /><div className="mc-details">

 <section className="nr-card meal-saved-list"><div className="nr-card-head"><h3>{date} {day?.items.length?'저장된 식사':'식사 기록'}</h3><button type="button" disabled={busy||conflict} onClick={()=>openEditor()}>음식 추가</button></div>
 {!day?.items.length&&<p>저장된 식사가 없습니다. 음식 추가로 기록해 보세요.</p>}
 {Object.entries(MEALS).map(([meal,title])=><section key={meal} className="meal-saved-group" data-meal-group={meal}><div className="nr-card-head"><h4>{title}</h4><button type="button" disabled={busy||conflict} onClick={()=>openEditor(null,meal)}>{title} 추가</button></div>{editorOpen&&editing===null&&editorMeal===meal&&editorPanel}{!day?.items.some(i=>i.meal===meal)?<p className="nr-muted">미기록 · 식사하지 않았다는 뜻은 아닙니다.</p>:<ul className="meal-saved-items">{day.items.map((item,n)=>item.meal===meal&&<li key={n}><strong>{item.time?item.time+' · ':''}{item.name}</strong>{item.note&&<p>{item.note}</p>}<div className="meal-actions"><button type="button" disabled={busy} aria-expanded={reference===n} aria-controls={'meal-reference-'+n} onClick={()=>setReference(v=>v===n?null:n)}>재료 성분 보기</button><button type="button" disabled={busy||conflict} onClick={()=>openEditor(n)}>수정</button><button type="button" disabled={busy||conflict} onClick={()=>remove(n)}>삭제</button></div>{editorOpen&&editing===n&&editorPanel}{reference===n&&<div id={'meal-reference-'+n}><IngredientReferences items={[item]}/></div>}</li>)}</ul>}</section>)}
 </section></div></div></>}
 </>;
}
