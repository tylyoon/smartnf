import {api,accountKey} from './food-studio-core.js';
import {element,table,money,roles} from './business-format.js';
const $=id=>document.getElementById(id);
let organizations=[],catalog=[],docs=[],current={},signature='',busy=false,pending=null;
const org=()=>$('org').value;
const role=()=>organizations.find(r=>r.id===org())?.role;
const notice=text=>$('message').textContent=text?.message||String(text);
async function call(action,data={}){const r=await api('/api/me/business-connections/'+action,{org:org(),...data});if(r.error)throw Error(r.error);return r;}
async function trade(action,data={}){const r=await api('/api/me/business-trade/'+action,{org:org(),...data});if(r.error)throw Error(r.error);return r;}
async function perform(fn){if(busy)return;busy=true;const buttons=[...document.querySelectorAll('button')],prior=buttons.map(b=>b.disabled);buttons.forEach(b=>b.disabled=true);$('org').disabled=true;try{await fn();}catch(e){notice(e);}finally{busy=false;$('org').disabled=false;buttons.forEach((b,i)=>b.disabled=prior[i]);$('cart-place').disabled=!signature;}}
function options(select,values){const previous=select.value;select.replaceChildren(new Option('선택하세요',''),...values.map(([value,title])=>new Option(title,value)));if(values.some(r=>r[0]===previous))select.value=previous;}
function invalidate(){signature='';$('cart-place').disabled=true;$('cart-confirm').checked=false;}
function addCart(){
 const box=element('div',null,'meal-row cart-row'),select=element('select'),qty=element('input'),remove=element('button','삭제','secondary'),productLabel=element('label','발주 상품'),quantityLabel=element('label','수량(포장 수)'),help=element('p','상품을 선택하면 포장 규격과 총수량을 표시합니다.','business-note cart-quantity-help');
 options(select,catalog.filter(s=>s.seller!==org()&&s.active).map(s=>[s.id,s.name+' · '+s.sellerName+' · '+money(s.price)+'/포장']));select.dataset.key='sku';select.setAttribute('aria-label','발주 상품');qty.type='number';qty.min=1;qty.step=1;qty.value='1';qty.dataset.key='packs';qty.setAttribute('aria-label','수량(포장 수)');help.setAttribute('role','status');help.setAttribute('aria-live','polite');
 const unit=(amount,name)=>new Intl.NumberFormat('ko-KR',{maximumFractionDigits:6}).format(amount)+(name||'');
 function explain(){const sku=catalog.find(row=>row.id===select.value),count=Number(qty.value);if(!sku){help.textContent='상품을 선택하면 포장 규격과 총수량을 표시합니다.';return;}if(!Number.isSafeInteger(count)||count<1){help.textContent='수량은 1 이상의 정수 포장 수로 입력하세요.';return;}const total=Number(sku.pack)*count;help.textContent='1포장 = '+unit(sku.pack,sku.unit)+' · '+count+'포장 = '+unit(total,sku.unit)+(sku.unit==='g'&&total>=1000?' ('+unit(total/1000,'kg')+')':'');}
 remove.type='button';remove.onclick=()=>{box.remove();invalidate();};box.oninput=()=>{explain();invalidate();};box.onchange=box.oninput;productLabel.append(select);quantityLabel.append(qty);box.append(productLabel,quantityLabel,remove,help);$('cart-lines').append(box);invalidate();
}
function cartValues(){return [...$('cart-lines').children].map(row=>Object.fromEntries([...row.querySelectorAll('[data-key]')].map(n=>[n.dataset.key,n.value])));}
const stateNames={QUEUED:'전송 대기',SENDING:'전송·조회 중',REVIEW:'결과 확인 필요',VERIFIED:'외부 재조회 일치',IMPORTED:'문서 접수 완료',FAILED:'접수 실패',RETRY:'재접수 대기'};
function mappingOptions(){const kind=$('map-kind').value;const values=kind==='sku'?catalog.map(s=>[s.id,s.name+' · '+s.sellerName]):kind==='supplier'?[...new Map(catalog.map(s=>[s.seller,s.sellerName])).entries()]:[['pack','포장 수']];options($('map-local'),values);}
function selectedDoc(){return docs.find(d=>d.id===$('approved-doc').value);}
function cartNextSteps(mode){
 const box=element('div',null,'business-actions'),approval=mode==='APPROVAL';
 $('cart-result').append(element('p',approval?'다음: 내부 결재 승인 후 판매자 승인 상태를 확인하세요.':'다음: 판매자 승인 후 계약금·잔금·통합결제 화면에서 주문을 선택하세요.','business-note'));
 for(const [title,path]of [[approval?'내부 결재 내역 확인':'구매·주문 내역 확인',approval?'operations':'orders'],['계약금·잔금·통합결제 열기','payment?mode=combined']]){
  const link=element('a',title,'business-button secondary');link.href='/preview/business/'+path+(path.includes('?')?'&':'?')+'org='+encodeURIComponent(org());box.append(link);
 }
 $('cart-result').append(box);
}
async function refresh(){
 if(!org())return;
 const [data,documents,status,shared]=await Promise.all([trade('dashboard'),api('/api/me/business-documents/list',{}),call('status'),call('sharedDocuments')]);
 catalog=data['상품']||[];docs=(documents.documents||[]).filter(d=>['APPROVED','SENT'].includes(d.state));current=status;
 options($('approved-doc'),docs.map(d=>[d.id,d.name+' · 승인 v'+d.version]));mappingOptions();
 $('connection-readiness').replaceChildren();
 for(const [key,title]of [['mail','메일함 접수'],['erp','외부 ERP 전송']]){const r=status.readiness[key];$('connection-readiness').append(element('h4',title+' · '+(r.ready?'설정 인식':'추가 설정 필요')),element('p',r.message,'business-note'));}
 if(!status.readiness.mail.enabled){const link=element('a','계정 없이 이메일 EML 예제로 접수 시험하기');link.href='/preview/business/documents?sample=eml#upload-section';$('connection-readiness').append(link);}
 $('connection-readiness').append(element('p','거래 저장소: '+status.readiness.storage+' · '+status.readiness.delivery,'business-note'));
 for(const runtime of status.runtime||[])$('connection-readiness').append(element('p','메일함 최근 처리: '+runtime.code+' · '+new Date(runtime.updated*1000).toLocaleString('ko-KR'),'business-note'));
 $('mapping-list').replaceChildren();table($('mapping-list'),'ERP 코드 연결',status.mappings,[['kind','구분',v=>({sku:'상품',supplier:'공급업체',unit:'단위'})[v]],['local_id','SmartNF 관리번호'],['external_id','ERP 코드']]);
 $('erp-jobs').replaceChildren();for(const row of status.deliveries){const box=element('article',null,'business-task');box.append(element('strong',(stateNames[row.state]||row.state)+' · 승인 v'+row.version),element('p',row.doc+' · 시도 '+row.attempts+'회'+(row.error?' · '+row.error:''),'business-note'));if(row.state==='REVIEW'){const button=element('button','미등록 확인 후 재전송','secondary');button.type='button';button.onclick=()=>perform(async()=>{if(!confirm('외부 ERP를 재조회합니다. 같은 번호가 미등록으로 확인된 경우에만 다시 전송할까요?'))return;const r=await call('retryErp',{id:row.id,confirmedMissing:true});await refresh();notice('재조회 처리: '+(stateNames[r.state]||r.state));});box.append(button);}$('erp-jobs').append(box);}
 if(!status.deliveries.length)$('erp-jobs').append(element('p','외부 전송 내역이 없습니다. 내부 모의 대조와 별도입니다.','business-note'));
 $('mail-jobs').replaceChildren();for(const row of status.mail){const box=element('article',null,'business-task');box.append(element('p','메일 UID '+row.uid+' · '+(stateNames[row.state]||row.state)+(row.error?' · '+row.error:'')));if(row.state==='FAILED'){const button=element('button','실패 메일 다시 접수','secondary');button.type='button';button.onclick=()=>perform(async()=>{await call('retryMail',{uid:row.uid,validity:row.validity});await refresh();notice('메일 재접수를 대기열에 등록했습니다.');});box.append(button);}$('mail-jobs').append(box);}
 $('shared-documents').replaceChildren();for(const row of shared.documents){const box=element('article',null,'business-task'),open=element('button','승인본 읽기','secondary');open.type='button';open.onclick=()=>perform(async()=>{const r=await call('sharedDocument',row);$('shared-preview').replaceChildren(element('h4',r.name+' · v'+r.version),element('p','업체 공유 승인본 · 읽기 전용','business-note'));table($('shared-preview'),'공유 승인 품목',r.rows,[['supplier','원문 업체'],['mappedSupplier','연결 업체'],['item','품목'],['sku','SKU'],['qty','포장 수'],['unitPrice','포장 단가'],['tax','별도 세금'],['total','합계']]);$('shared-preview').append(element('pre',r.source,'workflow-summary'));});box.append(element('p',row.name+' · 승인 v'+row.version),open);const remove=element('button','공유 해제','secondary');remove.type='button';remove.onclick=()=>perform(async()=>{if(!confirm('이 승인본의 업체 공유를 해제할까요?'))return;await call('unshareDocument',row);await refresh();$('shared-preview').replaceChildren();notice('공유를 해제했습니다.');});box.append(remove);$('shared-documents').append(box);}
 $('connection-updated').textContent='최근 확인: '+new Date().toLocaleTimeString('ko-KR');
}
$('org').onchange=()=>perform(async()=>{sessionStorage.setItem('smartnf.business.org:'+accountKey(),org());$('cart-lines').replaceChildren();$('shared-preview').replaceChildren();invalidate();await refresh();addCart();});
$('refresh-connections').onclick=()=>perform(refresh);
$('map-kind').onchange=mappingOptions;
$('map-form').onsubmit=event=>{event.preventDefault();perform(async()=>{await call('mapErp',{kind:$('map-kind').value,local:$('map-local').value,external:$('map-external').value});await refresh();notice('ERP 코드 연결을 저장했습니다. 이미 대기 중인 전송본은 변경하지 않습니다.');});};
$('enqueue-erp').onclick=()=>perform(async()=>{const doc=selectedDoc();if(!doc)throw Error('승인 문서를 선택하세요.');const r=await call('enqueueErp',{doc:doc.id,version:doc.version,consent:$('erp-consent').checked,legacyAcknowledged:$('org-consent').checked});await refresh();notice(r.duplicate?'이미 등록된 전송 요청입니다.':'외부 ERP 전송 대기열에 등록했습니다.');});
$('share-document').onclick=()=>perform(async()=>{const doc=selectedDoc();if(!doc)throw Error('승인 문서를 선택하세요.');await call('shareDocument',{doc:doc.id,version:doc.version,consent:$('share-consent').checked,legacyAcknowledged:$('org-consent').checked});await refresh();notice('현재 업체 담당자에게 읽기 전용 승인본을 공유했습니다.');});
$('cart-add').onclick=addCart;
$('cart-preview').onclick=()=>perform(async()=>{invalidate();const r=await trade('cartPreview',{items:cartValues()});signature=r.signature;$('cart-result').replaceChildren(element('strong','발주 합계 '+money(r.amount)),element('p',(r.approvalRequired?'내부 결재를 거친 후 발주됩니다. ':'')+r['안내'],'business-note'));table($('cart-result'),'발주 금액 확인',r.items,[['name','상품'],['packs','포장 수'],['price','포장 단가',money],['shipping','배송비',money],['amount','합계',money]]);});
$('cart-place').onclick=()=>perform(async()=>{if(!$('cart-confirm').checked)throw Error('계산된 금액과 상품별 처리 조건을 확인하세요.');const body={items:cartValues(),signature,confirmed:true};const key=JSON.stringify([org(),body]);if(!pending||pending.key!==key)pending={key,id:crypto.randomUUID()};const r=await trade('cartPlace',{...body,requestId:pending.id});pending=null;invalidate();$('cart-result').replaceChildren(element('p',r['안내'],'business-status'));table($('cart-result'),'등록된 발주',r.items,[['sku','상품 SKU'],['order','주문번호'],['request','구매 결재번호'],['amount','금액',money]]);cartNextSteps(r.mode);notice(r['안내']);});
window.addEventListener('smartnf-business-changed',()=>{$('connection-updated').textContent='업무 자료가 변경됐습니다. 입력을 마친 뒤 최신 상태 확인을 누르세요.';});
perform(async()=>{organizations=await trade('organizations');options($('org'),organizations.map(o=>[o.id,o.name+' · '+(roles[o.role]||o.role)]));const previous=sessionStorage.getItem('smartnf.business.org:'+accountKey());if(organizations.some(o=>o.id===previous))$('org').value=previous;else if(organizations.length)$('org').value=organizations[0].id;if(!organizations.length){notice('비즈니스 홈에서 업체를 등록하거나 참여 승인을 받아주세요.');return;}await refresh();addCart();});
