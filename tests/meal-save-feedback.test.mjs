import {readFileSync} from 'node:fs';import vm from 'node:vm';import test from 'node:test';import assert from 'node:assert/strict';
const source=readFileSync(new URL('../src/main/resources/static/js/meal-studio.js',import.meta.url),'utf8');
const feedback=source.slice(source.indexOf('let mealSaveReceipt ='),source.indexOf('function markChanged()'));
const save=source.slice(source.indexOf('async function saveSlots('),source.indexOf('function checkedSelectedParts()'));
const part={name:'계란찜',servings:1,ingredients:[{foodId:'egg',grams:100}]};
function setup(){const nodes={};for(const id of ['fs-save-meal','fs-meal-save-feedback','fs-meal-date','fs-meal-time','fs-meal-charts','fs-saved-meal-link','fs-status','fs-period-status'])nodes[id]={value:id==='fs-meal-date'?'2027-04-01':'lunch',textContent:'',dataset:{},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];}};const status={textContent:'',replaceChildren(){}};const ctx={saving:false,building:false,catalogReady:true,pendingSave:null,revision:0,changed:true,view:'meal',period:[],catalog:new Map([['egg',{}]]),nutrients:{},labels:{lunch:'점심'},$:id=>nodes[id],selectedParts:()=>[part],lockSave:()=>{},sessionStorage:{setItem(){},removeItem(){}},accountKey:()=>1,completeNutrition:async()=>({}),normalizeName:x=>x,nutritionItems:()=>[],refreshLibraryEditors(){},persistStudio(){},renderGoalNutrition(){},estimate(){},readPeriodCriteria(){},toPlan:()=>({type:'CHOICE',items:[],simulation:{meal:'lunch',dishes:[part]}}),mergePeriodPlans:(_existing,additions)=>additions,planInput:x=>x,crypto:{randomUUID:()=>1},rememberPending(){},savedSignatures:new Set(),verifySavedDay(){},element:()=>({}),savedPlanLink(date,meal){return {getAttribute:()=>'/mypage/plans?date='+date+'&meal='+meal,textContent:'저장한 식단 확인'};},api:async(path)=>path.endsWith('consent')?{agreed:true,eventId:1}:{plans:[],revision:1},renderCalendar(){}};vm.createContext(ctx);vm.runInContext(feedback+save,ctx);return {ctx,nodes,status,run:()=>vm.runInContext('saveSlots([{slot:{date:"2027-04-01",meal:"lunch"},parts:selectedParts()}],testStatus,mealSaveFeedback)',Object.assign(ctx,{testStatus:status}))};}
test('save shows busy immediately and success after re-read',async()=>{const h=setup();let release;h.ctx.api=path=>path.endsWith('consent')?new Promise(r=>release=r):Promise.resolve({plans:[],revision:1});const task=h.run();assert.equal(h.nodes['fs-save-meal'].textContent,'저장 중…');assert.equal(h.nodes['fs-save-meal'].disabled,true);release({agreed:true,eventId:1});await task;assert.equal(h.nodes['fs-save-meal'].textContent,'✓ 저장 완료');assert.match(h.nodes['fs-meal-save-feedback'].textContent,/2027-04-01 점심/);assert.equal(h.nodes['fs-save-meal'].disabled,false);assert.equal(h.nodes['fs-saved-meal-link'].href,'/mypage/plans?date=2027-04-01&meal=lunch');assert.equal(h.nodes['fs-saved-meal-link'].hidden,false);});
test('verification failure never displays success and allows result check',async()=>{const h=setup();h.ctx.verifySavedDay=()=>{throw Error('조회 불일치')};await h.run();assert.equal(h.nodes['fs-save-meal'].textContent,'저장 결과 확인');assert.match(h.nodes['fs-meal-save-feedback'].textContent,/조회 불일치/);assert.equal(h.nodes['fs-saved-meal-link'].hidden,true);});
test('known refusal permits retry',async()=>{const h=setup();h.ctx.api=async()=>{throw Object.assign(Error('동의 필요'),{status:403})};await h.run();assert.equal(h.nodes['fs-save-meal'].textContent,'다시 저장');});
test('date change resets saved label',async()=>{const h=setup();await h.run();h.nodes['fs-meal-date'].value='2027-04-02';h.ctx.resetMealSaveFeedback();assert.equal(h.nodes['fs-save-meal'].textContent,'식단 저장');assert.equal(h.nodes['fs-saved-meal-link'].hidden,true);assert.equal(h.nodes['fs-saved-meal-link'].href,undefined);});
test('food/portion change resets saved label',async()=>{const h=setup();await h.run();h.ctx.selectedParts=()=>[{...part,servings:2}];h.ctx.resetMealSaveFeedback();assert.equal(h.nodes['fs-save-meal'].textContent,'식단 저장');assert.equal(h.nodes['fs-saved-meal-link'].hidden,true);assert.equal(h.nodes['fs-saved-meal-link'].href,undefined);});
test('unconfirmed prior request does not claim current composition was saved',async()=>{const h=setup();h.ctx.pendingSave={body:{date:'2027-04-01',plans:[]},signature:'old'};await h.run();assert.equal(h.nodes['fs-save-meal'].textContent,'저장 결과 확인');assert.match(h.nodes['fs-meal-save-feedback'].textContent,/현재 구성을 저장하려면/);});

