import '../../src/main/resources/static/js/action-confirm.js';
import React,{useEffect,useRef,useState} from 'react';
import {LineChart} from './mypage-examples.jsx';
import {shift,validDate} from './example-history.mjs';
import {monthDays,moveMonth} from './meal-calendar-data.mjs';
import {METRICS,LIPIDS,clinicalValues,calculateBmi,extraValues,activityStatus,ACTIVITY} from './health-tracking-data.mjs';
const ACTIONS={salt:'짜게 먹는 습관 줄이기',balanced:'균형 잡힌 식사',movement:'걷기 등 신체활동',weightcare:'적정 체중 관리',alcohol:'음주 줄이기·피하기',smoking:'금연',regular:'규칙적인 식사',sugar:'단 음료·첨가당 줄이기',fat:'포화지방 줄이고 지방 종류 살펴보기',late:'야식·늦은 과식 줄이기'};
const STATUS={UNRECORDED:'미기록',DONE:'실천함',PARTIAL:'일부 실천',NOT_DONE:'실천하지 않음'};
const CTX={UNKNOWN:'미확인',HOME:'가정',CLINIC:'진료실'},TIME={UNKNOWN:'미확인',AM:'오전',PM:'오후'};
const GROUPS=[
 ['신체·활동',['weight','bmi','waist','steps','walkingMinutes','sleepHours']],
 ['혈압·혈당',['bp','fastingGlucose']],
 ['혈중 지질',Object.keys(LIPIDS)],
];
const TITLES={weight:'체중',bp:'혈압',bmi:'BMI',...Object.fromEntries(Object.entries({...METRICS,...LIPIDS}).map(([key,[label]])=>[key,label]))};
const blank=()=>({metrics:{...extraValues(),clinical:clinicalValues()},weight:'',sys:'',dia:'',bpContext:'UNKNOWN',bpTime:'UNKNOWN',weightTime:'UNKNOWN',note:'',items:{}});
const fromInput=input=>input?{...input,metrics:{...extraValues(input),clinical:clinicalValues(input)},weight:input.weight??'',sys:input.sys??'',dia:input.dia??'',items:Object.fromEntries(input.items.map(i=>[i.id,{status:i.status,note:i.note}]))}:blank();
const serialize=d=>({metrics:d.metrics,weight:d.weight===''?null:Number(d.weight),sys:d.sys===''?null:Number(d.sys),dia:d.dia===''?null:Number(d.dia),bpContext:d.bpContext,bpTime:d.bpTime,weightTime:d.weightTime,note:d.note,items:Object.entries(d.items).filter(([,v])=>v.status!=='UNRECORDED'||v.note.trim()).map(([id,v])=>({id,...v})).sort((a,b)=>a.id.localeCompare(b.id))});
const api=(path,body)=>window.SmartNFHealthAPI.request(path,body);
function FeedbackTrend({label,children}){
 const [open,setOpen]=useState(false);
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary aria-label={label+' 추이 보기'}>추이 보기</summary>{open&&children()}
 </details>;
}
export default function DailyRecords({embedded=false,onEdit,onMealDate,historyOnly=false}){
 const [context,setContext]=useState(null),[record,setRecord]=useState(null),[draft,setDraft]=useState(blank),[date,setDate]=useState(''),[range,setRange]=useState(null),[entries,setEntries]=useState([]),[busy,setBusy]=useState(true),[message,setMessage]=useState('계정·동의 상태를 확인하고 있습니다.'),[detailDay,setDetailDay]=useState(null);
 const [openTrend,setOpenTrend]=useState(null);
 const [comparison,setComparison]=useState(null);
 const [entriesAvailable,setEntriesAvailable]=useState(false);
 const [selection,setSelection]=useState(null),[checked,setChecked]=useState([]);
 const active=useRef(null),lock=useRef(false),alive=useRef(true),retry=useRef(null);active.current=context;
 const baseline=record?.record?fromInput(record.record.input):blank(),dirty=JSON.stringify(serialize(draft))!==JSON.stringify(serialize(baseline));
 function clear(){setSelection(null);setChecked([]);setContext(null);setRecord(null);setDraft(blank());setEntries([]);setEntriesAvailable(false);setComparison(null);setDetailDay(null);setOpenTrend(null);retry.current=null;}
 async function load(wantedDate=null,wantedRange=null){
  if(lock.current)return;window.SmartNFActionConfirm.cancel?.();lock.current=true;setBusy(true);
  try{
   const consent=await api('/consent');if(!consent.agreed){clear();setContext({consent});setMessage('일일 기록이 포함된 새 저장 안내를 확인하고 동의해 주세요.');return;}
   const options=await api('/daily/options'),d=wantedDate||options.today,r=wantedRange||monthRange(options.today.slice(0,7),options.today);
   const selected=await api('/daily/tracking');
   const day=await api('/daily/day?date='+encodeURIComponent(d)),rows=await api('/daily?from='+r[0]+'&to='+r[1]),latest=await api('/consent');
   if(!latest.agreed||latest.eventId!==consent.eventId)throw Error('동의 상태가 변경되었습니다. 다시 불러와 주세요.');
   if(!alive.current)return;
   setSelection(selected);setChecked(selected.keys);setContext({consent,options});setRecord(day);setDraft(fromInput(day.record?.input));setDate(d);setRange(r);setEntries(rows);setEntriesAvailable(true);setDetailDay(null);setOpenTrend(null);retry.current=null;setMessage('본인 일일 기록을 불러왔습니다. 입력 후 저장 버튼을 눌러 주세요.');
  }catch(e){clear();setMessage(e.message);}finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 useEffect(()=>{alive.current=true;load();const focus=async()=>{
  if(lock.current||!active.current?.consent.agreed)return;
  try{const c=await api('/consent');if(!c.agreed||c.eventId!==active.current?.consent.eventId){clear();setMessage('동의 상태가 변경되었습니다. 새 안내 확인 후 다시 불러와 주세요.');}}
  catch(e){clear();setMessage(e.message);}
 };window.addEventListener('focus',focus);return()=>{alive.current=false;window.removeEventListener('focus',focus);};},[]);
 const month=range?.[0].slice(0,7);
 const consentId=context?.consent.agreed?context.consent.eventId:null;
 const comparisonKey=month&&consentId!=null?month+'|'+range[1]+'|'+consentId:null;
 const previousMonth=month&&month>'1900-01'?moveMonth(month,-1):null;
 const comparisonDays=previousMonth?Math.min(Number(range[1].slice(8)),monthDays(previousMonth).filter(Boolean).length):0;
 useEffect(()=>{
  if(!historyOnly||!comparisonKey||!previousMonth)return;
  let current=true;
  setComparison(null);
  const end=String(comparisonDays).padStart(2,'0');
  api('/daily?from='+previousMonth+'-01&to='+previousMonth+'-'+end)
   .then(result=>{if(current)setComparison({key:comparisonKey,days:new Set(result.map(entry=>entry.date)).size});})
   .catch(()=>{if(current)setComparison({key:comparisonKey,error:true});});
  return ()=>{current=false;};
 },[historyOnly,comparisonKey,previousMonth,comparisonDays]);
 function monthRange(month,today){
  const dates=monthDays(month).filter(Boolean);
  return [dates[0],dates.at(-1)<today?dates.at(-1):today];
 }
 async function saveSelection(){
  if(lock.current||!selection||!context)return;
  lock.current=true;setBusy(true);
  try{
   const result=await api('/daily/tracking',{expectedRevision:selection.revision,consentEventId:context.consent.eventId,keys:checked});
   setSelection(result);setChecked(result.keys);setMessage('관리할 항목을 MyPage에 저장했습니다.');
  }catch(e){if([401,403].includes(e.status))clear();setMessage(e.message);}
  finally{lock.current=false;setBusy(false);}
 }
 const selectionChanged=checked.length!==selection?.keys.length||checked.some(key=>!selection?.keys.includes(key));
 function leave(){return (!dirty&&!selectionChanged)||confirm('저장하지 않은 입력을 버리고 다른 기록을 불러올까요?');}
 function loadDate(d){if(d===date)return;if(!validDate(d)||d<'1900-01-01'||d>context.options.today){setMessage('올바른 기록 날짜를 선택하세요.');return;}if(leave()){onEdit?.();load(d,range);}}
 function apply(a,b){if(!validDate(a)||!validDate(b)||a<'1900-01-01'||a>b||b>context.options.today||(Date.parse(b)-Date.parse(a))/86400000>365){setMessage('1900년 이후·오늘 이전의 기간을 최대 366일로 선택하세요. 기존 조회는 유지됩니다.');return;}if(leave())load(a,[a,b]);}
 async function mutate(remove=false){
  if(lock.current||!context?.consent.agreed||!record)return;
  if(remove&&!await window.SmartNFActionConfirm(date+' 기록 내용을 삭제할까요? 복원할 수 없습니다. 날짜·삭제 버전은 충돌 방지를 위해 남습니다.'))return;
  lock.current=true;setBusy(true);
  const body={expectedRevision:record.revision,consentEventId:context.consent.eventId,date,...(remove?{}:{input:serialize(draft)})};const key=JSON.stringify({remove,...body});
  try{
   if(!retry.current||retry.current.key!==key){if(!crypto.randomUUID)throw Error('안전한 요청 ID를 만들 수 없습니다. 최신 브라우저의 localhost 또는 HTTPS에서 사용하세요.');retry.current={key,id:crypto.randomUUID()};}
   const day=await api('/daily'+(remove?'/delete':''),{...body,requestId:retry.current.id});
   setRecord(day);setDraft(fromInput(day.record?.input));retry.current=null;setDetailDay(null);
   // Mark the saved result before refreshing the period. Never claim a failed refresh means failed save.
   setMessage(remove?'해당 날짜의 기록 내용을 삭제했습니다.':'일일 기록을 저장했습니다.');
   try{const rows=await api('/daily?from='+range[0]+'&to='+range[1]);setEntries(rows);setEntriesAvailable(true);}catch(e){setEntries([]);setEntriesAvailable(false);setMessage((remove?'삭제':'저장')+'는 완료했지만 기간 조회를 갱신하지 못했습니다. '+e.message);if([401,403,409].includes(e.status))clear();}
  }catch(e){setMessage(e.message);if([401,403].includes(e.status))clear();else if(e.status===409){try{const c=await api('/consent');if(!c.agreed||c.eventId!==context.consent.eventId)clear();}catch{clear();}}}
  finally{lock.current=false;setBusy(false);}
 }
 const edit=(key,value)=>setDraft(d=>({...d,[key]:value}));
 const practice=(id,key,value)=>setDraft(d=>({...d,items:{...d.items,[id]:{status:'UNRECORDED',note:'',...d.items[id],[key]:value}}}));
 const selected=selection?.keys||[];
 const ids=selected.filter(key=>Object.hasOwn(ACTIONS,key)&&!Object.hasOwn(ACTIVITY,key));
 const numeric=Object.entries(METRICS).filter(([key])=>selected.includes(key));
 const habits=Object.entries(ACTIONS).filter(([key])=>!Object.hasOwn(ACTIVITY,key));
 const lipids=Object.entries(LIPIDS).filter(([key])=>selected.includes(key));
 const showBmi=selected.includes('bmi');
 const draftBmi=calculateBmi(draft.weight,draft.metrics.clinical.height);
 function clinicalInput(key,label,unit,min,max,step){
  return <div className="tracking-edit-row" key={key}><label className="tracking-inline-field"><span>{label} ({unit})</span><input type="number" min={min} max={max} step={step} value={draft.metrics.clinical[key]??''} onChange={e=>{
   const value=e.target.value===''?null:Number(e.target.value);
   setDraft(d=>({...d,metrics:{...d.metrics,clinical:{...d.metrics.clinical,[key]:value}}}));
  }}/></label>{trend(key,label,unit)}</div>;
 }
 const byDate=new Map(entries.map(e=>[e.date,e]));
 const rows=range?Array.from({length:Math.floor((Date.parse(range[1])-Date.parse(range[0]))/86400000)+1},(_,i)=>{const d=shift(range[0],i),entry=byDate.get(d),input=entry?.input;return {date:d,...extraValues(input),...clinicalValues(input),bmi:calculateBmi(input?.weight,input?.metrics?.clinical?.height),sys:input?.sys??null,dia:input?.dia??null,weight:input?.weight??null,input};}):[];
 const bpGroups=[...new Set(rows.filter(r=>r.sys!=null).map(r=>r.input.bpContext+'_'+r.input.bpTime))],weightGroups=[...new Set(rows.filter(r=>r.weight!=null).map(r=>r.input.weightTime))];
 const detail=rows.find(r=>r.date===(historyOnly?detailDay:date));
 const measurements=[...numeric,...lipids,...(showBmi?[['bmi',['BMI','kg/m²']]]:[]),
  ...(selected.includes('bp')?[['bp',['혈압','mmHg']]]:[]),...(selected.includes('weight')?[['weight',['체중','kg']]]:[])];
 function measurementSummary(key,unit){
  const keys=key==='bp'?['sys','dia']:[key];
  const saved=rows.filter(row=>keys.every(field=>row[field]!=null));
  const latest=saved.at(-1);
  const comparable=saved.filter(row=>{
   if(key==='bp')return row.input.bpContext===latest.input.bpContext&&row.input.bpTime===latest.input.bpTime;
   if(key==='weight')return row.input.weightTime===latest.input.weightTime;
   return true;
  });
  const value=row=>keys.map(field=>row[field]).join(' / ')+' '+unit;
  return {latest,count:comparable.length,change:latest?(comparable.length>1?value(comparable[0])+' → '+value(latest):value(latest)):null};
 }
 function habitCounts(days){
  const counts={DONE:0,NOT_DONE:0,UNRECORDED:0,PARTIAL:0};
  for(const day of days)counts[day.status]+=1;
  return '실천 '+counts.DONE+'일 · 미실천 '+counts.NOT_DONE+'일 · 미기록 '+counts.UNRECORDED+'일'+(counts.PARTIAL?' · 일부 실천 '+counts.PARTIAL+'일':'');
 }
 function feedback(){
  const summaries=measurements.map(([key,[label,unit]])=>({key,label,unit,...measurementSummary(key,unit)}));
  const needsMore=summaries.filter(item=>item.count<2);
  const lead=needsMore.find(item=>item.count===1)||needsMore[0];
  const currentCount=rows.filter(row=>row.input).length;
  const comparisonCount=rows.slice(0,comparisonDays).filter(row=>row.input).length;
  const comparisonReady=comparison?.key===comparisonKey?comparison:null;
  const difference=comparisonCount-(comparisonReady?.days??0);
  return <div className="tracking-feedback">
   <section><h3>기록 요약</h3><p>{rows.length}일 중 <strong>{currentCount}일 기록</strong></p>
    {previousMonth&&<p className="pm-muted">{comparisonReady?.error?'지난달 기록을 불러오지 못했습니다.':comparisonReady?
     '같은 기간(1~'+comparisonDays+'일) · 이번 조회 월 '+comparisonCount+'일 / 직전 월 '+comparisonReady.days+'일 · '+(difference===0?'기록 일수 동일':Math.abs(difference)+'일 '+(difference>0?'더 기록':'덜 기록')):'지난달 기록을 불러오는 중입니다.'}</p>}</section>
   {summaries.length>0&&<section><h3>측정값 변화</h3><ul className="tracking-feedback-list">{summaries.map(({key,label,unit,latest,count,change})=>
    <li key={key}><strong>{label}</strong><p>{change||'저장된 측정값 없음'}</p>
     {latest&&<p className="pm-muted">최근 기록 {latest.date} · {count<2?'비교할 기록 부족':key==='bp'||key==='weight'?'같은 측정 조건의 첫값과 최근값':'첫값과 최근값'}</p>}
     <FeedbackTrend key={month} label={label}>{()=>trendContent(key,label,unit,detailDay,setDetailDay)}</FeedbackTrend></li>)}</ul></section>}
   {ids.length>0&&<section><h3>실천 변화</h3><ul className="tracking-feedback-list">{ids.map(id=><li key={id}><strong>{ACTIONS[id]}</strong>
    <p>{habitCounts(rows.map(row=>({status:activityStatus(row.input,id)})))}</p>
    <FeedbackTrend key={month} label={ACTIONS[id]}>{()=>trendContent(id,ACTIONS[id],null,detailDay,setDetailDay,false)}</FeedbackTrend></li>)}</ul></section>}
   <section><h3>기록 피드백</h3>
    <p>{currentCount===0?'아직 이달의 저장 기록이 없습니다. 기록 입력에서 첫 기록을 저장해 보세요.':
     lead?(lead.count===1?lead.label+'은 '+(lead.key==='bp'||lead.key==='weight'?'같은 조건의 ':'')+'기록이 한 번 있습니다. 다음 값을 저장하면 비교할 수 있습니다.':lead.label+' 기록이 없습니다. 다음에 측정하면 값을 저장해 보세요.'):
     '달력에서 날짜를 선택하면 그날의 저장 기록을 확인할 수 있습니다.'}</p>
   </section>
  </div>;
 }
 function trendContent(key,label,unit,activeDate,onSelect,showCounts=true){
  if(Object.hasOwn(ACTIONS,key)){
   const days=rows.map(r=>({date:r.date,status:activityStatus(r.input,key)}));
   const chosen=days.find(day=>day.date===activeDate);
   return <>{showCounts&&<p>{habitCounts(days)}</p>}
    <div className="tracking-practice">{days.map(({date,status})=><button type="button" key={date} data-status={status} aria-pressed={activeDate===date} onClick={()=>onSelect(date)} aria-label={date+' '+STATUS[status]}>{date.slice(8)} <span aria-hidden="true">{({DONE:'●',NOT_DONE:'×',PARTIAL:'◐',UNRECORDED:'—'})[status]}</span></button>)}</div>
    {chosen&&<p>{chosen.date} · {STATUS[chosen.status]}</p>}</>;
  }
  const keys=key==='bp'?['sys','dia']:[key];
  const format=row=>keys.map(k=>row[k]??'미입력').join(' / ')+' '+unit;
  const latest=rows.findLast(r=>r[keys[0]]!=null);
  const chosen=rows.find(r=>r.date===activeDate&&r[keys[0]]!=null);
  const chart=(data,title)=><LineChart key={title} rows={data} keys={keys} title={title} unit={unit} onSelect={onSelect}/>;
  return <>{latest&&<p>최근 기록 · {latest.date} · {format(latest)}</p>}
   {key==='bp'&&bpGroups.length?bpGroups.map(group=>{
    const [c,t]=group.split('_');
    return chart(rows.map(r=>r.input&&r.input.bpContext+'_'+r.input.bpTime===group?r:{...r,sys:null,dia:null}),label+' · '+CTX[c]+' / '+TIME[t]);
   }):key==='weight'&&weightGroups.length?weightGroups.map(group=>
    chart(rows.map(r=>r.input?.weightTime===group?r:{...r,weight:null}),label+' · '+TIME[group])
   ):chart(rows,label)}
   {chosen&&<p>{chosen.date} · {format(chosen)}</p>}</>;
 }
 function trend(key,label,unit){
  const expanded=openTrend?.key===key;
  return <><button className="tracking-trend-toggle" type="button" aria-label={label+(expanded?' 추이 닫기':' 추이 보기')} aria-expanded={expanded} aria-controls={'daily-trend-'+key}
   onClick={()=>setOpenTrend(expanded?null:{key,date:null})}>{expanded?'추이 닫기':'추이 보기'}</button>
   <section className="tracking-trend-panel" id={'daily-trend-'+key} hidden={!expanded} aria-label={label+' 추이'}>
    {expanded&&<><p className="pm-muted">{month} · 저장된 기록</p>
     {trendContent(key,label,unit,openTrend.date,d=>setOpenTrend(current=>current?.key===key?{key,date:d}:current))}</>}
   </section></>;
 }
 function select(key,options,label){return <label>{label}<select value={draft[key]} onChange={e=>edit(key,e.target.value)}>{Object.entries(options).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>;}
 return <>{!embedded&&<><p className="pm-eyebrow">MY SMARTNF · DAILY RECORDS</p><h1>오늘 기록하기·기간별 조회</h1><nav className="pm-nav"><a href="/mypage">내 MyPage</a><a href="/mypage/health/manage#guide">건강정보·관리항목 선택</a><a href="/mypage/consent">저장 동의·철회</a><a href="/mypage/account">계정 설정</a><a href="/mypage/examples">가상 예시</a></nav></>}<p role="status" className="pm-status">{busy?'처리 중입니다. 입력·이동은 완료 후 가능합니다.':message}</p>
 {!context?.consent.agreed&&<p>일일 실천·측정 기록을 저장하려면 <a href="/mypage/consent">갱신된 저장 안내와 동의</a>를 확인하세요. <button disabled={busy} type="button" onClick={()=>load()}>다시 불러오기</button></p>}
 {context?.consent.agreed&&record&&<>
 {!historyOnly&&<section className="pm-card"><h2>관리할 항목 선택</h2><p>선택한 항목은 계정에 저장됩니다. 선택을 해제해도 기존 기록은 보관됩니다.</p>
 <fieldset disabled={busy}><legend>수치로 기록</legend>{GROUPS.map(([group,keys])=><div key={group} role="group" aria-label={group}>
 <p className="pm-muted"><strong>{group}</strong></p><div className="tracking-options">{keys.map(key=><label key={key}><input type="checkbox" checked={checked.includes(key)} onChange={()=>setChecked(old=>old.includes(key)?old.filter(k=>k!==key):[...old,key])}/>{TITLES[key]}</label>)}</div>
 </div>)}</fieldset>
 <fieldset disabled={busy}><legend>실천 여부로 기록</legend><div className="tracking-options">{habits.map(([key,label])=><label key={key}><input type="checkbox" checked={checked.includes(key)} onChange={()=>setChecked(old=>old.includes(key)?old.filter(k=>k!==key):[...old,key])}/>{label}</label>)}</div></fieldset>
 <button type="button" className="pm-primary" disabled={busy||!selectionChanged} onClick={saveSelection}>선택 항목 저장</button> <a href="/mypage/health/manage#guide">건강관리에서 관리 방향 확인</a> · <a href="/preview/health/recommendations">식품 선택 가이드</a> · <a href="/preview/health/diet">식생활 관리 가이드</a></section>}
 <section className="pm-card"><div className="tracking-month"><h2>{month.slice(0,4)}년 {Number(month.slice(5))}월</h2><div className="pm-actions"><button type="button" disabled={busy||month==='1900-01'} onClick={()=>apply(...monthRange(moveMonth(month,-1),context.options.today))}>이전 달</button><button type="button" disabled={busy||month>=context.options.today.slice(0,7)} onClick={()=>apply(...monthRange(moveMonth(month,1),context.options.today))}>다음 달</button><button type="button" disabled={busy} onClick={()=>{if((date!==context.options.today||month!==context.options.today.slice(0,7))&&leave())load(context.options.today);}}>오늘</button></div></div>
 <div className="tracking-calendar">{['일','월','화','수','목','금','토'].map(d=><strong key={d}>{d}</strong>)}{monthDays(month).map((day,i)=>day?<button key={day} type="button" aria-label={day+(byDate.has(day)?' 기록 있음':'')} aria-pressed={(historyOnly?detailDay:date)===day} disabled={busy||day>context.options.today} onClick={()=>historyOnly?setDetailDay(day):loadDate(day)}><span>{Number(day.slice(8))}</span>{byDate.has(day)&&<span aria-hidden="true">●</span>}</button>:<span key={i}/>)}</div><p className="pm-muted">● 저장 기록이 있는 날짜</p></section>
 {!historyOnly&&<section id="daily-editor" className="pm-card"><h2>기록 입력·수정</h2><p>선택한 날짜의 측정값과 실천 여부를 입력하세요. 빈 항목은 미기록으로 표시됩니다.</p>
 <h3>편집 중인 날짜: {date} · {record.record?'저장본 수정':'새 기록'}</h3>{context.options.needsReview&&<p>건강정보 변경으로 관리항목 재확인이 필요합니다. 건강정보 화면에서 재확정해 주세요. 기존 날짜의 항목은 계속 수정할 수 있습니다.</p>}
 <form key={date} onSubmit={e=>{e.preventDefault();mutate();}}><fieldset disabled={busy}><legend>실천·측정 기록</legend>{!selected.length&&<p>위에서 관리할 항목을 선택하고 저장하세요.</p>}<div className="tracking-edit-list">
 {ids.map(id=>{
  const item=draft.items[id];
  return <div className="tracking-edit-row tracking-habit-row" key={id}>
   <div className="tracking-edit-title">{ACTIONS[id]}{item?.status==='PARTIAL'&&<small>기존 기록 · 일부 실천</small>}</div>
   <div className="tracking-edit-controls" role="group" aria-label={ACTIONS[id]}>
    {[['DONE','실천'],['NOT_DONE','미실천']].map(([status,label])=>
     <button key={status} type="button" className="tracking-status" aria-pressed={item?.status===status}
      onClick={()=>practice(id,'status',item?.status===status?'UNRECORDED':status)}>{label}</button>)}
   </div>
   <details className="tracking-edit-note">
    <summary>{item?.note?'메모 있음':'메모 +'}</summary>
    <label>실천 메모<textarea rows={2} maxLength={500} value={item?.note||''} onChange={e=>practice(id,'note',e.target.value)}/></label>
   </details>
   {trend(id,ACTIONS[id])}
  </div>;
 })}
 {numeric.map(([key,[label,unit,min,max,step]])=>
  <div className="tracking-edit-row" key={key}><label className="tracking-inline-field"><span>{label} ({unit})</span><input type="number" min={min} max={max} step={step} value={draft.metrics[key]??''} onChange={e=>{
   const value=e.target.value;
   setDraft(d=>({...d,metrics:{...d.metrics,[key]:value===''?null:Number(value)}}));
  }}/></label>{trend(key,label,unit)}</div>)}
 {(selected.includes('weight')||showBmi)&&<div className="tracking-edit-row">
  <label className="tracking-inline-field"><span>체중 (kg)</span><input type="number" min="1" max="400" step="0.1" value={draft.weight} onChange={e=>edit('weight',e.target.value)}/></label>
  <details className="tracking-edit-note"><summary>측정 시간대{draft.weightTime!=='UNKNOWN'&&' · '+TIME[draft.weightTime]}</summary>{select('weightTime',TIME,'체중 측정 시간대')}</details>
  {trend('weight','체중','kg')}
 </div>}
 {showBmi&&<>{clinicalInput('height','키','cm',1,300,0.1)}<div className="tracking-edit-row"><span>BMI</span><output aria-label="계산된 BMI">{draftBmi==null?'이 날짜의 키와 체중을 입력하세요.':draftBmi.toFixed(2)+' kg/m²'}</output>{trend('bmi','BMI','kg/m²')}</div></>}
 {lipids.map(([key,[label,unit,min,max,step]])=>clinicalInput(key,label,unit,min,max,step))}
 {selected.includes('bp')&&<div className="tracking-edit-row">
  <span>혈압 (mmHg)</span>
  <div className="tracking-edit-controls">
   <label>수축기<input type="number" min="30" max="300" step="1" value={draft.sys} onChange={e=>edit('sys',e.target.value)}/></label>
   <label>이완기<input type="number" min="20" max="200" step="1" value={draft.dia} onChange={e=>edit('dia',e.target.value)}/></label>
  </div>
  <details className="tracking-edit-note"><summary>측정 환경·시간대</summary>{select('bpContext',CTX,'혈압 측정 환경')}{select('bpTime',TIME,'혈압 측정 시간대')}</details>
  {trend('bp','혈압','mmHg')}
 </div>}
 </div><p className="pm-muted">혈압은 두 값을 함께 입력하세요. 입력 범위는 오입력 방지용이며 정상·위험 판정 기준이 아닙니다. 빈 값은 미입력으로 저장합니다.</p><details className="tracking-edit-note"><summary>{draft.note?'하루 메모 있음':'하루 메모 +'}</summary><label>하루 메모<textarea rows={2} maxLength={1000} value={draft.note} onChange={e=>edit('note',e.target.value)}/></label></details><div className="pm-actions"><button className="pm-primary" type="submit">{record.record?'수정 내용 저장':'일일 기록 저장'}</button><button type="button" disabled={!record.record} onClick={()=>mutate(true)}>이 날짜 기록 내용 삭제</button><button type="button" onClick={()=>{if(leave())load(date,range);}}>최신 기록 다시 불러오기</button></div><p className="pm-muted">{dirty?'아직 저장하지 않은 입력이 있습니다.':'현재 저장 상태입니다.'} 단순 기록 삭제는 관리항목 중단·회원 탈퇴와 다릅니다.</p></fieldset></form></section>}
 <section className="pm-card pm-timeline"><h2>{historyOnly?'월별 변화':'월별 기록'}</h2><p>{month}{!historyOnly&&' · 기록 '+entries.length+'일'}</p>
 {historyOnly&&(entriesAvailable?feedback():<p>이달 기록을 확인하려면 월을 다시 조회해 주세요.</p>)}
 <section className="pm-detail" aria-live="polite"><h3>선택한 날짜</h3>{detail?<><p>{detail.date} · {detail.input?'저장 기록 있음':'미기록'}</p>{detail.input&&<><p>혈압: {detail.sys==null?'미입력':detail.sys+'/'+detail.dia+' mmHg'} · 체중: {detail.weight==null?'미입력':detail.weight+' kg'}</p><ul>{Object.entries({...METRICS,...LIPIDS,height:['키','cm'],bmi:['BMI','kg/m²']}).map(([key,[label,unit]])=>detail[key]==null?null:<li key={key}>{label} · {detail[key]} {unit}</li>)}{detail.input.items.map(i=><li key={i.id}>{ACTIONS[i.id]||i.id} · {STATUS[i.status]} · {i.note}</li>)}</ul><p>혈압 조건: {CTX[detail.input.bpContext]} / {TIME[detail.input.bpTime]} · 체중 시간대: {TIME[detail.input.weightTime]}</p><p>{detail.input.note}</p></>}{!historyOnly&&<button disabled={busy} type="button" onClick={()=>loadDate(detail.date)}>이 날짜 입력·수정</button>}</>:<p>{historyOnly?'그래프 점 또는 날짜를 선택하세요.':'달력에서 고른 날짜의 저장 기록을 확인할 수 있습니다.'}</p>}</section>
 <details><summary>이전 실천·측정 기록 원문 확인</summary><div className="pm-table-scroll"><table><caption>본인 계정의 일일 저장 기록 · 날짜를 누르면 입력·수정</caption><thead><tr><th>날짜</th><th>혈압 (mmHg)·조건</th><th>체중 (kg)·시간대</th><th>실천·메모</th></tr></thead><tbody>{entries.map(entry=><tr key={entry.date}><th><button type="button" disabled={busy} onClick={()=>historyOnly?setDetailDay(entry.date):loadDate(entry.date)}><span className="pm-date-year">{entry.date.slice(0,4)}년</span><span className="pm-date-monthday">{Number(entry.date.slice(5,7))}월 {Number(entry.date.slice(8))}일</span></button>{onMealDate&&<button type="button" disabled={busy} onClick={()=>onMealDate(entry.date)}>식사 기록</button>}</th><td>{entry.input.sys==null?'미입력':`${entry.input.sys}/${entry.input.dia} · ${CTX[entry.input.bpContext]}/${TIME[entry.input.bpTime]}`}</td><td>{entry.input.weight==null?'미입력':`${entry.input.weight} · ${TIME[entry.input.weightTime]}`}</td><td>{entry.input.items.map(i=>(ACTIONS[i.id]||i.id)+': '+STATUS[i.status]+(i.note?' ('+i.note+')':'')).join(' · ')}{entry.input.note&&<p>{entry.input.note}</p>}</td></tr>)}</tbody></table></div></details>{!entries.length&&<p>선택한 기간에 저장된 일일 기록이 없습니다.</p>}</section></>}
 </>;
}
