const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {JSDOM}=require(process.env.SMARTNF_TEST_JSDOM||'jsdom');const {webcrypto}=require('node:crypto');
const source=name=>fs.readFileSync(path.join(__dirname,'../src/main/resources/static/js',name),'utf8');
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
const dish=(name='소고기 버섯볶음')=>({name,servings:2,minutes:20,ingredients:['소고기 200g','버섯 100g','간장 10g'],steps:['썰고 볶는다'],availableIngredients:['소고기 200g','버섯 100g'],additionalIngredients:['간장 10g']});
async function boot({lose=false,fail=false,cancel=false,full=false}={}){
 const dom=new JSDOM('<meta name="_csrf" content="fixture"><meta name="_csrf_header" content="X-CSRF-TOKEN"><header data-account-key="member:12"></header><main id="cards"></main><div id="smartnf-chat-root"></div>',{url:'http://localhost/admin/audit',runScripts:'outside-only'});
 const w=dom.window;w.AbortSignal=AbortSignal;w.AbortController=AbortController;Object.defineProperty(w.crypto,'randomUUID',{value:()=>webcrypto.randomUUID()});
 const calls=[],moves=[];w.fetch=async(url,options={})=>{const body=options.body?JSON.parse(options.body):null;calls.push({url,options,body});
  if(url==='/api/me/navigation')return new Response(JSON.stringify({pages:[],aiConfigured:true}),{headers:{'content-type':'application/json'}});
  if(url==='/api/me/assistant')return new Response(JSON.stringify({text:'추천 결과',action:'RECIPES',source:'GEMINI_RECIPE',pages:[],recipes:[dish()]}),{headers:{'content-type':'application/json'}});
  assert.equal(url,'/api/me/recipes');if(fail)return new Response('{}',{status:409});if(lose&&calls.filter(x=>x.url===url).length===1)throw Error('응답 연결 끊김');
  return new Response('{"number":8}',{headers:{'content-type':'application/json'}});
 };
 w.eval(source('food-studio-core.js').replace(/^import .*;\n/gm,'').replaceAll('export ','')+'\nwindow.api=api;window.accountKey=accountKey;window.readDraft=()=>[];window.writeDraft=()=>{throw Error("basket must not change")};');
 w.eval(source('studio-draft.js').replace(/^import .*;\n/gm,'').replaceAll('export ','')+'\nwindow.stageSavedRecipeTransfer=stageSavedRecipeTransfer;window.loadMealTransfer=loadMealTransfer;window.acknowledgeMealTransfer=acknowledgeMealTransfer;');
 w.eval(source('assistant-recipes.js').replace(/^import .*;\n/gm,'').replaceAll('export ','')+'\nwindow.renderRecipeCards=renderRecipeCards;');
 w.SmartNFNavigation={go:async page=>{moves.push(page);return !cancel;}};
 if(full)w.localStorage.setItem('smartnf.studio-draft.v1:member:12',JSON.stringify({account:'member:12',updated:Date.now(),state:{recipes:Array.from({length:30},(_,i)=>({...dish(),name:'existing'+i})),active:[]}}));
 const host=w.document.getElementById('cards');w.renderRecipeCards(host,[dish(),dish('버섯 소고기국')]);
 return {dom,w,calls,moves,host,save:host.querySelector('button'),plan:host.querySelectorAll('button')[1]};
}
test('cards show actual recipe content and never save automatically or render model text as HTML',async()=>{
 const a=await boot();assert.equal(a.calls.length,0);assert.equal(a.host.querySelectorAll('article').length,2);assert.match(a.host.textContent,/추가 필요: 간장 10g/);assert.equal(a.host.querySelectorAll('details').length,2);
 a.w.renderRecipeCards(a.host,[dish('<img src=x onerror=alert(1)>')]);assert.equal(a.host.querySelectorAll('img').length,0);a.dom.window.close();
});
test('only selected snapshot is posted using the real shared API, CSRF and account marker',async()=>{
 const a=await boot();a.save.click();await flush();assert.equal(a.calls.length,1);const c=a.calls[0];assert.equal(c.options.method,'POST');assert.equal(c.options.headers['X-CSRF-TOKEN'],'fixture');assert.equal(c.options.headers['X-SmartNF-Account'],'member:12');assert.equal(c.body.recipe.name,'소고기 버섯볶음');assert.equal(c.body.method,undefined);assert.equal(a.save.disabled,true);assert.match(a.save.textContent,/저장됨/);a.dom.window.close();
});
test('uncertain save retries the same key and has a single in-flight request per card',async()=>{
 const a=await boot({lose:true});a.save.click();a.save.click();await flush();assert.equal(a.calls.length,1);assert.equal(a.save.disabled,false);a.save.click();await flush();assert.equal(a.calls.length,2);assert.equal(a.calls[0].body.key,a.calls[1].body.key);assert.equal(a.save.disabled,true);a.dom.window.close();
});
test('save error is visible and does not mark saved',async()=>{
 const a=await boot({fail:true});a.save.click();await flush();assert.equal(a.save.disabled,false);assert.match(a.host.querySelector('[role=status]').textContent,/変更|변경/);assert.equal(a.save.dataset.saved,undefined);a.dom.window.close();
});
test('meal action stages only selected recipe and preserves existing drafts/basket until explicit final save',async()=>{
 const a=await boot();a.plan.click();await flush();assert.equal(a.calls.length,0);assert.equal(a.moves.length,1);const id=new URL(a.moves[0].href,'http://localhost').searchParams.get('transfer');const transfer=a.w.loadMealTransfer(id);assert.equal(transfer.recipes.length,1);assert.equal(transfer.recipes[0].name,'소고기 버섯볶음');assert.equal(transfer.account,'member:12');assert.equal(a.w.acknowledgeMealTransfer(id,transfer),false);assert.equal(a.w.localStorage.length,0);a.dom.window.close();
});
test('full draft refuses handoff without partial write or navigation',async()=>{
 const a=await boot({full:true});a.plan.click();await flush();assert.equal(a.moves.length,0);assert.equal(a.w.sessionStorage.length,0);assert.match(a.host.querySelector('[role=status]').textContent,/최대 30개/);a.dom.window.close();
});
test('cancelled navigation preserves source and gives truthful status',async()=>{
 const a=await boot({cancel:true});a.plan.click();await flush();assert.equal(a.calls.length,0);assert.match(a.host.querySelector('[role=status]').textContent,/현재 화면을 유지/);a.dom.window.close();
});
test('old cards cannot save or hand off after account marker changes',async()=>{
 const a=await boot();a.w.document.querySelector('header').dataset.accountKey='member:13';a.save.click();a.plan.click();await flush();assert.equal(a.calls.length,0);assert.equal(a.moves.length,0);assert.match(a.host.querySelector('[role=status]').textContent,/계정이 바뀌/);a.dom.window.close();
});
test('assistant mounts cards on recipe response, cleans busy state and sends only explicit user data',async()=>{
 const a=await boot();a.w.eval(source('smart-assistant.js').replace("await import('/js/assistant-recipes.js?v=301')",'({renderRecipeCards:window.renderRecipeCards})'));await flush();
 const input=a.w.document.querySelector('textarea');input.value='소고기 버섯으로 레시피 추천해줘';a.w.document.querySelector('.smart-chat-ai input').checked=true;
 a.w.document.querySelector('form').dispatchEvent(new a.w.Event('submit',{cancelable:true}));await flush();
 assert.equal(a.w.document.querySelectorAll('.smart-chat-log article').length,1);assert.match(a.w.document.querySelector('.smart-chat-log').textContent,/AI 레시피 추천/);assert.equal(a.w.document.querySelector('.smart-chat-panel').hasAttribute('aria-busy'),false);
 const request=a.calls.find(c=>c.url==='/api/me/assistant').body;assert.deepEqual(Object.keys(request).sort(),['current','message','useAi']);assert.equal(request.useAi,true);a.dom.window.close();
});

