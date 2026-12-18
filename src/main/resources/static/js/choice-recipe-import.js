'use strict';
(()=>{
 const date=new URLSearchParams(location.search).get('choiceDate');
 const input=document.getElementById('recipe-ingredients');
 const account=document.querySelector('header[data-account-key]')?.dataset.accountKey;
 if(!input||!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!/^member:\d+$/.test(account||''))return;
 const button=document.createElement('button'),status=document.createElement('p');
 button.type='button';button.textContent='MyPage 오늘의 선택에서 재료 불러오기';status.setAttribute('role','status');
 input.after(button,status);
 button.addEventListener('click',async()=>{
  button.disabled=true;status.textContent='저장한 식재료를 확인하고 있습니다.';
  try{
   const response=await fetch('/api/me/health/plans/day?date='+encodeURIComponent(date),
    {credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-SmartNF-Account':account}});
   if(!response.ok)throw Error();
   const day=await response.json();
   const names=day.plans.filter(plan=>plan.type==='CHOICE').flatMap(plan=>plan.items)
    .filter(item=>item.foodId?.startsWith('rda_10_4:')&&typeof item.name==='string')
    .map(item=>item.name.split(',')[0].trim()).filter(Boolean);
   if(!names.length){status.textContent='이 날짜에 가져올 저장 식재료가 없습니다.';return;}
   input.value=[...new Set([...input.value.split(',').map(name=>name.trim()).filter(Boolean),...names])].join(', ').slice(0,200);
   input.dispatchEvent(new Event('input',{bubbles:true}));
   status.textContent='재료를 채웠습니다. 확인한 뒤 레시피 추천을 실행하세요.';
  }catch{status.textContent='저장 선택을 불러오지 못했습니다. 로그인·저장 동의를 확인해 주세요.';}
  finally{button.disabled=false;}
 });
})();
