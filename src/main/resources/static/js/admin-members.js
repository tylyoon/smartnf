'use strict';
(() => {
 const root=document.querySelector('[data-admin-workspace]');if(!root)return;
 const $=id=>document.getElementById(id),audit=root.dataset.adminWorkspace==='audit';
 const state={page:0,size:20,total:0,busy:false,selected:null,preview:null,confirmed:null,uncertain:false,expired:false};
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const methodNames={LOCAL:'일반 가입',KAKAO:'카카오',NAVER:'네이버',GOOGLE:'구글'};
 const roleText=roles=>roles.includes('ADMIN')?'사이트 관리자':'일반 회원';
 const date=value=>{const d=new Date(value);return Number.isNaN(d.valueOf())?'—':d.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});};
 function message(text,error=false){$('admin-message').textContent=text;$('admin-message').dataset.error=String(error);}
 function expire(){
  state.expired=true;state.selected=null;state.preview=null;state.confirmed=null;state.uncertain=false;$('admin-rows').replaceChildren();
  if(!audit){$('role-editor').hidden=true;$('role-target').textContent='';$('role-review-details').replaceChildren();$('role-prepare').reset();$('role-confirm').reset();}
 }
 function update(){
  if(state.expired){for(const input of root.querySelectorAll('input,textarea,select,button'))input.disabled=true;return;}
  $('admin-prev').disabled=state.busy||state.page===0;$('admin-next').disabled=state.busy||(state.page+1)*state.size>=state.total;
  if(!audit){$('role-reason').disabled=state.busy||state.uncertain;$('role-confirm-id').disabled=state.busy||state.uncertain;$('role-confirmed').disabled=state.busy||state.uncertain;const confirm=state.preview&&$('role-confirm-id').value===String(state.preview.review.targetId)&&$('role-confirmed').checked;
   $('role-commit').disabled=state.busy||!(state.uncertain?state.confirmed:confirm);$('role-commit').textContent=state.uncertain?'같은 요청으로 결과 다시 확인':'확인한 권한으로 변경';
   $('role-prepare').querySelector('button[type=submit]').disabled=state.busy||state.uncertain;$('role-close').disabled=state.busy;
  }
  $('admin-search').querySelector('button').disabled=state.busy;for(const button of root.querySelectorAll('[data-member-id]'))button.disabled=state.busy||state.uncertain||button.dataset.protected==='true';
 }
 async function api(url,body){
  const headers={Accept:'application/json','X-SmartNF-Account':document.querySelector('[data-account-key]')?.dataset.accountKey||''};
  if(body!==undefined){const name=document.querySelector('meta[name="_csrf_header"]')?.content,token=document.querySelector('meta[name="_csrf"]')?.content;if(!name||!token)throw Error('로그인 상태를 확인하세요.');headers[name]=token;headers['Content-Type']='application/json';}
  const response=await fetch(url,{method:body===undefined?'GET':'POST',headers,credentials:'same-origin',cache:'no-store',body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  if(response.redirected||[401,403].includes(response.status)){
   expire();
   const error=new Error('로그인 또는 사이트 관리자 권한이 변경되었습니다. 다시 로그인하세요.');error.auth=true;throw error;
  }
  const json=response.headers.get('content-type')?.includes('json')?await response.json():null;
  if(!response.ok){const error=new Error(json?.message||'요청을 완료하지 못했습니다. 잠시 후 다시 확인하세요.');error.status=response.status;throw error;}
  return json;
 }
 function resetReview(){if(audit)return;state.selected=null;state.preview=null;state.confirmed=null;state.uncertain=false;$('role-editor').hidden=true;$('role-review').hidden=true;$('role-prepare').reset();$('role-confirm').reset();}
 function cell(row,text){const node=el('td',text);row.append(node);return node;}
 function renderMembers(data){
  const rows=$('admin-rows');rows.replaceChildren();
  if(!data.items.length){const row=el('tr');const td=cell(row,'조건에 맞는 회원이 없습니다.');td.colSpan=6;rows.append(row);}
  for(const member of data.items){
   const row=el('tr'),who=cell(row);who.append(el('strong',member.name),el('small','회원번호 '+member.id));if(member.emailHint)who.append(el('small',member.emailHint));
   cell(row,member.methods.map(m=>methodNames[m]||m).join(' · ')||'연결 없음');cell(row,member.status==='ACTIVE'?'활성':member.status==='WITHDRAWN'?'탈퇴':member.status);
   const role=cell(row);const badge=el('span',roleText(member.roles));badge.className='admin-role-badge';role.append(badge);cell(row,date(member.created));
   const action=cell(row);const button=el('button',member.roles.includes('ADMIN')?'관리자 해제':'관리자 지정');button.type='button';button.dataset.memberId=String(member.id);
   button.disabled=member.status!=='ACTIVE'||(member.roles.includes('ADMIN')&&data.activeAdmins<=1);button.dataset.protected=String(button.disabled);
   if(member.roles.includes('ADMIN')&&data.activeAdmins<=1)button.title='마지막 활성 관리자는 해제할 수 없습니다.';
   button.onclick=()=>{if(state.busy||state.uncertain||state.expired)return;resetReview();state.selected=member;$('role-target').textContent=member.name+' · 회원번호 '+member.id+' · '+roleText(member.roles)+' → '+(member.roles.includes('ADMIN')?'일반 회원':'사이트 관리자');$('role-editor').hidden=false;$('role-reason').focus();$('role-editor').scrollIntoView({block:'nearest'});update();};action.append(button);rows.append(row);
  }
  $('admin-summary').textContent='조회 '+data.total+'명 · 활성 사이트 관리자 '+data.activeAdmins+'명 · 이메일은 일부 가려 표시합니다.';
 }
 function renderAudits(data){
  const rows=$('admin-rows');rows.replaceChildren();
  if(!data.items.length){const row=el('tr');const td=cell(row,'조건에 맞는 권한 변경 이력이 없습니다.');td.colSpan=6;rows.append(row);}
  for(const item of data.items){const row=el('tr');cell(row,date(item.recorded));cell(row,(item.actorName||'회원')+' · #'+item.actorId);cell(row,(item.targetName||'회원')+' · #'+item.targetId);
   const change=cell(row,item.action==='GRANT_ADMIN'?'관리자 지정':'관리자 해제');change.append(el('small',item.beforeRoles+' → '+item.afterRoles));
   const result=cell(row,item.outcome==='SUCCESS'?'성공':'거절');result.append(el('small',item.code));cell(row,item.reason);rows.append(row);}
  $('admin-summary').textContent='권한 변경 이력 '+data.total+'건 · 시각: 한국 표준시';
 }
 async function load(){
  if(state.busy||state.expired)return;state.busy=true;resetReview();update();
  try{const params=new URLSearchParams({page:String(state.page),size:String(state.size)});
   if(audit){params.set('outcome',$('audit-outcome').value);if($('audit-target').value)params.set('targetId',$('audit-target').value);}
   else{params.set('q',$('member-query').value.trim());params.set('status',$('member-status').value);params.set('role',$('member-role').value);}
   const data=await api((audit?'/api/admin/member-audit?':'/api/admin/members?')+params);state.total=data.total;state.page=data.page;
   if(audit)renderAudits(data);else renderMembers(data);$('admin-page').textContent=(data.total?data.page+1:0)+' / '+Math.ceil(data.total/data.size)+' 페이지';
  }catch(error){$('admin-rows').replaceChildren();const row=el('tr');const td=cell(row,'목록을 불러오지 못했습니다. 다시 조회하세요.');td.colSpan=6;$('admin-rows').append(row);state.total=0;message(error.message,true);}finally{state.busy=false;update();}
 }
 $('admin-search').onsubmit=event=>{event.preventDefault();if(state.busy)return;state.page=0;message('');void load();};
 $('admin-prev').onclick=()=>{if(state.busy)return;state.page--;void load();};$('admin-next').onclick=()=>{if(state.busy)return;state.page++;void load();};
 if(audit){const target=new URLSearchParams(location.search).get('targetId');if(target&&/^[0-9]+$/.test(target))$('audit-target').value=target;}
 else{
  $('role-close').onclick=()=>{resetReview();update();};
  $('role-reason').oninput=()=>{state.preview=null;state.confirmed=null;state.uncertain=false;$('role-review').hidden=true;update();};
  $('role-confirm-id').oninput=update;$('role-confirmed').onchange=update;
  $('role-prepare').onsubmit=async event=>{
   event.preventDefault();if(state.busy||!state.selected||state.uncertain)return;const target=state.selected;state.busy=true;state.preview=null;$('role-review').hidden=true;update();
   try{const preview=await api('/api/admin/members/role-preview',{targetId:target.id,expectedVersion:target.version,expectedAdmin:target.roles.includes('ADMIN'),grant:!target.roles.includes('ADMIN'),reason:$('role-reason').value.trim()});state.preview=preview;$('role-confirm').reset();
    const details=$('role-review-details');details.replaceChildren();for(const [label,value]of [['회원',preview.review.targetName+' · #'+preview.review.targetId],['변경 전',roleText(preview.review.beforeRoles)],['변경 후',roleText(preview.review.afterRoles)],['사유',preview.review.reason]]){details.append(el('dt',label),el('dd',value));}
    $('role-expiry').textContent='확인 유효시간: '+date(preview.expires);$('role-review').hidden=false;message('변경 전후를 확인하고 대상 회원번호를 입력하세요.');$('role-confirm-id').focus();
   }catch(error){message(error.message,true);}finally{state.busy=false;update();}
  };
  $('role-confirm').onsubmit=async event=>{
   event.preventDefault();if(state.busy||!state.preview)return;
   if(!state.uncertain){if(!$('role-confirmed').checked||$('role-confirm-id').value!==String(state.preview.review.targetId))return;
    state.confirmed={token:state.preview.token,confirmation:$('role-confirm-id').value,confirmed:true};}
   state.busy=true;update();let reload=false;
   try{const result=await api('/api/admin/members/role-confirm',state.confirmed);state.uncertain=false;message(result.message,!result.ok);
    if(result.reauthenticate){expire();const link=el('a','다시 로그인');link.href='/login';$('admin-message').append(el('br'),link);}
    else{resetReview();reload=true;}window.dispatchEvent(new Event('smartnf:saved'));
   }catch(error){state.uncertain=!error.auth&&(!error.status||error.status>=500);if(!state.uncertain&&!error.auth){state.preview=null;state.confirmed=null;$('role-review').hidden=true;}message(state.uncertain?'응답 결과를 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인하거나 변경 이력을 조회하세요.':error.message,true);}
   finally{state.busy=false;update();if(reload)await load();}
  };
 }
 void load();
})();
