// Real Chromium, actual JS modules, fixture API. No live AI or production database access.
const {test,before,after}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.SMARTNF_TEST_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),fixture=process.env.SMARTNF_CHAT300_FIXTURES||path.join(root,'build/verification300');
let browser,server,origin;const calls=[];
before(async()=>{
 server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/me/navigation'){res.setHeader('content-type','application/json');res.end(JSON.stringify({pages:[{id:'recipes',label:'MyRecipe',href:'/mypage/recipes',help:'저장한 레시피'}],aiConfigured:true}));return;}
  if(url.pathname.startsWith('/api/')){let body='';req.on('data',x=>body+=x);req.on('end',()=>{const parsed=JSON.parse(body);calls.push({url:url.pathname,body:parsed,headers:req.headers});res.setHeader('content-type','application/json');res.end(url.pathname==='/api/me/assistant'?fs.readFileSync(path.join(fixture,'reply.json')):'{"number":8}');});return;}
  if(url.pathname.startsWith('/js/')||url.pathname.startsWith('/css/')){const file=path.resolve(root,'src/main/resources/static','.'+url.pathname);if(!file.startsWith(path.join(root,'src/main/resources/static')+'/')||!fs.existsSync(file)){res.writeHead(404).end();return;}res.setHeader('content-type',file.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(file));return;}
  res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="_csrf" content="fixture"><meta name="_csrf_header" content="X-CSRF-TOKEN"><header data-account-key="member:12">SmartNF</header><main><h1>Recipe assistant test</h1></main><div id="smartnf-chat-root"></div><script src="/js/smart-navigation.js?v=297"></script><script src="/js/assistant-loader.js?v=301"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
});
after(async()=>{await browser?.close();await new Promise(r=>server?.close(r));});
async function boot(mobile=false){const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:900}});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/admin/audit');await page.getByRole('button',{name:'✦ AI 도움',exact:true}).click();await page.locator('.smart-chat-message').first().waitFor();await page.locator('.smart-chat-ai input').check();await page.locator('textarea').fill('소고기 버섯으로 레시피 추천해줘');await page.getByRole('button',{name:'보내기',exact:true}).click();await page.locator('.smart-chat-recipe').waitFor();return {context,page,errors};}
test('desktop loads actual recipe module, expands steps, saves selected payload and stages meal',async()=>{
 const {context,page,errors}=await boot();await page.getByText('재료·조리 순서 보기',{exact:true}).click();await page.locator('.smart-chat-recipe ol').waitFor({state:'visible'});
 assert.match(await page.locator('.smart-chat-recipe').innerText(),/소고기 버섯볶음/);assert.equal(await page.locator('.smart-chat-choices button').count(),0);
 await page.screenshot({path:path.join(fixture,'desktop.png')});await page.getByRole('button',{name:'MyRecipe 저장',exact:true}).click();await page.getByRole('button',{name:'✓ MyRecipe 저장됨',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'✓ MyRecipe 저장됨',exact:true}).evaluate(el=>getComputedStyle(el).cursor),'default');
 const saved=calls.filter(c=>c.url==='/api/me/recipes').at(-1);assert.equal(saved.body.recipe.name,'소고기 버섯볶음');assert.equal(saved.headers['x-csrf-token'],'fixture');assert.equal(saved.headers['x-smartnf-account'],'member:12');
 await page.getByRole('button',{name:'이 요리로 식단 구성',exact:true}).click();await page.waitForURL('**/preview/recipes/simulator?transfer=*');
 const state=await page.evaluate(()=>JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k=>k.startsWith('smartnf.studio-transfer.v1:')))));assert.equal(state.recipes[0].name,'소고기 버섯볶음');assert.equal(state.source,'myrecipe');assert.deepEqual(errors,[]);await context.close();
});
test('mobile cards and actions stay within panel and keyboard focus remains visible',async()=>{
 const {context,page,errors}=await boot(true);const box=await page.locator('.smart-chat-panel').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=391);assert.ok(box.y>=0&&box.y+box.height<=844);
 for(const button of await page.locator('.smart-chat-recipe-actions button').all()){const b=await button.boundingBox();assert.ok(b.width>0&&b.x>=box.x&&b.x+b.width<=box.x+box.width);}
 await page.locator('.smart-chat-recipe-actions button').first().focus();assert.equal(await page.locator('.smart-chat-recipe-actions button').first().evaluate(el=>el===document.activeElement),true);
 await page.screenshot({path:path.join(fixture,'mobile.png')});assert.deepEqual(errors,[]);await context.close();
});
