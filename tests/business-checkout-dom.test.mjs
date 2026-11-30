import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
 constructor(tag='div',text='',value=''){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this._text=text;this._value=value;this.disabled=false;this.checked=false;this.hidden=false;}
 append(...items){for(const x of items)if(x instanceof Node)this.children.push(x);else this._text+=String(x);}
 replaceChildren(...items){this.children=[];this._text='';this._value='';this.append(...items);}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join('');}set textContent(x){this._text=String(x);this.children=[];}
 get options(){return this.children.filter(x=>x.tagName==='OPTION');}
 get value(){return this._value|| (this.tagName==='SELECT'?this.options[0]?.value||'':'');}set value(x){this._value=String(x);}
 querySelectorAll(selector){return this.children.flatMap(x=>{const match=selector==='input[data-order]'?x.tagName==='INPUT'&&!!x.dataset.order:selector.split(',').includes(x.tagName.toLowerCase());return [...(match?[x]:[]),...x.querySelectorAll(selector)];});}
}
const source=readFileSync(new URL('../src/main/resources/static/js/business-checkout.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=()=>new Promise(r=>setImmediate(r));

async function boot({role='ADMIN',search='?mode=combined&org=B',plan=null}={}){
 const nodes={},sent=[],prompts=[],history=[],sdk=[];let seq=0;
 const get=id=>nodes[id]??=new Node(id.includes('-org')||id==='checkout-plan-order'?'select':'div');
 const pending={id:'C',orderId:'C',name:'감자',customerKey:'CUSTOMER',amount:2700,refunded:0,state:'PREPARED',configured:true,clientKey:'test_gck_fixture',items:[{ord:'O1',name:'감자',stage:'DEPOSIT',amount:2700,refunded:0}]};
 const data={orders:[{id:'O1',name:'감자',buyer:'B',seller:'S',state:'APPROVED',total:9000,shipping:1000,paid:0,plan,funding:null}],checkouts:[],alerts:[]};
 const fakeWidgets={async setAmount(x){sdk.push(['amount',x]);},async renderPaymentWindow(x){sdk.push(['window',x]);return{on(name,cb){fakeWidgets[name]=cb;},destroy(){}};},async requestPayment(x){sdk.push(['request',x]);}};
 const ctx={console,Date,Intl,JSON,Map,Set,URLSearchParams,crypto:{randomUUID:()=>String(++seq)},
  location:{search,pathname:'/preview/business/payment',origin:'https://example.test'},history:{replaceState(...x){history.push(x);}},
  sessionStorage:{getItem(){return null;},setItem(){}},accountKey:()=> 'member:12',
  document:{getElementById:get,createElement:tag=>new Node(tag),head:new Node('head')},
  window:{confirm(x){prompts.push(x);return true;},TossPayments(){return{widgets(){return fakeWidgets;}};}},
  Option:class extends Node{constructor(t,v){super('option',t,v);}},element:(tag,text,cls)=>new Node(tag,text||''),money:x=>x+'원',states:{},
  async api(path,body){const action=path.split('/').pop();sent.push({action,body});
   if(action==='organizations')return[{id:'B',name:'급식소',role}];
   if(action==='checkoutList')return data;
   if(action==='checkoutPreview')return{signature:'server-signature',amount:2700,items:[{order:'O1',name:'감자',stage:'DEPOSIT',amount:2700,total:9000,shipping:1000,remaining:6300}],policy:'서버 결제 규칙'};
   if(action==='checkoutPrepare'){data.checkouts=[pending];return pending;}
   if(action==='checkoutStatus')return pending;
   if(action==='checkoutConfirm'){pending.state='PAID';return pending;}
   return{};
  }};
 get('checkout-panel').append(...['checkout-org','checkout-plan-order','checkout-orders','checkout-plans','checkout-history','checkout-alerts','checkout-preview','checkout-prepare','checkout-agree','checkout-percent','checkout-deposit-due','checkout-balance-due','checkout-pay','checkout-sync','checkout-release','checkout-confirm','checkout-plan-submit'].map(get));
 vm.runInNewContext(source,ctx);await settle();await settle();
 return{get,nodes,sent,prompts,history,sdk,data,pending,fakeWidgets,ctx,run:s=>vm.runInNewContext(s,ctx)};
}

test('opening combined page reads data without creating any payment or refund',async()=>{
 const b=await boot();assert.equal(b.get('legacy-payment').hidden,true);assert.equal(b.get('checkout-panel').hidden,false);
 assert.deepEqual(b.sent.map(x=>x.action),['organizations','checkoutList']);assert.equal(b.get('checkout-prepare').disabled,true);
});
test('preview requires explicit agreement and preserves server amount and signature',async()=>{
 const b=await boot();const checkbox=b.get('checkout-orders').querySelectorAll('input[data-order]')[0];checkbox.checked=true;
 await b.get('checkout-preview').onclick();assert.match(b.get('checkout-preview-result').textContent,/2700원/);assert.equal(b.get('checkout-prepare').disabled,true);
 b.get('checkout-agree').checked=true;b.get('checkout-agree').onchange();assert.equal(b.get('checkout-prepare').disabled,false);
 await b.get('checkout-prepare').onclick();const p=b.sent.find(x=>x.action==='checkoutPrepare');assert.equal(p.body.signature,'server-signature');assert.equal(p.body.confirmed,true);assert.deepEqual(Array.from(p.body.orders),['O1']);assert.ok(p.body.requestId);
});
test('editing selection invalidates the acknowledged preview',async()=>{
 const b=await boot();const checkbox=b.get('checkout-orders').querySelectorAll('input[data-order]')[0];checkbox.checked=true;await b.get('checkout-preview').onclick();
 b.get('checkout-agree').checked=true;b.get('checkout-agree').onchange();checkbox.checked=false;checkbox.onchange();
 assert.equal(b.get('checkout-agree').checked,false);assert.equal(b.get('checkout-prepare').disabled,true);assert.equal(b.get('checkout-preview-result').textContent,'');
});
test('unaccepted installment terms require the buyer to consent before selection',async()=>{
 const b=await boot({plan:{revision:2,percent:30,total:9000,deposit_due:'2090-01-01',balance_due:'2090-01-02',accepted:0}});
 assert.equal(b.get('checkout-orders').querySelectorAll('input[data-order]')[0].disabled,true);
 const btn=b.get('checkout-plans').querySelectorAll('button')[0];await btn.onclick();const r=b.sent.find(x=>x.action==='planAccept');assert.equal(r.body.revision,2);assert.equal(r.body.confirmed,true);assert.match(b.prompts[0],/전액 환불/);
});
test('store role cannot start a charge or propose installment terms',async()=>{
 const b=await boot({role:'STORE'});assert.equal(b.get('checkout-preview').disabled,true);assert.equal(b.get('checkout-plan-submit').disabled,true);
});
test('PG checkout uses the server total and requests only the supported card route',async()=>{
 const b=await boot();b.get('checkout-orders').querySelectorAll('input[data-order]')[0].checked=true;await b.get('checkout-preview').onclick();b.get('checkout-agree').checked=true;await b.get('checkout-prepare').onclick();
 await b.get('checkout-pay').onclick();assert.equal(b.sdk[0][1].value,2700);
 await b.fakeWidgets.paymentRequest({paymentMethod:{method:'CARD'}});const r=b.sdk.find(x=>x[0]==='request')[1];assert.equal(r.orderId,'C');assert.match(r.successUrl,/mode=combined/);
 assert.equal(b.sent.some(x=>x.action==='checkoutConfirm'),false);
});
test('callback removes payment key from URL before confirming the stored checkout',async()=>{
 const b=await boot({search:'?mode=combined&org=B&orderId=C&paymentKey=private-result&amount=2700'});
 assert.equal(b.history.length,1);assert.doesNotMatch(b.history[0][2],/private-result|paymentKey/);
 const r=b.sent.find(x=>x.action==='checkoutConfirm');assert.equal(r.body.amount,'2700');assert.equal(r.body.paymentKey,'private-result');
 assert.equal(b.sent.some(x=>x.action==='checkoutPrepare'),false);
});
