const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {JSDOM,VirtualConsole}=require(process.env.SMARTNF_TEST_JSDOM||'jsdom');const {webcrypto}=require('node:crypto');
const root=path.resolve(__dirname,'..'),fixtures=process.env.SMARTNF_VERIFY_FIXTURES||path.join(root,'build/verification297');
const source=name=>fs.readFileSync(path.join(root,'src/main/resources/static/js',name),'utf8');
const read=name=>JSON.parse(fs.readFileSync(path.join(fixtures,name),'utf8'));
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
async function boot({current='/mypage',admin=false}={}){
 const file=current.includes('recipes')?'health_my-recipes.html':'health_personal-mypage.html';
 const dom=new JSDOM(fs.readFileSync(path.join(fixtures,file),'utf8'),{url:'http://localhost'+current,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
 const w=dom.window;w.HTMLElement.prototype.scrollIntoView=()=>{};w.AbortController=AbortController;w.AbortSignal=AbortSignal;Object.defineProperty(w.crypto,'randomUUID',{value:()=>webcrypto.randomUUID()});
 const calls=[],moves=[];const catalogue=read(admin?'catalog-admin.json':'catalog-user.json');
 w.fetch=async(url,options={})=>{
  calls.push({url,options});let data;
  if(url==='/api/me/navigation')data=catalogue;
  else if(url==='/api/me/assistant'){
   const request=JSON.parse(options.body);data=read('replies.json')[request.message]||{text:request.message,action:'CHOICES',pages:[],source:'GUIDE'};
  }else if(url==='/api/me/recipes/8/content')data=read('recipe.json');
  else throw Error('Unexpected request: '+url);
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 };
 w.eval(source('smart-navigation.js'));const originalGo=w.SmartNFNavigation.go;
 w.SmartNFNavigation.go=async page=>{moves.push(page);return true;};
 w.eval(source('smart-assistant.js'));await flush();
 async function send(message){w.document.querySelector('#smart-chat-message').value=message;w.document.querySelector('.smart-chat-panel form').dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));await flush();}
 return {dom,w,calls,moves,send,originalGo,catalogue};
}
test('actual rendered MyPage and MyRecipe share the personal navigation and active location',async()=>{
 const a=await boot();assert.equal(a.w.document.querySelectorAll('.smart-personal-nav [data-smart-page]').length,10);assert.equal(a.w.document.querySelector('.smart-personal-nav [data-smart-page="dashboard"]').getAttribute('aria-current'),'page');a.dom.window.close();
 const b=await boot({current:'/mypage/recipes'});assert.equal(b.w.document.querySelector('.smart-personal-nav [data-smart-page="recipes"]').getAttribute('aria-current'),'page');assert.equal(b.w.document.querySelectorAll('[data-recipe-transfer]').length,1);b.dom.window.close();
});
test('explicit chatbot navigation uses a registered page and default AI consent is false',async()=>{
 const a=await boot();await a.send('내 레시피 열어줘');assert.equal(a.moves.length,1);assert.equal(a.moves[0].href,'/mypage/recipes');
 const request=JSON.parse(a.calls.find(c=>c.url==='/api/me/assistant').options.body);assert.equal(request.useAi,false);assert.deepEqual(Object.keys(request).sort(),['current','message','useAi']);a.dom.window.close();
});
test('questions present links without moving; admin denied reply has no admin action',async()=>{
 const a=await boot();await a.send('거래명세서는 어디에 올려?');assert.equal(a.moves.length,0);assert.match(a.w.document.querySelector('.smart-chat-log').textContent,/원본·상품·수량·금액/);
 await a.send('관리자 열어줘');assert.equal(a.moves.length,0);assert.equal(a.w.document.querySelector('.smart-chat-log').lastElementChild.querySelectorAll('button').length,0);a.dom.window.close();
});
test('mutating request stays instructional and destination buttons still use allow-list',async()=>{
 const a=await boot();await a.send('저장한 레시피 삭제해줘');assert.equal(a.moves.length,0);assert.match(a.w.document.querySelector('.smart-chat-log').textContent,/실행하지 않습니다/);
 a.w.document.querySelector('.smart-chat-choices button').click();await flush();assert.equal(a.moves.length,1);assert.equal(a.moves[0].id,'recipes');a.dom.window.close();
});
test('current-page help is visible and text is never treated as HTML',async()=>{
 const a=await boot({current:'/mypage/recipes'});await a.send('이 화면에서 뭘 할 수 있어?');assert.match(a.w.document.querySelector('.smart-chat-log').textContent,/맛을 평가/);
 await a.send('<img src=x onerror="window.compromised=true">');assert.equal(a.w.document.querySelectorAll('.smart-chat-log img').length,0);assert.equal(a.w.compromised,undefined);a.dom.window.close();
});
test('navigation cancellation keeps changed form input and does not stage a handoff',async()=>{
 const a=await boot();const input=a.w.document.createElement('input');a.w.document.querySelector('main').append(input);input.focus();input.value='저장 전';input.dispatchEvent(new a.w.Event('input',{bubbles:true}));
 a.w.confirm=()=>false;assert.equal(a.w.SmartNFNavigation.hasChanges(),true);assert.equal(await a.originalGo({id:'recipes',href:'/mypage/recipes'}),false);assert.equal(input.value,'저장 전');assert.equal(a.w.sessionStorage.getItem('smartnf.assistant.handoff.v297'),null);a.dom.window.close();
});
test('navigation rejects foreign origins and account-mismatched handoff without rendering old help',async()=>{
 const a=await boot();assert.equal(await a.originalGo({id:'bad',href:'//evil.invalid'}),false);assert.equal(await a.originalGo({id:'bad',href:'https://evil.invalid'}),false);
 a.w.sessionStorage.setItem('smartnf.assistant.handoff.v297',JSON.stringify({id:'recipes',account:'member:99',created:Date.now()}));assert.equal(a.w.SmartNFNavigation.consume(a.catalogue.pages),null);assert.equal(a.w.sessionStorage.length,0);a.dom.window.close();
});
test('navigation active state follows the actual React history replaceState contract',async()=>{
 const a=await boot();a.w.history.replaceState(null,'','/mypage#meals');assert.equal(a.w.document.querySelector('.smart-personal-nav [data-smart-page="meals"]').getAttribute('aria-current'),'page');assert.equal(a.w.document.querySelector('.personal-journey [data-smart-page="meals"]').getAttribute('aria-current'),'step');a.dom.window.close();
});
test('AI request is explicitly opt-in; no page form or previous messages are attached',async()=>{
 const a=await boot();a.w.document.querySelector('.smart-chat-ai input').checked=true;await a.send('사용법을 정리해줘');const body=JSON.parse(a.calls.at(-1).options.body);assert.equal(body.useAi,true);assert.equal(body.message,'사용법을 정리해줘');assert.equal(body.history,undefined);assert.equal(body.health,undefined);a.dom.window.close();
});
test('assistant handles network failure and reenables sending with real menu fallbacks',async()=>{
 const a=await boot();a.w.fetch=async()=>{throw Error('접속 실패');};await a.send('내 레시피 열어줘');assert.equal(a.w.document.querySelector('button[type=submit]').disabled,false);assert.equal(a.w.document.querySelector('.smart-chat-log').lastElementChild.querySelectorAll('button').length,3);a.dom.window.close();
});
test('demo loader keeps the original widget while real pages select the new implementation',()=>{
 for(const pathname of ['/demo/admin','/preview/mypage/review','/mypage']){
  const dom=new JSDOM('<head></head><body></body>',{url:'http://localhost'+pathname,runScripts:'outside-only'});dom.window.eval(source('assistant-loader.js'));
  const script=dom.window.document.querySelector('script').getAttribute('src');assert.equal(script,pathname==='/mypage'?'/js/smart-assistant.js?v=301':'/js/chat-widget.js');dom.window.close();
 }
});
test('saved recipe transfer reuses studio protocol without clearing an identical recommendation basket',async()=>{
 const a=await boot({current:'/mypage/recipes'});let basket=[];
 a.w.accountKey=()=> 'member:12';a.w.readDraft=()=>basket;a.w.writeDraft=value=>basket=value;
 const draft=source('studio-draft.js').replace(/^import .*;\n/,'').replaceAll('export function ','function ');
 a.w.eval(draft+'\nwindow.testDraft={stageSavedRecipeTransfer,loadMealTransfer,acknowledgeMealTransfer};');
 const recipe=read('recipe.json').recipe;basket=[recipe];const id=a.w.testDraft.stageSavedRecipeTransfer(recipe),transfer=a.w.testDraft.loadMealTransfer(id);
 assert.equal(transfer.source,'myrecipe');assert.equal(transfer.account,'member:12');a.w.testDraft.acknowledgeMealTransfer(id,transfer);assert.deepEqual(basket,[recipe]);assert.equal(a.w.testDraft.loadMealTransfer(id),null);
 a.dom.window.close();
});
test('selected-recipe button fetches the server-owned snapshot and navigates only after staging',async()=>{
 const a=await boot({current:'/mypage/recipes'});let staged=null;
 a.w.api=async url=>{assert.equal(url,'/api/me/recipes/8/content');return read('recipe.json');};
 a.w.stageSavedRecipeTransfer=recipe=>{staged=recipe;return 'fixture-transfer';};
 a.w.eval(source('my-recipe-flow.js').replace(/^import .*;\n/gm,''));a.w.document.querySelector('[data-recipe-transfer]').click();await flush();
 assert.equal(staged.name,'두부 반찬');assert.equal(a.moves[0].href,'/preview/recipes/simulator?transfer=fixture-transfer');assert.equal(a.w.document.querySelector('[data-recipe-transfer]').disabled,false);a.dom.window.close();
});
test('existing recommendation transfer still clears only the unchanged source basket',async()=>{
 const a=await boot({current:'/mypage/recipes'});let basket=[read('recipe.json').recipe];
 a.w.accountKey=()=> 'member:12';a.w.readDraft=()=>basket;a.w.writeDraft=value=>basket=value;
 a.w.eval(source('studio-draft.js').replace(/^import .*;\n/,'').replaceAll('export function ','function ')+'\nwindow.testDraft={stageMealTransfer,loadMealTransfer,acknowledgeMealTransfer};');
 const id=a.w.testDraft.stageMealTransfer();a.w.testDraft.acknowledgeMealTransfer(id,a.w.testDraft.loadMealTransfer(id));assert.equal(basket.length,0);
 basket=[read('recipe.json').recipe];const next=a.w.testDraft.stageMealTransfer(),transfer=a.w.testDraft.loadMealTransfer(next);basket=[{...basket[0],name:'다른 화면에서 바꾼 요리'}];
 assert.equal(a.w.testDraft.acknowledgeMealTransfer(next,transfer),true);assert.equal(basket[0].name,'다른 화면에서 바꾼 요리');a.dom.window.close();
});
test('saved recipe staging refuses a full draft and does not write a partial transfer',async()=>{
 const a=await boot({current:'/mypage/recipes'});a.w.accountKey=()=> 'member:12';a.w.readDraft=()=>[];a.w.writeDraft=()=>{};
 const recipe=read('recipe.json').recipe;
 a.w.localStorage.setItem('smartnf.studio-draft.v1:member:12',JSON.stringify({account:'member:12',updated:Date.now(),state:{recipes:Array.from({length:30},(_,i)=>({...recipe,name:'기존'+i})),active:[]}}));
 a.w.eval(source('studio-draft.js').replace(/^import .*;\n/,'').replaceAll('export function ','function ')+'\nwindow.stageTest=stageSavedRecipeTransfer;');
 assert.throws(()=>a.w.stageTest(recipe),/최대 30개/);assert.equal(Object.keys(a.w.sessionStorage).filter(k=>k.startsWith('smartnf.studio-transfer.v1:')).length,0);a.dom.window.close();
});