test('first explicit save records plan notice and continues with the returned event', async () => {
 const h=setup(),calls=[];
 assert.equal(calls.length,0);
 h.ctx.api=async(path,body)=>{
  calls.push({path,body});
  if(path.endsWith('/consent')){
   if(!body)return {agreed:false,eventId:7,documentVersion:'dev-plan-20261104'};
   assert.equal(body.documentVersion,'dev-plan-20261104');
   assert.equal(body.expectedEventId,7);
   assert.equal(body.decision,'AGREED');
   return {agreed:true,eventId:8,documentVersion:'dev-plan-20261104'};
  }
  return {plans:[],revision:0};
 };
 await h.run();
 assert.equal(h.nodes['fs-save-meal'].textContent,'✓ 저장 완료');
 const writes=calls.filter(call=>call.body);
 assert.equal(writes.length,2);
 assert.equal(writes[1].body.consentEventId,8);
 assert.equal(writes[1].body.date,'2027-04-01');
 assert(writes.every(call=>call.path.startsWith('/api/me/health/plans')));
});

test('existing plan notice produces only the plan write',async()=>{
 const h=setup(),writes=[];
 h.ctx.api=async(path,body)=>{
  if(body)writes.push(path);
  return path.endsWith('/consent')?{agreed:true,eventId:2}:{plans:[],revision:0};
 };
 await h.run();
 assert.deepEqual(writes,['/api/me/health/plans']);
 assert.equal(h.nodes['fs-save-meal'].textContent,'✓ 저장 완료');
});

test('conflicting notice state leaves the composition unsaved for a deliberate retry',async()=>{
 const h=setup(),writes=[];
 h.ctx.api=async(path,body)=>{
  if(body){writes.push(path);throw Object.assign(Error('다른 화면에서 변경되었습니다.'),{status:409});}
  return {agreed:false,eventId:7,documentVersion:'dev-plan-20261104'};
 };
 await h.run();
 assert.deepEqual(writes,['/api/me/health/plans/consent']);
 assert.equal(h.nodes['fs-save-meal'].textContent,'다시 저장');
 assert.equal(h.ctx.pendingSave,null);
});

test('an account switch while reading the notice prevents its acceptance',async()=>{
 const h=setup(),writes=[];
 let currentAccount='member:1';
 h.ctx.accountKey=()=>currentAccount;
 h.ctx.api=async(path,body)=>{
  if(body)writes.push(path);
  currentAccount='member:2';
  return {agreed:false,eventId:null,documentVersion:'dev-plan-20261104'};
 };
 await h.run();
 assert.deepEqual(writes,[]);
 assert.equal(h.nodes['fs-save-meal'].textContent,'다시 저장');
});

test('uncertain notice response is reconciled on the next explicit save',async()=>{
 const h=setup();
 let agreed=false,noticeWrites=0,planWrites=0;
 h.ctx.api=async(path,body)=>{
  if(path.endsWith('/consent')){
   if(body){noticeWrites++;agreed=true;throw Error('응답 확인 실패');}
   return {agreed,eventId:agreed?8:7,documentVersion:'dev-plan-20261104'};
  }
  if(body)planWrites++;
  return {plans:[],revision:0};
 };
 await h.run();
 assert.equal(planWrites,0);
 await h.run();
 assert.equal(noticeWrites,1);
 assert.equal(planWrites,1);
 assert.equal(h.nodes['fs-save-meal'].textContent,'✓ 저장 완료');
});
