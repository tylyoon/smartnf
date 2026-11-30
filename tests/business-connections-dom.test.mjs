import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const existing=readFileSync(new URL('./business-dom.test.mjs',import.meta.url),'utf8');
const nodeSource=existing.slice(existing.indexOf('class Node'),existing.indexOf('const code='));
const formatting=readFileSync(new URL('../src/main/resources/static/js/business-format.js',import.meta.url),'utf8').replace(/^export /gm,'');
const code=readFileSync(new URL('../src/main/resources/static/js/business-connections.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function boot(){
 const ctx=vm.createContext({console});vm.runInContext(nodeSource+';globalThis.N=Node;',ctx);const Node=ctx.N;const nodes={},requests=[];const get=(id,tag='div')=>nodes[id]??=new Node(tag);
 for(const id of ['org','map-kind','map-local','approved-doc'])get(id,'select');get('map-kind').append(new Node('option','상품','sku'));
 const state={failed:false};
 Object.assign(ctx,{document:{getElementById:get,createElement:tag=>new Node(tag),querySelectorAll:tag=>Object.values(nodes).filter(n=>n.matches(tag))},
 Option:class extends Node{constructor(text,value){super('option',text,value);}},window:{addEventListener(){}},confirm:()=>true,
 accountKey:()=> 'member:2',sessionStorage:{getItem:()=>null,setItem(){}},crypto:{randomUUID:()=> 'fixed-id'},
 api:async(url,payload)=>{requests.push({url,payload});const action=url.split('/').pop();
  if(action==='organizations')return[{id:'BUYER',name:'급식소',role:'ADMIN'}];
  if(action==='dashboard')return{'상품':[{id:'SKU',name:'양송이',seller:'SELLER',sellerName:'농장',active:1,price:9000,pack:1000,unit:'g'}]};
  if(action==='list')return{documents:[{id:'DOC',name:'승인명세.txt',state:'APPROVED',version:3}]};
  if(action==='sharedDocuments')return{documents:[]};
  if(action==='status')return{readiness:{erp:{ready:false,message:'ERP 미연결'},mail:{ready:false,message:'메일함 미연결'},storage:'sqlite',delivery:'직접 배송 기록'},mappings:[],deliveries:[],mail:[]};
  if(action==='cartPreview')return{signature:'snapshot',amount:18000,approvalRequired:false,items:[{name:'양송이',packs:2,price:9000,shipping:0,amount:18000}],'안내':'상품별 배송비 포함'};
  if(action==='cartPlace'){if(state.failed)throw Error('응답 확인 필요');return{mode:'ORDERS',items:[{order:'ORDER1',sku:'SKU',amount:18000}],'안내':'발주 완료'};}
  return{saved:true};}
 });
 vm.runInContext(formatting+'\n'+code,ctx);for(let i=0;i<10;i++)await settle();return{get,requests,state};
}
test('integration readiness does not claim external success or expose provider payload',async()=>{
 const {get}=await boot();assert.match(get('connection-readiness').textContent,/추가 설정 필요/);assert.match(get('connection-readiness').textContent,/ERP 미연결/);assert.equal(get('cart-place').disabled,true);
});
test('cart uses preview signature and preserves retry identity until an acknowledged response',async()=>{
 const {get,requests,state}=await boot();const row=get('cart-lines').children[0];row.querySelector('[data-key=sku]').value='SKU';row.querySelector('[data-key=packs]').value='2';
 await get('cart-preview').onclick();assert.equal(get('cart-place').disabled,false);assert.match(get('cart-result').textContent,/18,000원/);
 get('cart-confirm').checked=true;state.failed=true;await get('cart-place').onclick();state.failed=false;await get('cart-place').onclick();
 const calls=requests.filter(r=>r.url.endsWith('/cartPlace'));assert.equal(calls.length,2);assert.equal(calls[0].payload.requestId,calls[1].payload.requestId);assert.equal(calls[0].payload.signature,'snapshot');assert.equal(get('cart-place').disabled,true);
 assert.match(get('cart-result').textContent,/다음: 판매자 승인 후/);
 const links=get('cart-result').querySelectorAll('a');assert.ok(links.some(a=>a.href.includes('payment?mode=combined&org=BUYER')));
 assert.equal(requests.some(r=>r.url.endsWith('/checkoutPrepare')||r.url.endsWith('/checkoutConfirm')),false);
});
test('cart edits invalidate the amount snapshot and ERP consent remains explicit',async()=>{
 const {get,requests}=await boot();await get('cart-preview').onclick();get('cart-lines').children[0].oninput();assert.equal(get('cart-place').disabled,true);
 get('approved-doc').value='DOC';get('erp-consent').checked=true;get('org-consent').checked=true;await get('enqueue-erp').onclick();const r=requests.find(r=>r.url.endsWith('/enqueueErp'));assert.equal(r.payload.version,3);assert.equal(r.payload.consent,true);assert.equal(r.payload.legacyAcknowledged,true);
});
test('camera fallback never requests permission on unsupported browsers',async()=>{
 const code=readFileSync(new URL('../src/main/resources/static/js/business-camera.js',import.meta.url),'utf8');const nodes={};const get=id=>nodes[id]??={};
 vm.runInNewContext(code,{document:{getElementById:get,addEventListener(){}},window:{addEventListener(){}},navigator:{}});await get('camera-start').onclick();assert.match(get('camera-status').textContent,/지원하지 않습니다/);
});
test('camera fills only an identifier and stops tracks after a successful scan',async()=>{
 const code=readFileSync(new URL('../src/main/resources/static/js/business-camera.js',import.meta.url),'utf8');const nodes={},handlers={};let stopped=0,focused=0,requested=0;
 const get=id=>nodes[id]??={};get('scan-video').play=async()=>{};get('scan-token').focus=()=>focused++;
 class Detector{static async getSupportedFormats(){return['code_128'];}async detect(){return[{rawValue:'  LOT-EXAMPLE  '}];}}
 const stream={getTracks:()=>[{stop(){stopped++;}}]};
 vm.runInNewContext(code,{document:{getElementById:get,addEventListener:(name,fn)=>handlers[name]=fn},window:{BarcodeDetector:Detector,addEventListener(){}},BarcodeDetector:Detector,navigator:{mediaDevices:{async getUserMedia(options){requested++;assert.equal(options.audio,false);return stream;}}},setTimeout});
 assert.equal(requested,0);await get('camera-start').onclick();await settle();assert.equal(get('scan-token').value,'LOT-EXAMPLE');assert.equal(stopped,1);assert.equal(focused,1);assert.equal(get('scan-video').srcObject,null);assert.match(get('camera-status').textContent,/조회 버튼/);
});
test('event stream is org-scoped and closes when the page is hidden',()=>{
 const code=readFileSync(new URL('../src/main/resources/static/js/business-events.js',import.meta.url),'utf8');const handlers={},opened=[],selector={value:'B-TEST'};let interval;
 class Source{constructor(url){opened.push(this);this.url=url;this.events={};}addEventListener(name,fn){this.events[name]=fn;}close(){this.closed=true;}}
 const document={hidden:false,querySelector:()=>null,getElementById:id=>id==='org'?selector:null,addEventListener:(name,fn)=>handlers[name]=fn};
 vm.runInNewContext(code,{document,window:{EventSource:Source,dispatchEvent(){},addEventListener(){}},EventSource:Source,setInterval:fn=>{interval=fn;return 1;},clearInterval(){},Event:class{}});
 assert.equal(opened[0].url,'/api/me/business-events?org=B-TEST');document.hidden=true;handlers.visibilitychange();assert.equal(opened[0].closed,true);document.hidden=false;handlers.visibilitychange();assert.equal(opened.length,2);selector.value='B-OTHER';interval();assert.equal(opened.at(-1).url,'/api/me/business-events?org=B-OTHER');
});

test('cart labels expose pack count and changing it updates quantity without submitting an order',async()=>{
 const {get,requests}=await boot();const row=get('cart-lines').children[0];assert.match(row.textContent,/발주 상품.*수량\(포장 수\)/);
 row.querySelector('[data-key=sku]').value='SKU';row.querySelector('[data-key=packs]').value='2';row.oninput();
 assert.match(row.textContent,/1포장 = 1,000g.*2포장 = 2,000g.*2kg/);assert.equal(requests.some(row=>row.url.endsWith('/cartPlace')),false);
 row.querySelector('[data-key=packs]').value='0';row.oninput();assert.match(row.textContent,/1 이상의 정수 포장 수/);assert.equal(get('cart-place').disabled,true);
});