test('a recipe request is still active after 20 seconds and cancels its timer after response',async()=>{
 const a=await boot();const nativeFetch=a.w.fetch;let finish,requestSignal;
 a.w.fetch=(url,options)=>url==='/api/me/assistant'?new Promise(resolve=>{finish=resolve;requestSignal=options.signal;}):nativeFetch(url,options);
 const timers=new Map();let id=0;a.w.setTimeout=(callback,delay)=>{timers.set(++id,{callback,delay});return id;};a.w.clearTimeout=id=>timers.delete(id);
 a.w.eval(source('smart-assistant.js').replace("await import('/js/assistant-recipes.js?v=301')",'({renderRecipeCards:window.renderRecipeCards})'));await flush();
 a.w.document.querySelector('textarea').value='소고기 버섯으로 레시피 추천해줘';a.w.document.querySelector('.smart-chat-ai input').checked=true;
 a.w.document.querySelector('form').dispatchEvent(new a.w.Event('submit',{cancelable:true}));await flush();
 for(const t of timers.values())if(t.delay<=20000)t.callback();assert.equal(requestSignal.aborted,false);assert.equal(a.w.document.querySelector('form button').disabled,true);
 finish(new Response(JSON.stringify({text:'추천 결과',action:'RECIPES',source:'GEMINI_RECIPE',pages:[],recipes:[dish()]}),{headers:{'content-type':'application/json'}}));await flush();
 assert.equal(a.w.document.querySelectorAll('.smart-chat-log article').length,1);assert.equal(timers.size,0);assert.equal(a.w.document.querySelector('form button').disabled,false);a.dom.window.close();
});

