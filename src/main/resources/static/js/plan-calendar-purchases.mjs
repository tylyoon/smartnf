import {api, element, button} from './food-studio-core.js';
import {showShoppingBudget} from './shopping-budget.js?actions267';
import {won} from './price-budget.js?actions267';

const workspace=document.getElementById('personal-mypage-root');
if(workspace){
 let panel, selectedDate, selectedTab='cart', generation=0;
 let consultationOnly=location.hash==='#today-consultations';
 let consultDate=null, scrollToConsultation=consultationOnly;

 workspace.addEventListener('click',event=>{
  const control=event.target.closest('button');
  if(!control||!control.closest('.mc-calendar,.plan-date-controls'))return;
  consultationOnly=control.matches('.plan-consultation-count');
  consultDate=consultationOnly?control.closest('td')?.querySelector('[data-plan-date]')?.dataset.planDate:null;
  scrollToConsultation=consultationOnly;
  if(control.closest('.mc-calendar'))selectedTab='cart';
  queueMicrotask(sync);
 },true);
 const sources={MEAL:'한 끼 식단',DAY:'하루 식단',WEEK:'주간 식단',MONTH:'월간 식단',CHOICE:'오늘의 선택',IMPORT:'MyRecipe·식단 계획에서 추가'};

 function cartCard(list, output){
  const card=element('article',undefined,'shopping-plan-card');
  const preview=list.items.slice(0,3).map(item=>item.name).join(', ');
  const remaining=list.items.length-3;
  const cost=element('details',undefined,'shopping-card-budget');
  const summary=element('summary','예상 비용 확인 중…'),breakdown=element('div');
  cost.append(summary,breakdown);
  const link=element('a','내 장보기에서 수정','ui-button');
  link.href='/preview/shopping/groceries?'+new URLSearchParams({date:list.shoppingDate,listId:list.id});
  card.append(element('h4',list.shoppingDate+' · '+list.items.length+'종'),
   element('p',sources[list.sourceKind]||'출처 미확인'),element('p',preview+(remaining>0?' 외 '+remaining+'종':'')),cost,link);
  output.append(card);
  void showShoppingBudget(breakdown,list).then(()=>{
   const heading=breakdown.querySelector('h3');
   summary.textContent=heading?.textContent||'예상 비용 미확인';
   heading?.remove();
  }).catch(()=>{summary.textContent='예상 비용 미확인';breakdown.textContent='가격 자료를 불러오지 못했습니다.';});
 }

 function historyRows(records,output){
  for(const record of records){
   const card=element('article',undefined,'shopping-plan-card');
   const channel={ONLINE:'온라인 구매',STORE:'매장 구매'}[record.purchaseChannel]||'';
   const vendor=record.purchaseVendor||record.storeName;
   card.append(element('h4',record.productName||record.ingredientName),
    element('p',[record.purchaseDate,channel,vendor].filter(Boolean).join(' · ')),
    element('p',record.quantity+({g:'g',ml:'mL',ea:'개',pack:'팩',bag:'봉',bottle:'병'}[record.unit]||record.unit)+' · '+won(record.totalWon)));
   output.append(card);
  }
 }

 async function show(tab){
  selectedTab=tab;
  const token=++generation, current=panel;
  const output=current.querySelector('[data-calendar-list]');
  for(const control of current.querySelectorAll('button[data-calendar-tab]')){
   control.setAttribute('aria-pressed',String(control.dataset.calendarTab===tab));
  }
  output.textContent='목록을 불러오고 있습니다.';
  try{
   const query=new URLSearchParams({from:selectedDate,to:selectedDate});
   const cart=tab==='cart';
   const data=await api((cart?'/api/me/shopping-lists':'/api/me/shopping-purchase-records')+'?'+query);
   if(generation!==token||!current.isConnected)return;
   const records=cart?data.lists:data;
   output.replaceChildren();
   if(!records.length){
    output.textContent=cart?'이 날짜에 저장한 장바구니가 없습니다.':'이 날짜에 저장한 구매내역이 없습니다.';
    return;
   }
   if(cart)for(const list of records)cartCard(list,output);
   else historyRows(records,output);
  }catch(error){
   if(generation!==token||!current.isConnected)return;
   output.replaceChildren(element('p',error.message),button('다시 조회',()=>void show(tab)));
  }
 }

 function clearPanel(){
  if(!panel)return;
  generation++;panel.remove();panel=undefined;
 }

 function sync(){
  const plans=workspace.querySelector('.food-plans');
  if(!plans){clearPanel();return;}
  const heading=plans.querySelector('.plan-detail-heading');
  const date=heading?.textContent.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const active=plans.querySelector('.plan-list-filters > button[aria-pressed="true"]')?.textContent.trim();
  const shopping=active==='장보기'||active==='장바구니';
  if(heading&&date){
   const label=shopping?'장보기':active&&active!=='전체'?active:'저장 계획';
   const title=label+' '+date;
   if(heading.dataset.calendarHeading!==title){
    heading.dataset.calendarHeading=title;
    heading.setAttribute('aria-label',title);
   }
  }
  plans.dataset.calendarView=consultationOnly?'consultation':shopping?'shopping':'plan';
  if(consultationOnly){
   const section=plans.querySelector('#today-consultations');
   const sectionDate=section?.querySelector('#consultation-day-heading small')?.textContent.trim();
   if(scrollToConsultation&&section&&(!consultDate||consultDate===sectionDate)){
    scrollToConsultation=false;
    section.scrollIntoView({block:'start'});
   }
  }
  if(!date||consultationOnly||!shopping){clearPanel();return;}
  for(const note of plans.querySelectorAll(':scope > p')){
   const duplicate=/^(저장된 내용과 같습니다\.|이 구분에 저장한 계획이 없습니다\.|기존 선택 식품 계획은 없습니다\.)/.test(note.textContent.trim());
   note.classList.toggle('plan-legacy-note',duplicate);
  }
  if(panel?.isConnected&&selectedDate===date)return;
  panel?.remove();selectedDate=date;
  panel=element('section',undefined,'plan-calendar-purchases');
  const tabs=element('div',undefined,'shopping-calendar-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','선택한 날짜의 구매 정보');
  for(const [key,label] of [['cart','장바구니'],['history','구매내역']]){
   const control=button(label,()=>void show(key));
   control.dataset.calendarTab=key;tabs.append(control);
  }
  const output=element('div',undefined,'plan-purchase-rows');
  output.dataset.calendarList='';output.setAttribute('aria-live','polite');
  panel.append(tabs,output);
  const anchor=plans.querySelector('.plan-editor')||heading;
  anchor.after(panel);
  void show(selectedTab);
 }
 new MutationObserver(sync).observe(workspace,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-pressed','disabled']});
 sync();
}
