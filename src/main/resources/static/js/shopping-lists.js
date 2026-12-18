import {showShoppingBudget,invalidateBudget} from './shopping-budget.js?actions267';
import {showShoppingChoices,invalidateChoices} from './shopping-choices.js?actions267';
import {api,element,button} from './food-studio-core.js';
import {shoppingBody,saveShopping,deleteShopping,retryShopping,pendingShopping} from './shopping-client.js?actions267';
const $=id=>document.getElementById(id),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());let loaded=null,busy=false;
function lock(value){busy=value;document.querySelectorAll('.shopping-page input,.shopping-page button,.shopping-page select').forEach(e=>{e.disabled=value;});}
function show(saved){editorDirty=false;clearTimeout(budgetTimer);if(budgetRoot)invalidateBudget(budgetRoot);loaded=structuredClone(saved);$('shopping-editor').hidden=false;$('shopping-date').value=saved.shoppingDate;$('shopping-source').textContent='식단 재료 기간 '+saved.sourceFrom+' ~ '+saved.sourceTo+' · '+(saved.sourceKind==='MONTH'?'한 달 전체':'주간');$('shopping-editor-status').textContent='';$('shopping-delete-confirm').hidden=true;renderItems();showShoppingChoices($('shopping-product-choices'),saved);}
let budgetRoot=null,budgetSlots=[],budgetTimer,editorDirty=false;
function refreshBudget(){editorDirty=true;if(!budgetRoot)return;invalidateBudget(budgetRoot);budgetSlots.forEach(slot=>slot.textContent="재료 변경 · 예상 비용 재계산 중…");clearTimeout(budgetTimer);budgetTimer=setTimeout(()=>showShoppingBudget(budgetRoot,loaded,budgetSlots,false),350);}
function renderItems(){
 clearTimeout(budgetTimer);if(budgetRoot)invalidateBudget(budgetRoot);const root=$('shopping-items');root.replaceChildren();budgetRoot=element('section',undefined,'purchase-card');budgetSlots=[];root.append(budgetRoot);
 const labels={ml:'mL',ea:'개',pack:'팩',bag:'봉',bottle:'병'};
 for(const [index,item]of loaded.items.entries()){
  const row=element('div',undefined,'shopping-item-editor'),name=element('input'),grams=element('input'),nameLabel=element('label','재료 이름'),gramsLabel=element('label','확인된 중량(g) · 없으면 빈칸');
  name.type='text';name.maxLength=200;name.value=item.name;name.addEventListener('input',()=>{item.name=name.value;item.foodId='';invalidateChoices($('shopping-product-choices'));refreshBudget();});
  Object.assign(grams,{type:'number',min:'0.001',max:'10000000',step:'0.001',value:item.grams==null?'':String(item.grams)});
  grams.addEventListener('input',()=>{item.grams=grams.value===''?null:grams.valueAsNumber;item.quantities=(item.quantities||[]).filter(q=>q.unit!=='g');invalidateChoices($('shopping-product-choices'));refreshBudget();});nameLabel.append(name);gramsLabel.append(grams);row.append(nameLabel,gramsLabel);
  const quantities=element('div');for(const q of item.quantities||[]){if(q.unit==='g')continue;const label=element('label',labels[q.unit]+' 수량 · '+q.evidence),input=element('input');Object.assign(input,{type:'number',min:'0.001',step:'0.001',value:q.amount});input.addEventListener('input',()=>{q.amount=input.valueAsNumber;q.evidence='사용자 확인 · 동일 재료의 수량';invalidateChoices($('shopping-product-choices'));refreshBudget();});label.append(input);quantities.append(label,button('이 단위 삭제',()=>{item.quantities=item.quantities.filter(x=>x!==q);editorDirty=true;renderItems();}));}
  const unit=element('select'),amount=element('input'),evidence=element('input');for(const [value,text]of Object.entries(labels)){const option=element('option',text);option.value=value;unit.append(option);}Object.assign(amount,{type:'number',min:'0.001',step:'0.001',placeholder:'확인한 수량'});evidence.placeholder='근거: 레시피·제품 표시·실측 등';evidence.maxLength=300;
  quantities.append(unit,amount,evidence,button('확인한 단위 추가',()=>{if(!(Number(amount.value)>0)||!evidence.value.trim()){$('shopping-editor-status').textContent='수량과 확인 근거를 입력하세요.';return;}item.quantities=(item.quantities||[]).filter(q=>q.unit!==unit.value);item.quantities.push({unit:unit.value,amount:Number(amount.value),evidence:evidence.value.trim()});editorDirty=true;invalidateChoices($('shopping-product-choices'));renderItems();}));row.append(quantities);
  const actions=element('div'),compare=element('a','가격 비교 →');const updateCompare=()=>{compare.href='/preview/recipes/offers?view=compare&ingredient='+encodeURIComponent(item.name)+'&grams='+encodeURIComponent(item.grams??'')+'&listId='+encodeURIComponent(loaded.id)+'&entryNo='+index+'&listRevision='+loaded.revision;};updateCompare();compare.target='_blank';compare.rel='noopener noreferrer';compare.addEventListener('click',updateCompare);actions.append(button('재료 빼기',()=>{loaded.items.splice(index,1);invalidateChoices($('shopping-product-choices'));editorDirty=true;renderItems();}),compare);const estimate=element('p');budgetSlots.push(estimate);row.append(actions,estimate);root.append(row);
 }showShoppingBudget(budgetRoot,loaded,budgetSlots,!editorDirty);
}