test('saved button stops waiting cursor while keeping duplicate-save prevention',async()=>{
 const a=await boot();const style=a.w.document.createElement('style');style.textContent=fs.readFileSync(path.join(__dirname,'../src/main/resources/static/css/smart-assistant.css'),'utf8');a.w.document.head.append(style);
 // Mount cards inside the actual widget scope so CSS selectors are exercised.
 a.host.className='smart-chat-panel';const old=a.w.fetch;let finish;a.w.fetch=(url,options)=>url==='/api/me/recipes'?new Promise(resolve=>{finish=resolve;}):old(url,options);
 a.save.click();await flush();assert.equal(a.save.textContent,'저장 중…');assert.equal(a.save.getAttribute('aria-busy'),'true');assert.equal(a.w.getComputedStyle(a.save).cursor,'wait');
 finish(new Response('{"number":8}',{headers:{'content-type':'application/json'}}));await flush();assert.equal(a.save.textContent,'✓ MyRecipe 저장됨');assert.equal(a.save.disabled,true);assert.equal(a.save.hasAttribute('aria-busy'),false);assert.equal(a.w.getComputedStyle(a.save).cursor,'default');assert.equal(a.w.getComputedStyle(a.save).backgroundColor,'rgb(228, 241, 232)');a.dom.window.close();
});
test('failed save clears busy state, restores label and does not leave a wait cursor',async()=>{
 const a=await boot({fail:true});const style=a.w.document.createElement('style');style.textContent=fs.readFileSync(path.join(__dirname,'../src/main/resources/static/css/smart-assistant.css'),'utf8');a.w.document.head.append(style);a.host.className='smart-chat-panel';
 a.save.click();await flush();assert.equal(a.save.textContent,'MyRecipe 저장');assert.equal(a.save.disabled,false);assert.equal(a.save.hasAttribute('aria-busy'),false);assert.equal(a.w.getComputedStyle(a.save).cursor,'pointer');a.dom.window.close();
});
