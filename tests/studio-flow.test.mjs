import fs from 'node:fs';import assert from 'node:assert/strict';import vm from 'node:vm';
const root=new URL('../src/main/resources/',import.meta.url),source=fs.readFileSync(new URL('static/js/meal-studio.js',root),'utf8');
const mod=async n=>import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(new URL('static/js/'+n,root),'utf8')).toString('base64'));
const operations=await mod('period-operations.js');
class N{constructor(tag,text,cls){Object.assign(this,{tag,textContent:text||'',className:cls||'',children:[],dataset:{},style:{},hidden:false,events:{},classList:{remove(){}}});}append(...x){this.children.push(...x);}replaceChildren(...x){this.children=x;this.textContent='';}setAttribute(k,v){this[k]=v;}addEventListener(k,f){this.events[k]=f;}}
const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,new N('div'));return nodes.get(id);},element=(...x)=>new N(...x),button=(text,fn)=>{const n=element('button',text);n.events.click=fn;return n;},parts=[{name:'두부',servings:1,ingredients:[{foodId:'f',text:'두부',grams:100}]}];
const period=[{date:'2026-11-15',meal:'breakfast',custom:structuredClone(parts)},{date:'2026-11-15',meal:'dinner',custom:structuredClone(parts)}];let changed=0;
const ctx={view:'week',renderMonthNavigation(){},displayedSlots:()=>period,...operations,mountShoppingSave(){},console,Map,Set,Number,Date,JSON,crypto:globalThis.crypto,element,button,$,period,labels:{breakfast:'아침',lunch:'점심',dinner:'저녁'},catalog:new Map([['f',{name:'두부'}]]),nutrients:{energy:{}},slotName:s=>s.custom[0].name,partsForSlot:s=>s.excluded?[]:s.custom,allIngredients:p=>p.flatMap(x=>x.ingredients),estimate:()=>({values:{energy:80},coverage:{energy:1},aiCoverage:{},total:1}),readPeriodCriteria:()=>({}),assessNutrients:()=>[],format:String,formatQuantity:String,renderPeriodSummary(){},markChanged(){changed++;},editSlot(){},addDays:(s,n)=>{const d=new Date(s);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}};
vm.createContext(ctx);$('fs-shopping').hidden=true;
vm.runInContext(source.slice(source.indexOf('function renderCalendar()'),source.indexOf('async function buildPeriod()'))+source.slice(source.indexOf('const shoppingSelected='),source.indexOf("$('fs-shopping-toggle').addEventListener"))+';this.renderCalendar=renderCalendar;this.renderShopping=renderShopping;',ctx);
ctx.renderCalendar();const row=$('fs-calendar').children[0];assert.equal(row.children.length,4);assert.equal(row.children[0].className,'fs-date-card');assert.equal(row.children[1].children[0].textContent,'아침 · 내 한 끼');assert.match(row.children[2].children[0].textContent,/점심 · 구성 안 함/);
row.children[1].children.find(n=>n.className==='fs-slot-actions').children[1].events.click();assert(period[0].excluded);assert.equal(changed,1);assert.equal(ctx.partsForSlot(period[0]).length,0);$('fs-calendar').children[0].children[1].children.find(n=>n.tag==='button').events.click();assert.equal(period[0].excluded,false);
function descendants(n){return [n,...n.children.flatMap(descendants)];}
period[0].custom.push({name:'백미밥',servings:1,ingredients:[{foodId:'rice',text:'쌀',grams:75}]});ctx.catalog.set('rice',{name:'쌀'});
ctx.renderShopping();assert(descendants($('fs-shopping')).some(n=>/쌀 · 75g/.test(n.textContent)),'shopping includes the added staple');const columns=$('fs-shopping').children[1],left=columns.children[0],basket=columns.children[1].children[1],check=descendants(left).find(n=>n.tag==='input');check.checked=true;check.events.change();assert(descendants(basket).some(n=>/두부 · 200g/.test(n.textContent)));assert(descendants(left).some(n=>n.tag==='h5'&&/콩류/.test(n.textContent)));check.checked=false;check.events.change();assert.match(basket.children[0].textContent,/선택하세요/);
// Execute the actual async save handler against a stateful API. No Spring server is simulated as real.
const saveSource=source.slice(source.indexOf('async function saveSlots('),source.indexOf('function checkedSelectedParts()'));
function saveContext({failDate,verifyWrong=false,initial=[]}={}){const store=new Map(),requests=[],statuses=[];let completionCalls=0;const c={...operations,window:{SmartNFActionConfirm:async()=>true},labels:{breakfast:"아침",lunch:"점심",dinner:"저녁"},console,JSON,Map,Set,Number,crypto:globalThis.crypto,Date,sessionStorage:{setItem(k,v){store.set(k,v);},removeItem(k){store.delete(k);}},saving:false,building:false,pendingSave:null,catalogReady:true,revision:1,catalog:new Map([['f',{}],['rice',{}]]),nutritionItems:()=>[],normalizeName:String,refreshLibraryEditors(){},persistStudio(){},lockSave(){},showSaveProblem(e){throw e;},rememberPending(){},savedSignatures:new Set(),accountKey:()=> 'member:1',view:'week',period:[],element,button,savedPlanLink:d=>element('a',d),toPlan:(slot,parts)=>({type:'CHOICE',items:[],simulation:{meal:slot.meal,dishes:parts.map(p=>({name:p.name,servings:1,ingredients:p.ingredients.map(i=>({foodId:i.foodId,grams:i.grams}))}))}}),planInput:p=>p.simulation?{...p,simulation:p.simulation.input}:p,completeNutrition:async()=>{completionCalls++;return {};},renderCalendar(){},changed:true,
 api:async(url,body)=>{requests.push({url,body});if(url.endsWith('/consent'))return {agreed:true,eventId:1};if(url.includes('/day?')){const date=url.split('date=')[1],saved=store.get(date);if(verifyWrong&&saved)return {date,revision:1,plans:[]};return {date,revision:saved?1:0,plans:saved||structuredClone(initial)};}if(body.date===failDate){const e=Error('시험 오류');e.status=400;throw e;}store.set(body.date,url.endsWith('/delete')?[]:body.plans.map(p=>p.simulation?{...p,simulation:{input:p.simulation}}:p));return {};}};
 vm.createContext(c);vm.runInContext(saveSource+';this.saveSlots=saveSlots;',c);return {c,requests,store,get completionCalls(){return completionCalls;}};}
