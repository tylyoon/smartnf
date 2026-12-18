import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const existing=readFileSync(new URL('./business-dom.test.mjs',import.meta.url),'utf8');
const nodeSource=existing.slice(existing.indexOf('class Node'),existing.indexOf('const code='));
const formatting=readFileSync(new URL('../src/main/resources/static/js/business-format.js',import.meta.url),'utf8').replace(/^export /gm,'');
const code=readFileSync(new URL('../src/main/resources/static/js/business-workflows.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=()=>new Promise(r=>setImmediate(r));
async function boot(){
 const context=vm.createContext({console,setTimeout,clearTimeout});vm.runInContext(nodeSource+';globalThis.DOMNode=Node;',context);const Node=context.DOMNode;
 const nodes={},requests=[];const get=(id,tag='div')=>nodes[id]??=new Node(tag);
 get('org','select');get('workflow-action','select');get('workflow-form','form').append(get('workflow-fields'));
 const state={ingredients:[],work:{'구매 결재':[{id:'PR1',member:2,amount:18000,state:'PENDING'}]},dashboard:{'商品':[], '상품':[{id:'SKU',name:'양송이',seller:'SUPPLIER',active:1,price:9000}], '거래':[], '예약모집':[]}};
 Object.assign(context,{
 document:{getElementById:get,createElement:tag=>new Node(tag),querySelectorAll:tag=>Object.values(nodes).filter(n=>n.matches(tag))},
 Option:class extends Node{constructor(text,value){super('option',text,value);}},
 accountKey:()=> 'member:1',sessionStorage:{getItem:()=>null,setItem(){}},crypto:{randomUUID:()=> 'request-1'},
 window:{print(){}},location:{search:''},URLSearchParams,Uint8Array,Blob,URL,atob:s=>Buffer.from(s,'base64').toString('binary'),
 FormData:class{constructor(form){this.items=form.querySelectorAll('[name]').map(n=>[n.name,n.value]);}*[Symbol.iterator](){yield* this.items;}},
 api:async(url,payload)=>{requests.push({url,payload});const action=url.split('/').pop();if(action==='organizations')return[{id:'BUYER',name:'급식소',role:'ADMIN'}];if(action==='publicOrganizations')return[{id:'BUYER',name:'급식소'},{id:'SUPPLIER',name:'농장'}];if(action==='dashboard')return state.dashboard;if(action==='workflowDashboard')return state.work;if(url.startsWith('/api/me/business-meal-ingredients'))return{ingredients:state.ingredients,note:'상품·단위·1인량 확인'};if(action==='mealBatch')return{id:'MEAL1','소요량':[{name:'양송이',needed:1000,stock:0,shortage:1000,packs:1,amount:9000}]};if(action==='mealPurchases')return{'구매 요청':[{id:'PR2'}]};return{'처리':'완료'};}
 });
 vm.runInContext(formatting+'\n'+code,context);for(let i=0;i<6;i++)await settle();return{nodes,get,requests,state};
}
test('workflow screen exposes actual approval decisions and preserves server authority',async()=>{
 const {get,requests}=await boot();get('workflow-action').value='reviewPurchase';get('workflow-action').onchange();
 const fields=get('workflow-fields');fields.querySelector('[name=id]').value='PR1';fields.querySelector('[name=decision]').value='APPROVED';fields.querySelector('[name=reason]').value='예산 확인';
 get('workflow-form').onsubmit({preventDefault(){},target:get('workflow-form')});for(let i=0;i<6;i++)await settle();
 const request=requests.find(r=>r.url.endsWith('/reviewPurchase'));assert.equal(request.payload.id,'PR1');assert.equal(request.payload.decision,'APPROVED');assert.equal(request.payload._siteAdmin,undefined);
});
test('personal ingredients require consent and meal edits invalidate the prior purchase calculation',async()=>{
 const {get,requests}=await boot();get('meal-day').value='2099-01-01';await get('meal-load').onclick();assert.equal(requests.some(r=>r.url.includes('business-meal-ingredients')),false);
 get('meal-consent').checked=true;await get('meal-load').onclick();assert.ok(requests.some(r=>r.url.includes('consent=true')));
 get('meal-add').onclick();const row=get('meal-rows').children[0];row.querySelector('[data-key=sku]').value='SKU';row.querySelector('[data-key=perPerson]').value='100';get('meal-people').value='10';await get('meal-calculate').onclick();assert.equal(get('meal-purchase').disabled,false);
 get('meal-people').oninput();assert.equal(get('meal-purchase').disabled,true);
});

test('the work queue shows scoped tasks and links to existing forms without writing',async()=>{
 const {get,state,requests}=await boot();
 state.dashboard.거래=[
  {id:'SELL1',seller:'BUYER',buyer:'SUPPLIER',name:'판매 양송이',state:'REQUESTED'},
  {id:'BUY1',seller:'SUPPLIER',buyer:'BUYER',name:'입고 우유',state:'SHIPPED'},
  {id:'BILL1',seller:'SUPPLIER',buyer:'BUYER',name:'검수 사과',state:'RECEIVED',received:4,billed:4},
  {id:'RET1',seller:'BUYER',buyer:'SUPPLIER',name:'반품 감자',state:'RECEIVED'},
  {id:'BLOCK',seller:'BUYER',buyer:'SUPPLIER',name:'협의 중 주문',state:'REQUESTED'}
 ];
 state.dashboard.출고=[{ord:'BUY1',qty:10,received:2}];
 state.dashboard.변경요청=[
  {id:'C1',ord:'RET1',state:'OPEN',kind:'RETURN'},
  {id:'C2',ord:'BLOCK',state:'OPEN',kind:'CANCEL'}
 ];
 await get('refresh-workflows').onclick();
 const list=get('work-queue-list');
 assert.match(list.textContent,/판매 승인 대기/);
 assert.match(list.textContent,/입고 검수 대기/);
 assert.match(list.textContent,/정산 기록 대기/);
 assert.match(list.textContent,/구매 결재 1건/);
 assert.doesNotMatch(list.textContent,/협의 중 주문 · 판매 승인 대기/);
 const links=list.querySelectorAll('a').map(a=>a.href);
 assert.ok(links.some(href=>href.includes('/purchase?org=BUYER&action=receive&order=BUY1')));
 assert.ok(links.some(href=>href.includes('/jobs?org=BUYER&action=settle&order=BILL1')));
 assert.ok(links.some(href=>href.includes('/orders?org=BUYER&action=resolveClaim&order=RET1&record=C1')));
 assert.ok(requests.every(request=>/\/(organizations|publicOrganizations|dashboard|workflowDashboard)$/.test(request.url)));
});
