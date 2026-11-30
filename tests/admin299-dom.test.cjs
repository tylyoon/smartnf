const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const {JSDOM,VirtualConsole}=require(process.env.SMARTNF_TEST_JSDOM||'jsdom');
const root=path.resolve(__dirname,'..'),fixtures=process.env.SMARTNF_ADMIN_FIXTURES||path.join(root,'build/verification299');
const read=name=>JSON.parse(fs.readFileSync(path.join(fixtures,name),'utf8'));
const source=name=>fs.readFileSync(path.join(root,'src/main/resources/static/js',name),'utf8');
const flush=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
async function boot({audit=false,last=false,lose=false,denied=false,authFailure=false,expiredPreview=false,self=false}={}){
 const dom=new JSDOM(fs.readFileSync(path.join(fixtures,audit?'admin_audit.html':'admin_members.html'),'utf8'),{url:'http://localhost/admin/'+(audit?'audit':'members'),runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:new VirtualConsole()});
 const w=dom.window;w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=()=>{};const calls=[];let changed=false,confirmCalls=0;
 w.fetch=async(url,options={})=>{
  calls.push({url,options,body:options.body?JSON.parse(options.body):null});let data;
  if(url.startsWith('/api/admin/members?')){
   data=read(changed?'members-after.json':'members-before.json');if(last){data.activeAdmins=1;data.items.find(m=>m.id===13).roles=['USER'];}
  }else if(url.startsWith('/api/admin/member-audit?'))data=read('audit.json');
  else if(url.endsWith('/role-preview'))data=read(self?'preview-self.json':'preview.json');
  else if(url.endsWith('/role-confirm')){
   confirmCalls++;
   if(authFailure)return new Response(JSON.stringify({message:'권한이 변경되었습니다.'}),{status:401,headers:{'content-type':'application/json'}});
   if(expiredPreview)return new Response(JSON.stringify({message:'확인이 만료되었습니다. 다시 확인하세요.'}),{status:409,headers:{'content-type':'application/json'}});
   if(denied)data={ok:false,code:'STALE',message:'회원 정보가 바뀌었습니다. 다시 조회하세요.',targetId:14,version:1,reauthenticate:false};
   else{changed=true;data=read(self?'success-self.json':'success.json');}
   if(lose&&confirmCalls===1)throw Error('network after commit');
  }else throw Error('Unexpected request '+url);
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 };
 w.eval(source('admin-members.js'));await flush();
 const $=id=>w.document.getElementById(id);
 const submit=async id=>{$(id).dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await flush();};
 async function preview(id=self?12:14){w.document.querySelector('[data-member-id="'+id+'"]').click();$('role-reason').value='운영 담당자 변경';$('role-reason').dispatchEvent(new w.Event('input',{bubbles:true}));await submit('role-prepare');}
 function acknowledge(id=self?12:14){$('role-confirm-id').value=String(id);$('role-confirm-id').dispatchEvent(new w.Event('input',{bubbles:true}));$('role-confirmed').checked=true;$('role-confirmed').dispatchEvent(new w.Event('change',{bubbles:true}));}
 return {dom,w,$,calls,submit,preview,acknowledge};
}
test('actual members HTML renders site management links and masked directory',async()=>{
 const a=await boot();assert.equal(a.$('admin-rows').children.length,6);assert.match(a.$('admin-summary').textContent,/활성 사이트 관리자 2명/);assert.match(a.$('admin-rows').textContent,/m\*\*\*@example.test/);assert.doesNotMatch(a.$('admin-rows').textContent,/fixture-secret|provider-secret/);
 assert.equal(a.w.document.querySelectorAll('.smart-admin-tabs a').length,6);a.dom.window.close();
});
test('search and state filters are encoded into the read request',async()=>{
 const a=await boot();a.$('member-query').value='한글 이름 %';a.$('member-status').value='ACTIVE';a.$('member-role').value='ADMIN';await a.submit('admin-search');
 const params=new URL(a.calls.at(-1).url,'http://localhost').searchParams;assert.equal(params.get('q'),'한글 이름 %');assert.equal(params.get('status'),'ACTIVE');assert.equal(params.get('role'),'ADMIN');a.dom.window.close();
});
test('preview is a separate non-writing step and confirmation requires target ID plus acknowledgement',async()=>{
 const a=await boot();await a.preview();assert.equal(a.calls.filter(c=>c.url.endsWith('/role-confirm')).length,0);assert.equal(a.$('role-review').hidden,false);assert.match(a.$('role-review-details').textContent,/일반 회원.*사이트 관리자/s);assert.equal(a.$('role-commit').disabled,true);
 a.$('role-confirm-id').value='15';a.$('role-confirmed').checked=true;await a.submit('role-confirm');assert.equal(a.calls.filter(c=>c.url.endsWith('/role-confirm')).length,0);
 a.acknowledge();assert.equal(a.$('role-commit').disabled,false);await a.submit('role-confirm');assert.equal(a.calls.filter(c=>c.url.endsWith('/role-confirm')).length,1);assert.match(a.$('admin-message').textContent,/권한을 변경/);
 const body=a.calls.find(c=>c.url.endsWith('/role-confirm')).body;assert.deepEqual(Object.keys(body).sort(),['confirmation','confirmed','token']);assert.equal(body.confirmation,'14');assert.equal(a.w.document.querySelector('[data-member-id="14"]').textContent,'관리자 해제');a.dom.window.close();
});
test('lost response retries the same reviewed operation without starting another change',async()=>{
 const a=await boot({lose:true});await a.preview();a.acknowledge();await a.submit('role-confirm');assert.match(a.$('admin-message').textContent,/같은 요청/);assert.equal(a.$('role-commit').textContent,'같은 요청으로 결과 다시 확인');assert.equal(a.$('role-reason').disabled,true);
 await a.submit('role-confirm');const attempts=a.calls.filter(c=>c.url.endsWith('/role-confirm'));assert.equal(attempts.length,2);assert.deepEqual(attempts[0].body,attempts[1].body);assert.equal(a.calls.filter(c=>c.url.endsWith('/role-preview')).length,1);a.dom.window.close();
});
test('denied final confirmation displays the reason and refreshes current roles',async()=>{
 const a=await boot({denied:true});await a.preview();a.acknowledge();await a.submit('role-confirm');assert.match(a.$('admin-message').textContent,/다시 조회/);assert.equal(a.$('admin-message').dataset.error,'true');assert.equal(a.w.document.querySelector('[data-member-id="14"]').textContent,'관리자 지정');a.dom.window.close();
});
test('authentication failure clears member data and safely disables the editor',async()=>{
 const a=await boot({authFailure:true});await a.preview();a.acknowledge();await a.submit('role-confirm');assert.equal(a.$('admin-rows').children.length,0);assert.equal(a.$('role-editor').hidden,true);assert.equal(a.$('role-target').textContent,'');assert.equal(a.$('role-commit').disabled,true);assert.match(a.$('admin-message').textContent,/다시 로그인/);a.dom.window.close();
});
test('own demotion displays login link and clears private rows without UI exceptions',async()=>{
 const a=await boot({self:true});await a.preview();a.acknowledge();await a.submit('role-confirm');assert.equal(a.$('admin-rows').children.length,0);assert.equal(a.$('admin-message').querySelector('a').getAttribute('href'),'/login');assert.equal(a.$('role-commit').disabled,true);a.dom.window.close();
});
test('expired review requires a new preview rather than replaying an old token',async()=>{
 const a=await boot({expiredPreview:true});await a.preview();a.acknowledge();await a.submit('role-confirm');assert.equal(a.$('role-review').hidden,true);assert.equal(a.$('role-commit').disabled,true);assert.match(a.$('admin-message').textContent,/만료/);a.dom.window.close();
});
test('last administrator and withdrawn members are blocked in the UI',async()=>{
 const a=await boot({last:true});assert.equal(a.w.document.querySelector('[data-member-id="12"]').disabled,true);assert.equal(a.w.document.querySelector('[data-member-id="16"]').disabled,true);assert.equal(a.w.document.querySelector('[data-member-id="14"]').disabled,false);a.dom.window.close();
});
test('audit view renders actor target outcome and reason as plain text',async()=>{
 const a=await boot({audit:true});assert.equal(a.$('admin-rows').children.length,1);assert.match(a.$('admin-rows').textContent,/첫 관리자.*일반 회원.*관리자 지정.*성공/s);assert.match(a.$('admin-summary').textContent,/1건/);assert.equal(a.w.document.querySelectorAll('#admin-rows button').length,0);a.dom.window.close();
});
test('review text is never interpreted as HTML',async()=>{
 const a=await boot();const original=a.w.fetch;a.w.fetch=async(url,options)=>{const response=await original(url,options);if(!url.endsWith('/role-preview'))return response;const data=await response.json();data.review.reason='<img src=x onerror="window.compromised=true">';return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});};
 await a.preview();assert.equal(a.$('role-review-details').querySelectorAll('img').length,0);assert.match(a.$('role-review-details').textContent,/<img/);assert.equal(a.w.compromised,undefined);a.dom.window.close();
});
test('close cancels the local review without any confirmation request',async()=>{
 const a=await boot();await a.preview();a.$('role-close').click();assert.equal(a.$('role-editor').hidden,true);assert.equal(a.calls.filter(c=>c.url.endsWith('/role-confirm')).length,0);a.dom.window.close();
});
test('recipe action has a green accessible button and preserves its data hook and status',()=>{
 const dom=new JSDOM(fs.readFileSync(path.join(fixtures,'my-recipes.html'),'utf8'),{runScripts:'outside-only'});const d=dom.window.document,style=d.createElement('style');style.textContent=fs.readFileSync(path.join(root,'src/main/resources/static/css/smart-services.css'),'utf8');d.head.append(style);
 const button=d.querySelector('[data-recipe-transfer="8"]');assert(button.classList.contains('smart-recipe-plan-button'));assert.equal(dom.window.getComputedStyle(button).backgroundColor,'rgb(23, 107, 81)');assert.equal(dom.window.getComputedStyle(button).minHeight,'48px');assert.equal(button.closest('[aria-label="식단에 적용"]').querySelector('[data-transfer-status]').getAttribute('role'),'status');assert.equal(button.getAttribute('type'),'button');dom.window.close();
});