const comboParts=[...structuredClone(parts),{name:'백미밥',servings:1,ingredients:[{foodId:'rice',text:'쌀',grams:75}]}];
const slots=[{slot:{date:'2026-11-15',meal:'breakfast'},parts:structuredClone(comboParts)},{slot:{date:'2026-11-16',meal:'dinner'},parts:structuredClone(parts)}];
let t=saveContext(),status=element('p');await t.c.saveSlots(slots,status);assert.equal(t.requests.filter(r=>r.url.includes('/day?')).length,4,'each date read before save and verified after save');assert.equal(t.store.get('2026-11-15').length,1);assert.equal(t.store.get('2026-11-15')[0].simulation.input.dishes.length,2,'save keeps every dish in a combination');assert.equal(t.store.get('2026-11-15')[0].simulation.input.dishes[1].ingredients[0].grams,75);assert.match(status.children[0].textContent,/2일/);assert.equal(t.c.pendingSave,null);assert.equal(t.c.saving,false);assert([...t.store.keys()].some(k=>k.includes('nutrition-auto-consent')));
t=saveContext({failDate:'2026-11-16'});status=element('p');await t.c.saveSlots(slots,status);assert.match(status.textContent,/1일 저장 완료/);assert.equal(t.store.get('2026-11-15').length,1);assert.equal(t.c.pendingSave,null);
t=saveContext({verifyWrong:true});status=element('p');await t.c.saveSlots(slots,status);assert.match(status.textContent,/일치하지/);assert(t.c.pendingSave,'uncertain saved outcome retains same idempotency key');
t=saveContext({initial:[{type:'CHOICE',simulation:{input:{meal:'breakfast',dishes:[]}}}]});status=element('p');await t.c.saveSlots([{slot:{date:'2026-11-15',meal:'breakfast',excluded:true},parts:[]}],status);assert(t.requests.some(r=>r.url.endsWith('/delete')));assert.equal(t.store.get('2026-11-15').length,0);
// IDs used in JS must exist in the shipped template, including new checkbox/target fields.
const html=fs.readFileSync(new URL('templates/preview/recipes/simulator.html',root),'utf8'),ids=new Set([...html.matchAll(/id="([^"]+)"/g)].map(m=>m[1]));for(const m of source.matchAll(/\$\('([^']+)'\)/g))assert(ids.has(m[1]),'Missing ID '+m[1]);
console.log('PASS actual calendar exclusion/restore and shopping checkbox events; actual save handler multi-day roundtrip, partial failure, uncertain retry and excluded-day deletion; shipped DOM IDs');

const planSource=fs.readFileSync(new URL('static/js/simulator-plan-data.js',root),'utf8');
const planModule=await import('data:text/javascript;base64,'+Buffer.from(planSource.replace(/^import .*;\n/, '')).toString('base64'));
const datedSlot={date:'2026-12-04',meal:'lunch'};
const selected=[{name:'두부',servings:2.5,ingredients:[{foodId:'f',grams:250}]}];
const oldPlan={type:'CHOICE',items:[],simulation:{input:planModule.toSimulationPlan({...datedSlot,meal:'dinner'},parts).simulation}};
t=saveContext({initial:[oldPlan]});
t.c.URLSearchParams=URLSearchParams;
t.c.labels={lunch:"점심"};
t.c.toPlan=planModule.toSimulationPlan;
vm.runInContext(source.slice(source.indexOf('function savedPlanLink('), source.indexOf('async function saveSlots(')),t.c);
status=element('p');
await t.c.saveSlots([{slot:datedSlot,parts:selected}],status);
const savedPlans=t.store.get(datedSlot.date);
assert.equal(savedPlans[0].simulation.input.meal,'dinner');
assert.equal(savedPlans[1].simulation.input.meal,'lunch');
assert.equal(savedPlans[1].simulation.input.dishes[0].servings,2.5);
assert.equal(savedPlans[1].simulation.input.dishes[0].ingredients[0].grams,250);
assert.equal(status.children[1].href,'/mypage/plans?date=2026-12-04&meal=lunch');
