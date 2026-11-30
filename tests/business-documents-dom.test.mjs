import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const original=readFileSync(new URL('./business-dom.test.mjs',import.meta.url),'utf8');
const nodesSource=original.slice(original.indexOf('class Node'),original.indexOf('const code='));
const formatSource=readFileSync(new URL('../src/main/resources/static/js/business-format.js',import.meta.url),'utf8');
const formatting=formatSource.slice(formatSource.indexOf('export const element'),formatSource.indexOf('export function table')).replace(/^export /gm,'');
const code=readFileSync(new URL('../src/main/resources/static/js/business-documents.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=()=>new Promise(r=>setImmediate(r));
async function boot(options={}){
 const context=vm.createContext({console,structuredClone,Blob,URL,URLSearchParams,location:{search:options.search||''},atob});vm.runInContext(nodesSource+';globalThis.DOMNode=Node;',context);const Node=context.DOMNode;
 Node.prototype.focus=function(){if(!this.disabled){this.focused=true;this.onfocus?.();}};
 const nodes={},requests=[],timers=new Map();let sequence=0;
 const get=(id,tag='div')=>nodes[id]??=new Node(tag);
 for(const id of ['documents','history','alert-org'])get(id,'select');get('alert-org').append(new Node('option','급식소','ORG'));
 const fixture={id:'DOC',name:'invoice.txt',state:'REVIEW',version:1,source:'거래처 품목 수량\n농장 <script>물품</script> 2',sourceLines:[{number:1,page:1,text:'거래처 품목 수량'},{number:2,page:1,text:'농장 <script>물품</script> 2'}],rows:[{rowKey:'ROW',supplier:'농장',item:'<script>물품</script>',sku:'SKU',qty:'2',quantityUnit:'pack',unitPrice:'9000',tax:'0',total:'18000',line:'2'}],quality:[{warnings:['원문 확인 필요']}],note:'검수',metrics:'지표',history:[{version:1,action:'EXTRACTED'}],extraction:{state:'DONE',stage:'검수 대기',attempt:1,lease:0,updated:1},input:{run:null,lines:[]}};
 const state={document:fixture,approvalError:null,failSave:false,now:Date.now(),...options};
 Object.assign(context,{
 document:{getElementById:get,createElement:tag=>new Node(tag),hidden:false},AbortSignal,Date:class extends Date{static now(){return state.now;}},
 Option:class extends Node{constructor(text,value){super('option',text,value);}},
 setTimeout:fn=>{timers.set(++sequence,fn);return sequence;},clearTimeout:id=>timers.delete(id),
 window:{addEventListener(){}},confirm:message=>state.confirm?state.confirm(message):true,crypto:{randomUUID:()=> 'row-test'},
 api:async(url,body,signal)=>{const action=url.split('/').pop();requests.push({action,body,signal});if(action==='health'){if(state.healthError)throw state.healthError;return state.healthPayload||{ocr:{ready:false,message:'한국어 언어팩 설치 필요',missing:['kor']},pdf:{text:true,scan:true},ai:{configured:false,message:'모델 설정 필요'},jobsEnabled:true};}if(action==='dashboard'){if(state.catalogError)throw state.catalogError;return{'상품':state.catalog||[{id:'SKU',name:'<script>물품</script>',sellerName:'농장',pack:1000,unit:'g'}]};}if(action==='saveDraft'){if(state.draftGate)await state.draftGate();if(state.failDraft)return {error:'자동 저장 연결 실패'};state.document.draft={revision:(state.document.draft?.revision||0)+1,rows:structuredClone(body.rows),org:body.org};return {id:'DOC',draftRevision:state.document.draft.revision,quality:state.draftQuality};}if(action==='save'&&!state.failSave){state.document.rows=structuredClone(body.rows);state.document.version++;return{id:'DOC'};}if(action==='list'){if(state.listError)throw state.listError;return{documents:[{id:'DOC',name:'invoice.txt',state:state.listState||state.document.state,version:state.document.version}]};}if(action==='probe'){if(state.probeError)throw state.probeError;return state.probeResult||{ready:true,message:'테스트 응답 확인'};}if(action==='documentMap')return state.mapping||{'품목 제안':[]};if(action==='preview')return state.preview||{content:'aW1hZ2U=',mime:'image/png',name:'invoice.pdf',page:body.page,pages:2};if(action==='get')return JSON.parse(JSON.stringify(state.document));if(action==='approve'&&state.approvalError)return{error:state.approvalError};if(action==='save'&&state.failSave)return{error:'최신 검수본을 다시 열어 주세요.'};return{id:'DOC'};}
 });
 vm.runInContext(formatting+'\n'+code,context);for(let i=0;i<6;i++)await settle();return{get,requests,timers,state,Node,run:source=>vm.runInContext(source,context)};
}
test('document environment shows missing language and explicitly identifies mock destination',async()=>{
 const {get}=await boot();assert.match(get('environment').textContent,/kor/);assert.match(get('environment').textContent,/실제 ERP 미연결/);assert.equal(get('send').disabled,true);assert.equal(get('approve').disabled,false);
});
test('environment authentication failure appears beside the check button and retry recovers',async()=>{
 const {get,state,requests}=await boot({healthError:Object.assign(Error('redirect to login'),{status:401})});
 assert.match(get('environment').textContent,/환경 점검 실패.*다시 로그인/);assert.doesNotMatch(get('environment').textContent,/확인하고 있습니다/);
 assert.equal(get('check-environment').disabled,false);state.healthError=null;await get('check-environment').onclick();
 assert.match(get('environment').textContent,/누락: kor/);assert.equal(get('check-environment').disabled,false);assert.ok(requests.find(r=>r.action==='health').signal instanceof AbortSignal);
});
test('environment timeout and worker errors do not leave a loading placeholder',async()=>{
 for(const error of [Object.assign(Error('timeout'),{name:'TimeoutError'}),Object.assign(Error('worker'),{status:503})]){
  const {get}=await boot({healthError:error});assert.match(get('environment').textContent,/환경 점검 실패/);assert.doesNotMatch(get('environment').textContent,/확인하고 있습니다/);assert.equal(get('check-environment').disabled,false);
 }
 const redirected=await boot({healthError:Object.assign(Error('로그인·저장 동의를 확인하고 화면을 다시 열어 주세요.'),{status:200})});assert.match(redirected.get('environment').textContent,/다시 로그인/);
});
test('malformed readiness responses fail visibly and do not erase a document',async()=>{
 const {get}=await boot({healthPayload:{ocr:{},pdf:{},ai:{}}});assert.match(get('environment').textContent,/환경 점검 실패.*응답/);assert.equal(get('lines').children[0].querySelector('[data-key=qty]').value,'2');
});
test('a failed inbox list does not prevent readiness rendering',async()=>{
 const {get}=await boot({listError:Error('목록 조회 실패')});assert.match(get('environment').textContent,/실제 ERP 미연결/);assert.match(get('message').textContent,/목록 조회 실패/);
});
test('AI probe replaces its prior result and exposes authentication errors locally',async()=>{
 const {get,state}=await boot();state.probeResult={ready:false,code:'AI_TIMEOUT',message:'시간 초과'};await get('probe-ai').onclick();
 assert.match(get('ai-connection-status').textContent,/AI_TIMEOUT/);state.probeResult={ready:true,message:'연결 성공'};await get('probe-ai').onclick();
 assert.match(get('ai-connection-status').textContent,/연결 확인 완료/);assert.doesNotMatch(get('ai-connection-status').textContent,/AI_TIMEOUT/);
 state.probeError=Object.assign(Error('login'),{status:403});await get('probe-ai').onclick();assert.match(get('ai-connection-status').textContent,/다시 로그인/);state.now+=31000;await get('check-environment').onclick();assert.equal(get('probe-ai').disabled,false);assert.match(get('environment').textContent,/OCR/);
});
test('fast AI checks visibly count down and become available after the gate expires',async()=>{
 const {get,state,timers}=await boot();await get('probe-ai').onclick();assert.equal(get('probe-ai').disabled,true);assert.match(get('probe-ai').textContent,/30초/);state.now+=31000;[...timers.values()].find(fn=>fn.name==='countdown')();assert.equal(get('probe-ai').disabled,false);
});
test('manual supplier mapping preserves the original supplier price and quantity',async()=>{
 const {get,state}=await boot();state.mapping={'품목 제안':[{index:1,reason:'업체 대조 필요',candidates:[{id:'MATCH',name:'양송이',supplier:'등록 농장',supplierMatches:false,pack:1000,unit:'g'}]}]};await get('map-sku').onclick();const row=get('lines').children[0];row.querySelector('[data-candidates]').querySelector('button').onclick();assert.equal(row.querySelector('[data-key=supplier]').value,'농장');assert.equal(row.querySelector('[data-key=mappedSupplier]').value,'등록 농장');assert.equal(row.querySelector('[data-key=unitPrice]').value,'9000');assert.equal(row.querySelector('[data-key=qty]').value,'2');
});
test('independent startup watchdog reveals a missing module and leaves a ready screen alone',()=>{
 const startup=readFileSync(new URL('../src/main/resources/static/js/business-document-start.js',import.meta.url),'utf8');
 for(const ready of [false,true]){
  const environment={dataset:ready?{screenReady:'true'}:{},textContent:'현재 상태'},buttons={};let callback;
  vm.runInNewContext(startup,{document:{getElementById:id=>id==='environment'?environment:buttons[id]??={}},setTimeout:fn=>{callback=fn;}});callback();
  assert.equal(environment.textContent==='현재 상태',ready);if(!ready){assert.match(environment.textContent,/화면 기능을 불러오지 못했습니다/);assert.equal(buttons['check-environment'].disabled,true);}
 }
 const template=readFileSync(new URL('../src/main/resources/templates/preview/business/documents.html',import.meta.url),'utf8');assert.match(template,/business-document-start.js\?v=\d+/);assert.match(template,/business-documents.js\?v=\d+/);
});
test('field focus locates source evidence without treating source text as HTML',async()=>{
 const {get}=await boot();const row=get('lines').children[0];row.querySelector('[data-key=item]').onfocus();assert.match(get('evidence-status').textContent,/원문 2행/);assert.match(get('source').textContent,/<script>물품<\/script>/);assert.equal(get('source').querySelector('script'),null);
});
test('polling does not erase unsaved edits and reports a concurrent version change',async()=>{
 const {get,state,timers}=await boot();const input=get('lines').children[0].querySelector('[data-key=qty]');input.value='3';input.oninput();state.document.version=2;
 await [...timers.values()].find(fn=>fn.name==='poll')();for(let i=0;i<3;i++)await settle();assert.equal(get('lines').children[0].querySelector('[data-key=qty]').value,'3');assert.match(get('job-status').textContent,/버전이 변경/);
});
test('approval sends exact displayed revision, selected organization and explicit review acknowledgement',async()=>{
 const {get,requests,state}=await boot();state.approvalError='포장 환산을 확인하세요.';get('acknowledged').checked=true;await get('approve').onclick();
 const request=requests.find(r=>r.action==='approve');assert.equal(request.body.version,1);assert.equal(request.body.org,'ORG');assert.equal(request.body.acknowledged,true);assert.equal(request.body.rows[0].quantityUnit,'pack');assert.equal(request.body._reviewContract,undefined);assert.match(get('message').textContent,/포장 환산/);assert.equal(get('lines').children[0].querySelector('[data-key=qty]').value,'2');
});
test('failed save preserves the draft and clears acknowledgement when an amount changes',async()=>{
 const {get,state,requests}=await boot();get('acknowledged').checked=true;const input=get('lines').children[0].querySelector('[data-key=total]');input.value='1';input.oninput();assert.equal(get('acknowledged').checked,false);state.failSave=true;await get('save').onclick();assert.equal(get('lines').children[0].querySelector('[data-key=total]').value,'1');assert.match(get('message').textContent,/최신 검수본/);state.failDraft=true;input.oninput();await get('retry-extraction').onclick();assert.match(get('message').textContent,/자동 저장 연결 실패/);assert.equal(requests.some(r=>r.action==='retryExtraction'),false);assert.equal(input.value,'1');
});
test('an approved document disables mutation but exposes verified row progress and retry',async()=>{
 const {get,state,timers}=await boot();state.document.state='APPROVED';state.document.version=2;state.document.input={run:{state:'PARTIAL',error:'재조회 불일치'},lines:[{record:'DOC-2-1',line_no:1,state:'VERIFIED',attempts:1},{record:'DOC-2-2',line_no:2,state:'FAILED',attempts:1,error:'READBACK_FAILED'}]};
 await [...timers.values()].find(fn=>fn.name==='poll')();for(let i=0;i<3;i++)await settle();assert.equal(get('approve').disabled,true);assert.equal(get('save').disabled,true);assert.equal(get('send').disabled,false);assert.equal(get('delivery').hidden,false);assert.match(get('delivery-status').textContent,/1\/2행/);assert.match(get('delivery-lines').textContent,/READBACK_FAILED/);
});

test('inbox label catches up with extraction without changing the selected document',async()=>{
 const {get,state,timers}=await boot({listState:'EXTRACTING'});
 assert.match(get('documents').selectedOptions[0].textContent,/검수 필요/);assert.doesNotMatch(get('documents').selectedOptions[0].textContent,/추출 작업 중/);
 state.document.state='APPROVED';state.document.version=2;
 await [...timers.values()].find(fn=>fn.name==='poll')();await settle();await settle();assert.equal(get('documents').value,'DOC');assert.match(get('documents').selectedOptions[0].textContent,/승인 완료.*v2/);
});
test('SKU name mismatch is counted and stays visible while a draft is edited',async()=>{
 const {get,state,timers}=await boot({catalog:[{id:'SKU',name:'양송이 1kg'}]});
 assert.match(get('quality-summary').textContent,/1\/1건/);assert.match(get('lines').children[0].textContent,/등록 상품명 불일치.*양송이 1kg/);
 const input=get('lines').children[0].querySelector('[data-key=item]');input.value='양송이 119';input.oninput();
 assert.equal(get('map-sku').disabled,false);assert.match(get('map-help').textContent,/자동으로/);
 state.document.version=2;await [...timers.values()].find(fn=>fn.name==='poll')();await settle();assert.equal(input.value,'양송이 119');assert.match(get('quality-summary').textContent,/1\/1건/);
});
test('editing leaves mapping available and proposals use displayed values without a checkpoint',async()=>{
 const {get,requests}=await boot();const input=get('lines').children[0].querySelector('[data-key=item]');input.value='수정 품목';input.oninput();assert.equal(get('map-sku').disabled,false);await get('map-sku').onclick();assert.equal(requests.find(r=>r.action==='documentMap').body.rows[0].item,'수정 품목');
 await get('save').onclick();assert.equal(get('map-sku').disabled,false);assert.doesNotMatch(get('map-help').textContent,/수정한 내용이 있습니다/);
 assert.equal(requests.find(row=>row.action==='save').body.rows[0].item,'수정 품목');assert.equal(get('lines').children[0].querySelector('[data-key=item]').value,'수정 품목');
});
test('a candidate changes the reviewed name only after explicit confirmation and preserves source and amounts',async()=>{
 for(const accept of [true,false]){
  const {get,state}=await boot({confirm:()=>accept});state.mapping={'품목 제안':[{index:1,candidates:[{id:'SKU',name:'양송이 1kg',supplier:'농장',supplierMatches:true,pack:1000,unit:'g'}]}]};
  const before=get('source').textContent;await get('map-sku').onclick();const row=get('lines').children[0];row.querySelector('[data-candidates]').querySelector('button').onclick();
  assert.equal(row.querySelector('[data-key=item]').value,accept?'양송이 1kg':'<script>물품</script>');assert.equal(get('source').textContent,before);assert.equal(row.querySelector('[data-key=qty]').value,'2');assert.equal(row.querySelector('[data-key=total]').value,'18000');assert.equal(get('acknowledged').checked,false);
 }
});
test('catalog failure reports an unverified product rather than zero review items',async()=>{
 const {get}=await boot({catalogError:Error('상품 목록 연결 실패')});assert.match(get('quality-summary').textContent,/1\/1건/);assert.match(get('lines').children[0].textContent,/등록 상품 확인 필요.*상품 목록 연결 실패/);
});

test('changing the company clears approval acknowledgement and compares against its own catalog',async()=>{
 const {get,state,Node}=await boot();get('alert-org').append(new Node('option','다른 업체','ORG2'));get('acknowledged').checked=true;
 state.catalog=[{id:'SKU',name:'다른 등록 상품'}];get('alert-org').value='ORG2';await get('alert-org').events.change();
 assert.equal(get('acknowledged').checked,false);assert.match(get('lines').children[0].textContent,/등록 상품명 불일치.*다른 등록 상품/);
});

test('draft autosave is durable without creating a manual version and approval flushes it first',async()=>{
 const {get,state,requests,run}=await boot();const input=get('lines').children[0].querySelector('[data-key=qty]');input.value='3';input.oninput();
 await run('flushDraft()');assert.equal(state.document.version,1);assert.equal(state.document.draft.rows[0].qty,'3');assert.match(get('autosave-status').textContent,/자동 저장됨/);
 input.value='4';input.oninput();get('acknowledged').checked=true;state.approvalError='확인 대기';await get('approve').onclick();
 const approval=requests.find(r=>r.action==='approve');assert.equal(approval.body.rows[0].qty,'4');assert.equal(approval.body.draftRevision,2);assert.equal(approval.body.acknowledged,true);assert.equal(requests.some(r=>r.action==='save'),false);
});
test('autosave failure keeps visible values and blocks approval with a nearby error',async()=>{
 const {get,state,requests}=await boot();const input=get('lines').children[0].querySelector('[data-key=item]');input.value='양송이 1kg';input.oninput();state.failDraft=true;get('acknowledged').checked=true;await get('approve').onclick();
 assert.equal(input.value,'양송이 1kg');assert.equal(requests.some(r=>r.action==='approve'),false);assert.match(get('review-status').textContent,/자동 저장 연결 실패/);assert.match(get('autosave-status').textContent,/실패/);
});
test('reopening restores the durable draft and its revision',async()=>{
 const {get,state,run}=await boot();const input=get('lines').children[0].querySelector('[data-key=item]');input.value='양송이 1kg';input.oninput();await run('flushDraft()');await run("open('DOC')");
 assert.equal(get('lines').children[0].querySelector('[data-key=item]').value,'양송이 1kg');assert.match(get('autosave-status').textContent,/이어서 검수/);
});
test('only a server-confirmed unique exact candidate can auto-link and no amount is changed',async()=>{
 const {get,state,requests,run}=await boot();const row=get('lines').children[0];row.querySelector('[data-key=sku]').value='';state.mapping={'품목 제안':[{index:1,autoLink:'MATCH',candidates:[{id:'MATCH',name:'<script>물품</script>',supplier:'농장',supplierMatches:true,active:true,pack:1000,unit:'g'}]}]};
 await run('proposeProducts()');assert.equal(row.querySelector('[data-key=sku]').value,'MATCH');assert.equal(row.querySelector('[data-key=qty]').value,'2');assert.equal(row.querySelector('[data-key=unitPrice]').value,'9000');assert.equal(get('acknowledged').checked,false);assert.equal(requests.some(r=>r.action==='approve'),false);
});
test('late proposal cannot overwrite an edit made while candidates are loading',async()=>{
 const {get,state,run}=await boot();let release;state.mapping=new Promise(resolve=>release=resolve);const pending=run('proposeProducts()');const input=get('lines').children[0].querySelector('[data-key=item]');input.value='새 품목';input.oninput();release({'품목 제안':[{index:1,autoLink:'LATE',candidates:[{id:'LATE'}]}]});await pending;
 assert.equal(input.value,'새 품목');assert.equal(get('lines').children[0].querySelector('[data-key=sku]').value,'SKU');
});
test('original image preview uses authenticated page requests and controlled blob URLs',async()=>{
 const {get,state,run,requests}=await boot();state.document.name='invoice.pdf';await run("open('DOC')");await settle();
 assert.equal(get('original-preview').hidden,false);assert.match(get('preview-image').src,/^blob:/);assert.match(get('preview-status').textContent,/1\/2페이지/);await get('preview-next').onclick();assert.equal(requests.filter(r=>r.action==='preview').at(-1).body.page,2);assert.match(get('preview-status').textContent,/2\/2페이지/);
});
test('preview failure appears locally without erasing the review',async()=>{
 const {get,state,run}=await boot();state.document.name='invoice.pdf';state.preview={error:'페이지 변환 실패'};await run("open('DOC')");await settle();assert.match(get('preview-status').textContent,/미리보기 실패/);assert.equal(get('lines').children[0].querySelector('[data-key=qty]').value,'2');
});
test('a poll after autosave preserves the focused row and typed draft',async()=>{
 const {get,state,run}=await boot();const row=get('lines').children[0],input=row.querySelector('[data-key=item]');input.value='다듬은 상품명';input.oninput();await run('flushDraft()');await run("open('DOC',{poll:true})");assert.equal(get('lines').children[0],row);assert.equal(input.value,'다듬은 상품명');
});
test('normal review keeps codes and checkpoints under secondary disclosures',()=>{
 const template=readFileSync(new URL('../src/main/resources/templates/preview/business/documents.html',import.meta.url),'utf8');assert.match(template,/<details[^>]*><summary>저장 옵션<\/summary>/);assert.match(template,/<details[^>]*><summary>추출 환경·AI 연결 점검<\/summary>/);assert.match(template,/id="approve"[^>]*>검수 완료·승인/);
});

test('overlapping autosave and approval flush share one serial writer while edits continue',async()=>{
 const {get,state,requests,run}=await boot();let release;state.draftGate=()=>new Promise(resolve=>release=resolve);const input=get('lines').children[0].querySelector('[data-key=qty]');input.value='3';input.oninput();const first=run('flushDraft()');input.value='4';input.oninput();const second=run('flushDraft()');assert.equal(requests.filter(r=>r.action==='saveDraft').length,1);state.draftGate=null;release();await Promise.all([first,second]);assert.equal(requests.filter(r=>r.action==='saveDraft').length,2);assert.equal(state.document.draft.rows[0].qty,'4');assert.equal(state.document.draft.revision,2);
});

test('deleting an earlier item keeps remaining draft warnings attached to its row identity',async()=>{
 const {get,state,run}=await boot();run('doc.rows.push({...doc.rows[0],rowKey:"SECOND"});renderLine(doc.rows[1]);');const second=get('lines').children[1];get('lines').replaceChildren(second);state.draftQuality=[{warnings:['수량 숫자 확인 필요']}];const input=second.querySelector('[data-key=qty]');input.value='0';input.oninput();await run('flushDraft()');get('uncertain-only').checked=true;get('uncertain-only').onchange();assert.equal(second.hidden,false);assert.match(second.textContent,/수량 숫자 확인 필요/);
});
test('whole-document totals and visual mode are displayed without treating OCR text mode as image vision',async()=>{
 const {get,state,run}=await boot();state.document.analysis={vision:{state:'DONE',mode:'ORIGINAL_MEDIA'},comparison:[]};state.document.money={state:'MATCH',declared:{subtotal:'18000',tax:'0',grandTotal:'18000'},calculated:{subtotal:'18000',tax:'0',grandTotal:'18000'},issues:[],review:{},candidates:{}};await run("open('DOC')");assert.match(get('analysis-status').textContent,/원본 이미지·PDF 직접 판독 완료/);assert.match(get('money-results').textContent,/공급가액 합계.*18000/);assert.match(get('money-status').textContent,/일치/);
 state.document.analysis={vision:{mode:'TEXT_ONLY'}};await run("open('DOC')");assert.match(get('analysis-status').textContent,/원본 이미지 판독 대상이 아닙니다/);
});
test('money-only review edits clear acknowledgement and are saved with the same draft',async()=>{
 const {get,requests,run}=await boot();get('acknowledged').checked=true;get('money-subtotal').value='18000';get('money-subtotal').oninput();get('money-reason').value='원본 합계 직접 확인';get('money-reason').oninput();await run('flushDraft()');assert.equal(get('acknowledged').checked,false);const saved=requests.find(r=>r.action==='saveDraft');assert.equal(saved.body.moneyReview.subtotal,'18000');assert.equal(saved.body.moneyReview.reason,'원본 합계 직접 확인');assert.equal(saved.body.rows[0].qty,'2');
});
test('comparison gaps and provider failure stay visible instead of claiming two-reader agreement',async()=>{
 const {get,state,run}=await boot();state.document.analysis={vision:{state:'FAILED',code:'AI_QUOTA'},comparison:[{line:2,state:'VISION_ONLY'}]};await run("open('DOC')");assert.match(get('analysis-status').textContent,/원본 AI 판독 보류.*AI_QUOTA/);assert.match(get('lines').textContent,/로컬 OCR 구조화 대조가 없어/);
});
test('summary source evidence uses plain text and never creates markup',async()=>{
 const {get,state,run}=await boot();state.document.money={state:'REVIEW',declared:{},calculated:{},issues:['집계 판독 불확실'],review:{},candidates:{subtotal:[{origin:'GEMINI_VISION',evidence:'<script>33000원</script>'}]}};await run("open('DOC')");assert.match(get('money-evidence').textContent,/<script>/);assert.equal(get('money-evidence').querySelector('script'),null);assert.match(get('money-issues').textContent,/불확실/);
});
test('zero local structured rows is reported as unavailable comparison rather than missing AI items',async()=>{
 const {get,state,run}=await boot();state.document.analysis={vision:{state:'DONE'},comparison:[],coverage:{ocrRows:0,visionRows:3}};await run("open('DOC')");assert.match(get('analysis-status').textContent,/로컬 OCR 구조화 대조 불가/);assert.doesNotMatch(get('analysis-status').textContent,/누락 확인 필요/);
 state.document.analysis.coverage={ocrRows:4,visionRows:3};await run("open('DOC')");assert.match(get('analysis-status').textContent,/누락 확인 필요/);
 state.document.analysis.coverage={ocrRows:2,visionRows:3};await run("open('DOC')");assert.match(get('analysis-status').textContent,/판독 차이 확인 필요/);assert.doesNotMatch(get('analysis-status').textContent,/누락 확인 필요/);
});
test('source origin badge remains inside the full-width text column',async()=>{
 const {get,state,run}=await boot();state.document.sourceLines[1].origin='GEMINI_VISION';await run("open('DOC')");const line=get('source').children[1];assert.equal(line.children.length,2);assert.equal(line.children[1].querySelector('small').textContent,'원본 AI 판독 근거');assert.equal(line.children[0].querySelector('small'),null);assert.match(line.children[1].textContent,/<script>물품<\/script>/);assert.equal(line.querySelector('script'),null);
});
test('money evidence exposes original currency notation next to its canonical code',async()=>{
 const {get,state,run}=await boot();state.document.money={state:'MATCH',declared:{subtotal:'18000'},calculated:{subtotal:'18000'},issues:[],notes:[],review:{},candidates:{subtotal:[{origin:'GEMINI_VISION',amount:'18000',currencyRaw:'원',currency:'KRW',evidence:'18000원'}]}};await run("open('DOC')");assert.match(get('money-evidence').textContent,/통화 표기: 원 \/ 확인 코드: KRW/);
});

test('a missing SKU identifies the exact third row and opens its hidden input from the review summary',async()=>{
 const {get,state,run}=await boot();const row=state.document.rows[0];state.document.rows=[{...row,rowKey:'A',item:'감자 2kg'},{...row,rowKey:'B',item:'파프리카 500g'},{...row,rowKey:'C',item:'두부 300g',sku:''}];await run("open('DOC')");
 assert.equal(get('review-issues').hidden,false);assert.match(get('review-issues').textContent,/품목 3 \(두부 300g\).*상품 SKU/);assert.match(get('lines').children[2].textContent,/필수 입력 누락.*상품 SKU/);
 get('review-issues').querySelector('button').onclick();const box=get('lines').children[2];assert.equal(box.querySelector('details').open,true);assert.equal(box.querySelector('[data-key=sku]').focused,true);
});
test('approval with a missing field opens that row and never sends a doomed approval request',async()=>{
 const {get,state,run,requests}=await boot();state.document.rows[0].sku='';await run("open('DOC')");get('acknowledged').checked=true;await get('approve').onclick();
 assert.equal(requests.some(r=>r.action==='approve'),false);assert.match(get('review-status').textContent,/품목 1.*상품 SKU/);assert.equal(get('lines').children[0].querySelector('details').open,true);assert.equal(get('lines').children[0].querySelector('[data-key=sku]').focused,true);
});
test('fixing a missing field removes the live warning and obsolete source-quality warning without changing source text',async()=>{
 const {get,state,run}=await boot();state.document.rows[0].sku='';state.document.quality=[{warnings:['SKU 확인 필요','원문 AI 판독 근거입니다.']}];await run("open('DOC')");const before=get('source').textContent,input=get('lines').children[0].querySelector('[data-key=sku]');input.value='SKU';input.oninput();
 assert.equal(get('review-issues').hidden,true);assert.doesNotMatch(get('lines').children[0].textContent,/필수 입력 누락|상품 선택 필요/);assert.match(get('lines').children[0].textContent,/원문 AI 판독/);assert.equal(get('source').textContent,before);
});
test('a mapped supplier never masks the missing original supplier and issue labels stay plain text',async()=>{
 const {get,state,run}=await boot();state.document.rows[0].supplier='';state.document.rows[0].mappedSupplier='농장';await run("open('DOC')");assert.match(get('review-issues').textContent,/원문 공급업체명/);assert.match(get('review-issues').textContent,/<script>물품<\/script>/);assert.equal(get('review-issues').querySelector('script'),null);
 get('review-issues').querySelector('button').onclick();const input=get('lines').children[0].querySelector('[data-key=supplier]');assert.equal(input.focused,true);assert.equal(input.value,'');input.value='농장';input.oninput();assert.equal(get('review-issues').hidden,true);
});
test('name-and-pack candidates require confirmation and preserve supplier, source, quantities and money',async()=>{
 for(const accept of [false,true]){
  const {get,state,run,requests}=await boot({confirm:()=>accept});state.document.rows[0]={...state.document.rows[0],item:'두부 300g',sku:'',qty:'2',unitPrice:'2200',tax:'440',total:'4840'};await run("open('DOC')");const before=get('source').textContent;
  state.mapping={'품목 제안':[{index:1,autoLink:null,candidates:[{id:'S-TOFU',name:'두부',nameSpecMatches:true,supplier:'농장',supplierMatches:true,pack:300,unit:'g'}]}]};await get('map-sku').onclick();const box=get('lines').children[0],button=box.querySelector('[data-candidates]').querySelector('button');assert.match(button.textContent,/이름·규격 대조 필요/);assert.equal(box.querySelector('[data-key=sku]').value,'');button.onclick();
  assert.equal(box.querySelector('[data-key=sku]').value,accept?'S-TOFU':'');assert.equal(box.querySelector('[data-key=item]').value,accept?'두부':'두부 300g');assert.equal(box.querySelector('[data-key=supplier]').value,'농장');assert.equal(box.querySelector('[data-key=qty]').value,'2');assert.equal(box.querySelector('[data-key=unitPrice]').value,'2200');assert.equal(box.querySelector('[data-key=tax]').value,'440');assert.equal(box.querySelector('[data-key=total]').value,'4840');assert.equal(get('source').textContent,before);assert.equal(requests.some(r=>r.action==='approve'),false);
 }
});
test('approved documents keep the missing-input action panel hidden',async()=>{
 const {get,state,run}=await boot();state.document.state='APPROVED';await run("open('DOC')");assert.equal(get('review-issues').hidden,true);assert.equal(get('approve').disabled,true);
});

test('the mail simulation navigation hint only opens the EML sample controls without transmitting anything',async()=>{
 const {get,requests}=await boot({search:'?sample=eml'});assert.equal(get('sample-format').value,'eml');assert.equal(get('sample-options').open,true);assert.equal(requests.some(r=>['sample','upload','probe','retryExtraction'].includes(r.action)),false);
});