async function open(id){const saved=await api('/api/me/shopping-lists/'+id);show(saved);$('shopping-editor').scrollIntoView({block:'start',behavior:'smooth'});}
let cardBudgetObserver;
const sources={MEAL:'한 끼 식단',DAY:'하루 식단',WEEK:'주간 식단',MONTH:'월간 식단',CHOICE:'오늘의 선택',IMPORT:'MyRecipe·식단 계획에서 추가'};

function addCardBudget(card,saved){
 const details=element('details',undefined,'shopping-card-budget');
 const summary=element('summary','예상 비용 확인 중…');
 const breakdown=element('div');
 details.append(summary,breakdown);card.append(details);
 const render=async()=>{
  if(!card.isConnected)return;
  try{
   await showShoppingBudget(breakdown,saved);
   const heading=breakdown.querySelector('h3');
   if(!heading)throw Error('예상 비용을 확인하지 못했습니다.');
   summary.textContent=heading.textContent;
   heading.remove();
  }catch(error){
   summary.textContent='예상 비용 미확인';
   breakdown.replaceChildren(element('p',error.message));
  }
 };
 if(typeof IntersectionObserver==='undefined'){
  void render();return;
 }
 cardBudgetObserver??=new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue;
   cardBudgetObserver.unobserve(entry.target);
   void budgetJobs.get(entry.target)?.();
   budgetJobs.delete(entry.target);
  }
 },{rootMargin:'200px'});
 budgetJobs.set(card,render);
 cardBudgetObserver.observe(card);
}
const budgetJobs=new WeakMap();

