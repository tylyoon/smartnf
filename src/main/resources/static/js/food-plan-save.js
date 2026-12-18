'use strict';
(()=>{
 const root=document.getElementById('food-plan-save'),F=window.SmartNFFoodFlow,R=window.SmartNFDishRecipes,A=window.SmartNFHealthAPI;if(!root||!F||!R||!A)return;const E=F.el,member=/^member:\d+$/.test(document.querySelector('header[data-account-key]')?.dataset.accountKey||''),health=!!document.querySelector('.fc-guide-page');
 const compact=root.dataset?.compactSave!==undefined;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts().map(part=>[part.type,part.value]));
 const date=[parts.year,parts.month,parts.day].join('-');
 const form=E('form',undefined,'plan-save-form'),fields=E('fieldset');
 fields.append(E('legend',compact?'저장 동의':'MyPage「오늘의 선택」에 저장'));
 if(!compact)fields.append(E('p','계획 날짜는 나중에 정합니다. 저장한 식품·연결 재료는 '+date+'의 오늘의 선택에 보관됩니다.'));
 const doc=E('a','선택 식품·계획 저장 안내');doc.href='/mypage/plans/document';doc.target='_blank';doc.rel='noopener';
 const label=E('label'),check=E('input');check.type='checkbox';label.append(check,E('span','저장 안내를 확인하고 계정 저장에 동의합니다.'));fields.append(doc,label);
 const button=E('button','오늘의 선택에 저장','fc-primary');button.type='submit';button.id='food-plan-save-button';
 const dietPath='/preview/health/diet',datedPath=dietPath+'?planDate='+date;
 const recipeLink=compact?document.getElementById('fn-recipe-choice'):null;
 const link=compact?document.getElementById('fn-plan-link'):E('a','건강 식생활 관리 가이드에서 계획 만들기 →');
 if(!compact)link.href=datedPath;
 fields.hidden=compact;
 const status=E('p');status.id='plan-save-status';status.setAttribute('role','status');
 const signIn=E('a','새 탭에서 로그인');signIn.href='/login';signIn.target='_blank';signIn.rel='noopener noreferrer';signIn.hidden=true;
 form.append(fields,button);
 if(!compact)form.append(link);
 const view=E('a','MyPage 오늘의 선택 확인');view.href='/mypage/plans?date='+date;view.hidden=true;
 form.append(status,signIn,view);root.append(form);
 function reportSaveError(error){
  signIn.hidden=error.status!==401;
  if(error.status===401)status.textContent='로그인 세션을 확인할 수 없습니다. 새 탭에서 같은 계정으로 로그인한 뒤 이 탭을 새로고침하고 다시 저장하세요.';
  else if(error.status===403)status.textContent='저장 동의·권한 또는 화면의 요청 검증이 필요합니다. 이 탭을 새로고침한 뒤 다시 시도하세요.';
  else if(error.name==='TypeError')status.textContent='서버에 연결하지 못했습니다. 연결을 확인한 뒤 같은 내용으로 다시 시도하세요.';
  else status.textContent=error.message;
  if(pending)status.append(' 저장 결과가 불확실합니다. 같은 내용으로 다시 시도하세요.');
 }
 const savedMessage=compact?'오늘의 선택에 저장되었습니다. MyPage에서 확인할 수 있습니다.':'✓ 오늘의 선택에 저장했습니다. 가이드에서 날짜를 정하세요.';
 const itemsInScope=()=>F.scopeItems?F.scopeItems(R.exportItems()):R.exportItems();
 let consent=null,busy=false,saved='',savedItems=null,pending=null,alive=true;const management=()=>health?(window.SmartNFGuideSelectionContext?.()||[]):[],signature=()=>JSON.stringify({items:itemsInScope(),management:management()});
 // Browsing another management card does not edit the saved food/ingredient selection.
  const savedById=new Map();
 const sameSaved=()=>itemsInScope().length>0&&itemsInScope().every(item=>savedById.get(item.foodId)===JSON.stringify(item));
 const hasUnsaved=()=>busy||!!pending||(savedItems!==null&&!F.selection().items.length)||R.exportItems().some(item=>savedById.get(item.foodId)!==JSON.stringify(item));

 if(!member){fields.hidden=true;button.disabled=true;status.textContent='로그인한 뒤 식품을 선택해 저장하세요.';const login=E('a','로그인');login.href='/login';root.append(login);}
 function updateLinks(same){
  if(compact&&link)link.href=same?datedPath:dietPath;
  if(recipeLink)recipeLink.href='/preview/recipes/recommend'+(same?'?mode=ingredients&choiceDate='+date:'');
 }
 function remember(plans){
  const samePurpose=plan=>plan.type==='CHOICE'&&(plan.scope||'GENERAL')===(health?'HEALTH':'GENERAL');
  const ids=new Set(plans.filter(samePurpose).flatMap(plan=>plan.items.map(item=>item.foodId)));
  for(const plan of plans.filter(samePurpose))for(const food of plan.items){if(Array.isArray(food.ingredients))savedById.set(food.foodId,JSON.stringify({foodId:food.foodId,recipeId:food.recipeId||'',recipeVersion:food.recipeVersion||'',ingredientIndices:food.ingredients.map(item=>item.index).sort((a,b)=>a-b)}));}
  if(compact){window.SmartNFTodayChoiceIds=ids;F.trays?.();}
  return ids;
 }
 function refresh(){if(busy)return;const same=sameSaved();updateLinks(same);button.disabled=!member||(!pending&&!itemsInScope().length)||same;view.hidden=!(member&&same);if(compact&&!member)return;button.textContent=same?'✓ 오늘의 선택에 저장됨':pending?'저장 다시 시도':'오늘의 선택에 저장';if(compact){if(!pending)status.textContent=same?savedMessage:'';}else status.textContent=same?'계정에 저장되었습니다. 가이드에서 계획 날짜를 정하세요.':'선택 후 저장 버튼을 누르세요. 저장 전 선택은 페이지 이동 시 초기화됩니다.';}
 window.addEventListener('beforeunload',e=>{if(!compact&&hasUnsaved()){e.preventDefault();e.returnValue='';}});window.addEventListener('pagehide',()=>alive=false);for(const name of ['smartnf-food-selection','smartnf-recipe-links','smartnf-guide-purpose','smartnf-food-scope'])window.addEventListener(name,refresh);
 const input=p=>({simulation:p.simulation?.input||null,type:p.type,scope:p.scope||'GENERAL',management:p.management||[],restaurant:p.restaurant||'',time:p.time||'',note:p.note||'',items:p.items.map(f=>({foodId:f.foodId,recipeId:f.recipeId||'',recipeVersion:f.recipeVersion||'',ingredientIndices:f.ingredients.map(t=>t.index)}))});
 form.addEventListener('submit',async e=>{e.preventDefault();if(busy||!member)return;const sig=signature();if(sameSaved())return;if(!itemsInScope().length){status.textContent='먼저 식품을 선택하세요.';return;}if(F.selection().items.some(i=>i.demo&&itemsInScope().some(item=>item.foodId===i.id))){status.textContent='체험 선택은 저장하지 않습니다.';return;}if(health&&!management().length){status.textContent='관리 항목을 확인하세요.';return;}if(pending&&pending.sig!==sig){status.textContent='이전 저장 결과를 확인해야 합니다. MyPage에서 확인하거나 같은 내용으로 다시 시도하세요.';return;}busy=true;fields.disabled=button.disabled=true;button.textContent='저장 중…';let wrote=false;
 try{consent=await A.request('/plans/consent');if(!consent.agreed){if(compact)fields.hidden=false;if(!check.checked)throw Error('저장 안내를 확인하고 동의를 선택하세요.');consent=await A.request('/plans/consent',{documentVersion:consent.documentVersion,decision:'AGREED',expectedEventId:consent.eventId});}label.hidden=true;if(compact)fields.hidden=true;const items=itemsInScope();if(health&&window.SmartNFGuideFoodEligible&&items.some(item=>!window.SmartNFGuideFoodEligible(item.foodId)))throw Error('현재 추천 기준에서 확인되지 않은 식품을 제외한 뒤 저장하세요.');for(const item of items){if(!window.SmartNFAllergy.inspect(await F.record(item.foodId)).allowed)throw Error('현재 알레르기 조건과 선택 자료를 다시 확인하세요.');}if(sig!==signature())throw Error('선택이 바뀌었습니다. 다시 저장하세요.');
 if(!pending){
  const day=await A.request('/plans/day?date='+date),plans=day.plans.map(input);
  const ids=remember(day.plans),newItems=items.filter(item=>!ids.has(item.foodId));
  if(!newItems.length){
   savedItems=JSON.stringify(items);for(const item of items)savedById.set(item.foodId,JSON.stringify(item));
   if(alive){status.textContent='모든 식품이 오늘의 선택에 이미 저장되어 있습니다.';view.hidden=false;updateLinks(true);}
   return;
  }
  plans.push({type:'CHOICE',scope:health?'HEALTH':'GENERAL',management:management(),restaurant:'',time:'',note:'',items:newItems});
  pending={sig,body:{requestId:crypto.randomUUID(),expectedRevision:day.revision,consentEventId:consent.eventId,date,plans}};
 }
 if(pending.body.consentEventId!==consent.eventId)throw Error('저장 동의가 변경되었습니다. 현재 저장 목록을 다시 확인하세요.');
 wrote=true;const result=await A.request('/plans',pending.body);
 const savedIds=new Set(result.plans?.filter(plan=>plan.type==='CHOICE'&&(plan.scope||'GENERAL')===(health?'HEALTH':'GENERAL')).flatMap(plan=>plan.items.map(item=>item.foodId)));
 if(result.date!==date||!Number.isInteger(result.revision)||!items.every(item=>savedIds.has(item.foodId)))throw Error('저장 응답에서 선택한 식품을 확인하지 못했습니다. 같은 내용으로 다시 시도하세요.');
 remember(result.plans);
 saved=sig;savedItems=JSON.stringify(JSON.parse(sig).items);for(const item of JSON.parse(sig).items)savedById.set(item.foodId,JSON.stringify(item));pending=null;if(alive)refresh();
 }catch(err){if(err.status&&err.status<500||!wrote)pending=null;if(alive)reportSaveError(err);}finally{busy=false;if(alive){fields.disabled=false;button.disabled=!member||(!pending&&!itemsInScope().length)||sameSaved();button.textContent=sameSaved()?'✓ 오늘의 선택에 저장됨':pending?'저장 다시 시도':'오늘의 선택에 저장';updateLinks(sameSaved());if(saved===sig){status.textContent=savedMessage;signIn.hidden=true;}}}});
 if(member)A.request('/plans/consent').then(async c=>{consent=c;label.hidden=c.agreed;if(compact)fields.hidden=c.agreed;if(compact&&c.agreed){const day=await A.request('/plans/day?date='+date);if(!busy&&!savedItems)remember(day.plans);}}).catch(reportSaveError);refresh();
})();
