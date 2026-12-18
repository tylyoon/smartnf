const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {JSDOM}=require(process.env.SMARTNF_TEST_JSDOM||'jsdom');
const root=path.resolve(__dirname,'..'),fixtures=process.env.SMARTNF_VERIFY306_DIR||path.join(root,'build/verification306');
const source=name=>fs.readFileSync(path.join(root,'src/main/resources/static/js',name),'utf8');
const flush=async()=>{for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));};
function boot(name,url){return new JSDOM(fs.readFileSync(path.join(fixtures,name),'utf8'),{url:'http://localhost'+url,runScripts:'outside-only'});}
test('all rendered business sidebars use new name and remove healthcare data entry',()=>{
 for(const file of fs.readdirSync(fixtures).filter(n=>n.startsWith('business')&&n.endsWith('.html'))){
  const dom=boot(file,'/preview/business');const nav=dom.window.document.querySelector('.ui-sidebar nav');
  assert.equal(nav.querySelector('a[href="/preview/business/shop"]').textContent.trim(),'식자재 상품·견적',file);assert.equal(nav.querySelector('a[href="/preview/business/data"]'),null,file);dom.window.close();
 }
});
test('shop title and breadcrumb are consistent before and after actual trade script initializes',async()=>{
 const dom=boot('business_shop.html','/preview/business/shop'),w=dom.window;const calls=[];const timers=[];
 assert.match(w.document.title,/식자재 상품·견적/);assert.match(w.document.querySelector('.ui-breadcrumb').textContent,/식자재 상품·견적/);
 w.accountKey=()=> 'member:12';w.api=async(url,payload)=>{calls.push({url,payload});if(url.endsWith('/organizations'))return [];throw Error('Unexpected request '+url);};
 w.setTimeout=fn=>{timers.push(fn);return timers.length;};w.clearTimeout=()=>{};
 w.eval(source('business-format.js').replace(/^export /gm,'')+'\n'+source('business-trade.js').replace(/^import .*;\n/gm,''));await flush();
 assert.equal(w.document.getElementById('trade-title').textContent,'식자재 상품·견적');assert.equal(calls.length,1);assert.match(calls[0].url,/organizations$/);assert.equal(w.document.querySelector('script[src="/js/business-trade.js?v=final1"]')!==null,true);w.close();
});
test('health hub opens reference page and reference breadcrumb returns to the same health section',()=>{
 const hub=boot('admin-health.html','/admin/health');assert.equal(hub.window.document.querySelector('.smart-admin-grid a[href="/admin/health/reference-data"]')!==null,true);hub.window.close();
 const dom=boot('reference-data.html','/admin/health/reference-data'),d=dom.window.document;assert.match(d.title,/기준 데이터 관리/);
 assert.equal(d.querySelector('.reference-breadcrumb a[href="/admin"]').textContent,'통합 관리자');assert.equal(d.querySelector('.reference-breadcrumb a[href="/admin/health"]').textContent,'헬스케어 관리');
 assert.equal(d.querySelector('.smart-admin-tabs a[aria-current="page"]').getAttribute('href'),'/admin/health');assert.equal(d.querySelector('.reference-breadcrumb [aria-current="page"]').textContent,'기준 데이터 관리');dom.window.close();
});
test('reference page shows source evidence and secure catalog upload without business alerts',()=>{
 const dom=boot('reference-data.html','/admin/health/reference-data'),d=dom.window.document,main=d.querySelector('main');
 assert.match(main.textContent,/현재 기준 자료/);assert.match(main.textContent,/selection-guide-20261027.3/);
 const upload=main.querySelector('form[action$="/register"]');assert.equal(upload.method,'post');
 assert.equal(upload.enctype,'multipart/form-data');assert.equal(upload.querySelector('[name="_csrf"]').value,'fixture-token');
 assert.equal(upload.querySelector('input[type="file"]').required,true);assert.equal(d.querySelector('#alert-org'),null);
 assert.equal(d.querySelector('script[src*="business-alerts"],script[src*="business-events"],script[src*="business-trade"]'),null);assert.ok(d.querySelectorAll('.reference-table tbody tr').length>=3);
 const scroll=d.querySelector('.reference-table-wrap');assert.equal(scroll.getAttribute('tabindex'),'0');assert.ok(d.querySelectorAll('.reference-table th[scope="col"]').length===5);dom.window.close();
});
test('305 personal food conditions module remains inactive on reference admin page',async()=>{
 const dom=boot('reference-data.html','/admin/health/reference-data'),w=dom.window;w.accountKey=()=> 'member:12';w.api=()=>{throw Error('No health API should be called on this route');};
 w.element=(tag,text)=>{const n=w.document.createElement(tag);if(text)n.textContent=text;return n;};w.eval(source('food-conditions.js').replace(/^import .*;\n/gm,''));await flush();assert.equal(w.document.querySelector('#food-conditions'),null);w.close();
});
