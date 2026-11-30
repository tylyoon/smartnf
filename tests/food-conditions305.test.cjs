const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const source=fs.readFileSync('src/main/resources/static/js/food-conditions.js','utf8').replace(/^import .*\n/,'');
const base=()=>({allergy:{mode:'has',allergens:['egg'],other:false},excluded:['땅콩'],lowerSodium:true,fiber:false,energy:2000,sodium:1800});
const flush=async()=>{for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));};

async function boot({path='/mypage',account='member:1',store={revision:1,conditions:base()},apiOverride}={}){
 const dom=new JSDOM('<html><head></head><body><header data-account-key="'+account+'"></header><main></main></body></html>',{
  url:'https://example.test'+path,runScripts:'outside-only'});
 const w=dom.window,doc=w.document,calls=[];
 w.confirm=()=>true;
 if(path.includes('/recipes/recommend')){
  doc.querySelector('main').innerHTML='<form id="recipe-finder"><label><input id="recipe-ai-consent" type="checkbox">Gemini 전송 동의</label></form>';
 }
 if(path.includes('/simulator')){
  doc.querySelector('main').innerHTML='<input id="fs-goal-energy"><input id="fs-goal-sodium"><select id="fs-goal-source"><option value="clinician">의료진</option><option value="personal">직접 입력</option></select><input id="fs-criteria-excluded"><input id="fs-criteria-bp" type="checkbox"><input id="fs-criteria-fiber" type="checkbox">';
 }
 w.accountKey=()=>doc.querySelector('header').dataset.accountKey;
 w.element=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 w.api=async(path,body)=>{
  calls.push({path,body});
  if(apiOverride)return apiOverride(path,body);
  if(!body)return structuredClone(store);
  if(body.expectedRevision!==store.revision)throw Error('다른 화면에서 변경됐습니다.');
  store.revision++;
  store.conditions=path.endsWith('/delete')?null:body.conditions;
  return structuredClone(store);
 };
 let allergy;
 w.SmartNFAllergy={
  update(mode,allergens,other){allergy={mode,allergens,other};w.dispatchEvent(new w.Event('smartnf-allergy-change'));},
  profile:()=>allergy
 };
 w.eval(source);
 await flush();
 const root=doc.getElementById('food-conditions');
 const button=text=>[...root.querySelectorAll('button')].find(b=>b.textContent===text);
 return {dom,w,doc,calls,store,root,button};
}

test('same saved conditions load in healthcare, MyPage and recipe pages without a write',async()=>{
 for(const path of ['/health/info','/mypage','/preview/recipes/recommend','/preview/recipes/simulator']){
  const h=await boot({path});
  assert(h.root);
  assert.equal(h.root.querySelector('select').value,'has');
  assert.equal(h.root.querySelector('input[value=egg]').checked,true);
  assert.match(h.root.textContent,/계정에 저장한 개인조건/);
  assert.equal(h.calls.filter(c=>c.body).length,0);
  h.dom.window.close();
 }
});

test('anonymous and experience pages do not mount or read account conditions',async()=>{
 for(const options of [{account:'anonymous'},{path:'/preview/mypage'},{path:'/demo/admin'}]){
  const h=await boot(options);
  assert.equal(h.root,null);
  assert.equal(h.calls.length,0);
  h.dom.window.close();
 }
});

test('explicit save survives a fresh page and retains none versus unset',async()=>{
 const shared={revision:0,conditions:null};
 const h=await boot({store:shared});
 const mode=h.root.querySelector('select');
 mode.value='none';mode.dispatchEvent(new h.w.Event('change',{bubbles:true}));
 h.root.querySelector('form').requestSubmit();
 await flush();
 assert.equal(shared.conditions.allergy.mode,'none');
 assert.equal(h.calls.filter(c=>c.body).length,1);
 h.dom.window.close();
 const next=await boot({path:'/health/info',store:shared});
 assert.equal(next.root.querySelector('select').value,'none');
 next.root.querySelector('select').value='unset';
 next.root.querySelector('form').requestSubmit();
 await flush();
 assert.equal(shared.conditions.allergy.mode,'unset');
 next.dom.window.close();
});

test('recommendation is opt-in and only returns the saved revision',async()=>{
 const h=await boot({path:'/preview/recipes/recommend'});
 assert.deepEqual(JSON.parse(JSON.stringify(await h.w.SmartNFFoodConditions.forRecipe())),{});
 h.doc.getElementById('smartnf-use-food-conditions').checked=true;
 const payload=await h.w.SmartNFFoodConditions.forRecipe();
 assert.deepEqual(JSON.parse(JSON.stringify(payload)),{useFoodConditions:true,foodConditionRevision:1});
 assert(h.calls.every(call=>call.path==='/api/me/health/food-conditions'));
 h.dom.window.close();
});

test('deletion from another page blocks a pending recommendation and clears opt-in',async()=>{
 const h=await boot({path:'/preview/recipes/recommend'});
 h.doc.getElementById('smartnf-use-food-conditions').checked=true;
 h.doc.getElementById('recipe-ai-consent').checked=true;
 h.store.revision++;h.store.conditions=null;
 await assert.rejects(h.w.SmartNFFoodConditions.forRecipe(),/변경/);
 assert.equal(h.doc.getElementById('smartnf-use-food-conditions').checked,false);
 assert.equal(h.doc.getElementById('recipe-ai-consent').checked,false);
 h.dom.window.close();
});

test('a legacy allergy edit stays unsaved and cannot overwrite the server automatically',async()=>{
 const h=await boot();
 h.w.SmartNFAllergy.update('none',[],false);
 assert.match(h.root.textContent,/아직 저장되지/);
 assert.equal(h.calls.filter(c=>c.body).length,0);
 assert.equal(h.store.conditions.allergy.mode,'has');
 h.dom.window.close();
});

test('applying to simulator and deleting clears unchanged imported fields',async()=>{
 const h=await boot({path:'/preview/recipes/simulator'});
 h.button('현재 화면에 적용').click();
 await flush();
 assert.equal(h.doc.getElementById('fs-goal-energy').value,'2000');
 assert.equal(h.doc.getElementById('fs-criteria-excluded').value,'땅콩');
 h.button('개인조건 삭제').click();
 await flush();
 assert.equal(h.store.conditions,null);
 assert.equal(h.doc.getElementById('fs-goal-source').value,'personal');
 assert.equal(h.doc.getElementById('fs-goal-energy').value,'');
 assert.equal(h.doc.getElementById('fs-criteria-excluded').value,'');
 h.dom.window.close();
});

test('changed account never writes the former account draft',async()=>{
 const h=await boot();
 h.doc.querySelector('header').dataset.accountKey='member:2';
 h.root.querySelector('form').requestSubmit();
 await flush();
 assert.equal(h.calls.filter(call=>call.body).length,0);
 h.dom.window.close();
});
