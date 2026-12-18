import {mountConsultations} from './diet-consultations.mjs';
import {preferences} from './diet-handoff.mjs';

const root=document.getElementById('fs-plan-sources');
const find=selector=>root.querySelector(selector);
const date=find('[data-fs-source-date]');
const status=find('[data-fs-source-status]');
let day, version, applied, request=0;
const foods=find('[data-fs-foods]'),recipes=find('[data-fs-recipes]'),consult=find('[data-fs-consult-options]');
date.value=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
function option(host,id,name){
 const row=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span');
 row.className='fs-criteria-check';input.type='checkbox';input.value=id;text.textContent=name;
 row.append(input,text);host.append(row);
}
const selected=host=>[...host.querySelectorAll('input:checked')].map(input=>input.value);
find('[data-fs-profile]').addEventListener('click',async()=>{
 try{
  const {profile}=await window.SmartNFHealthAPI.request('/profile');
  const sex={남성:'male',여성:'female'}[profile?.fields?.sex?.[0]];
  const age=Number(profile?.fields?.age?.[0]);
  if(!sex||!Number.isFinite(age)||age<19){status.textContent='저장한 성인 기준 정보가 없거나 별도 기준이 필요합니다. 해당하는 참고 기준을 직접 확인해 주세요.';return;}
  const ageBand=age<30?'19-29':age<50?'30-49':age<65?'50-64':age<75?'65-74':'75+';
  for(const [id,value] of [['fs-reference-sex',sex],['fs-reference-age',ageBand]]){
   const field=document.getElementById(id);field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));
  }
  status.textContent='일반 참고 기준에 저장한 성별과 나이대를 적용했습니다.';
 }catch(error){status.textContent=error.message;}
});
date.addEventListener('change',()=>{++request;day=undefined;foods.replaceChildren();});
find('[data-fs-source-food]').addEventListener('click',async()=>{
 const id=++request;foods.replaceChildren();day=undefined;
 try{
  const value=await window.SmartNFHealthAPI.request('/recipe-selection/choices?date='+encodeURIComponent(date.value));
  if(id!==request)return;
  day=value;
  for(const [kind,name] of [['ingredient','식재료'],['dish','음식']]){
   const items=day.choices.filter(row=>row.kind===kind&&['GENERAL','HEALTH'].includes(row.scope)&&(row.scope!=='HEALTH'||row.management.length));
   if(!items.length)continue;
   const group=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent=name;group.append(legend);foods.append(group);
   const labels={bp:'혈압 관리',diabetes:'혈당 관리',lipid:'혈중 지질 관리',weight:'체중 관리'};
   for(const row of items)option(group,row.key,[row.name,row.scope==='HEALTH'?'건강관리':'일반',...row.management.map(key=>labels[key]),row.basis,row.source,row.id].filter(Boolean).join(' · '));
  }
  status.textContent=foods.children.length?'식단에 반영할 식품을 선택하세요.':'사용할 수 있는 저장 식품이 없습니다.';
 }catch(error){if(id===request)status.textContent=error.message;}
});
find('[data-fs-source-recipes]').addEventListener('click',async()=>{
 try{
  const response=await fetch('/api/me/recipes/taste',{cache:'no-store'});
  if(response.redirected||!response.ok)throw Error('로그인과 MyRecipe 저장본을 확인해 주세요.');
  const value=await response.json();recipes.replaceChildren();
  for(const item of value.recipes)option(recipes,item.number,item.recipe.name);
  status.textContent=value.recipes.length?'반영할 MyRecipe를 선택하세요.':'저장된 MyRecipe가 없습니다.';
 }catch(error){status.textContent=error.message;}
});
mountConsultations(find('[data-fs-consultations] [data-consultations]'),value=>{
 version=value;consult.replaceChildren();
 for(const code of value.preferences)if(preferences[code])option(consult,code,preferences[code].label);
},{loadOnOpen:true});
find('[data-fs-apply]').addEventListener('click',()=>{
 const codes=selected(consult);
 if(!version||!codes.length){status.textContent='반영할 상담 항목을 선택해 주세요.';return;}
 applied={id:version.id,version:version.version,preferences:codes};
 status.textContent='상담 버전 '+version.version+' · '+codes.length+'개 항목 적용';
});
find('[data-fs-clear]').addEventListener('click',()=>{
 applied=undefined;window.SmartNFDietGenerationRef=undefined;consult.replaceChildren();status.textContent='상담 조건을 해제했습니다.';
});
window.SmartNFPeriodSources=()=>{
 const keys=selected(foods),recipeNumbers=selected(recipes).map(Number);
 if(!keys.length&&!applied&&!recipeNumbers.length)return undefined;
 return {selection:keys.length||applied?{date:day?.date,revision:day?.revision,keys,consultation:applied,count:1}:undefined,recipeNumbers};
};
