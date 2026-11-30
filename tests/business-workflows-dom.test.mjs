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
 window:{print(){}},Uint8Array,Blob,URL,atob:s=>Buffer.from(s,'base64').toString('binary'),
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