async function load(){
 const from=$('shopping-from'),to=$('shopping-to');
 if(!from.value||!to.value||!from.validity.valid||!to.validity.valid||from.value>to.value){
  $('shopping-status').textContent='조회 날짜를 확인하세요.';return;
 }
 const data=await api('/api/me/shopping-lists?'+new URLSearchParams({from:from.value,to:to.value}));
 const root=$('shopping-records');cardBudgetObserver?.disconnect();root.replaceChildren();
 if(!data.lists.length)root.append(element('p','이 기간에 저장한 장보기 목록이 없습니다.'));
 for(const saved of data.lists){
  const card=element('article',undefined,'shopping-plan-card');
  const heading=element('h2',saved.shoppingDate+' · '+saved.items.length+'종');
  const preview=saved.items.slice(0,3).map(item=>item.name).join(', ');
  const extra=saved.items.length-3;
  const edit=embedded?element('a','내 장보기에서 수정','ui-button'):button('목록 보기·수정',async()=>{
   if(busy)return;
   try{lock(true);await open(saved.id);}
   catch(error){$('shopping-status').textContent=error.message;}
   finally{lock(false);}
  });
  if(embedded){
   edit.href='/preview/shopping/groceries?'+new URLSearchParams({date:saved.shoppingDate,listId:saved.id});
   edit.target='_top';
  }
  card.append(heading,element('p',sources[saved.sourceKind]||'출처 미확인','shopping-card-source'),
   element('p',preview+(extra>0?' 외 '+extra+'종':''),'shopping-card-preview'));
  root.append(card);addCardBudget(card,saved);
  card.append(edit);
 }
 $('shopping-status').textContent=data.truncated?'최대 200개를 표시했습니다. 조회 기간을 좁혀 주세요.':data.lists.length+'개 목록을 확인했습니다.';
}
$('shopping-load').addEventListener('click',async()=>{if(busy)return;try{lock(true);await load();}catch(e){$('shopping-status').textContent=e.message;}finally{lock(false);}});
$('shopping-save')?.addEventListener('click',async()=>{if(busy||!loaded)return;try{if(!$('shopping-date').validity.valid||loaded.items.some(i=>!i.name.trim()||(i.grams==null?!(i.quantities||[]).some(q=>Number(q.amount)>0):!Number.isFinite(i.grams)||i.grams<=0)))throw Error('예정일·재료 이름·분량을 확인하세요.');lock(true);const saved=await saveShopping(shoppingBody({id:loaded.id,revision:loaded.revision,shoppingDate:$('shopping-date').value,from:loaded.sourceFrom,to:loaded.sourceTo,kind:loaded.sourceKind,items:loaded.items}));show(saved);$('shopping-editor-status').textContent='변경 내용을 저장했습니다. 예정일이 조회 범위 밖이면 목록 조회 날짜도 바꿔 주세요.';await load();}catch(e){$('shopping-editor-status').textContent=e.message;}finally{lock(false);$('shopping-retry').hidden=!pendingShopping();}});
$('shopping-reload')?.addEventListener('click',async()=>{if(busy||!loaded)return;try{lock(true);await open(loaded.id);}catch(e){$('shopping-editor-status').textContent=e.message;}finally{lock(false);}});
$('shopping-delete')?.addEventListener('click',()=>{$('shopping-delete-confirm').hidden=false;});$('shopping-delete-cancel')?.addEventListener('click',()=>{$('shopping-delete-confirm').hidden=true;});
$('shopping-delete-final')?.addEventListener('click',async()=>{if(busy||!loaded)return;try{lock(true);await deleteShopping(loaded.id,loaded.revision);loaded=null;$('shopping-editor').hidden=true;await load();$('shopping-status').textContent='목록을 삭제했습니다.';}catch(e){$('shopping-editor-status').textContent=e.message;}finally{lock(false);$('shopping-retry').hidden=!pendingShopping();}});
$('shopping-retry')?.addEventListener('click',async()=>{if(busy)return;try{lock(true);const saved=await retryShopping();if(saved.deleted){loaded=null;$('shopping-editor').hidden=true;}else show(saved);await load();}catch(e){$('shopping-status').textContent=e.message;}finally{lock(false);$('shopping-retry').hidden=!pendingShopping();}});
const embedded=new URLSearchParams(location.search).get('embed')==='1';if(embedded){document.body.classList.add('shopping-embed');if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>window.parent.postMessage({type:'smartnf-shopping-height',height:document.querySelector('main').scrollHeight+40},location.origin)).observe(document.querySelector('main'));}
const selected=new URLSearchParams(location.search).get('date'),date=/^\d{4}-\d{2}-\d{2}$/.test(selected||'')?selected:today;const end=new Date(date.slice(0,7)+'-01T12:00:00Z');end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);$('shopping-from').value=date.slice(0,7)+'-01';$('shopping-to').value=Number.isFinite(end.getTime())?end.toISOString().slice(0,10):today;if(embedded){$('shopping-from').value=date;$('shopping-to').value=date;}$('shopping-retry').hidden=!pendingShopping();lock(true);load().then(()=>{if(embedded)window.parent.postMessage({type:'smartnf-shopping-changed'},location.origin);}).catch(e=>{$('shopping-status').textContent=e.message;}).finally(()=>lock(false));
