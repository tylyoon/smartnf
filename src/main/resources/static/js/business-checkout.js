import {api,accountKey} from './food-studio-core.js';
import {element,money,states} from './business-format.js?v=294';

const $=id=>document.getElementById(id),query=new URLSearchParams(location.search);
const callback={orderId:query.get('orderId'),paymentKey:query.get('paymentKey'),amount:query.get('amount')};
if(callback.paymentKey)history.replaceState(null,'',location.pathname+'?mode=combined&org='+encodeURIComponent(query.get('org')||'')+'&checkout='+encodeURIComponent(callback.orderId||''));
$('legacy-payment').hidden=true;$('checkout-panel').hidden=false;$('payment-title').textContent='계약금·잔금·여러 주문 결제';
let organizations=[],data={orders:[],checkouts:[],alerts:[]},preview=null,selected=null,busy=false,token='',windowUi=null;
const stageName={DEPOSIT:'계약금',BALANCE:'잔금',FULL:'전액'};
const org=()=>$('checkout-org').value;
const role=()=>organizations.find(x=>x.id===org())?.role;
const buyer=()=>['ADMIN','BUY','FINANCE'].includes(role());
const seller=()=>['ADMIN','SELL'].includes(role());
const notice=text=>$('checkout-status').textContent=text;
async function call(action,body={}){const r=await api('/api/me/business-payments/'+action,{org:org(),...body});if(r.error)throw Error(r.error);return r;}
const button=(title,fn)=>{const b=element('button',title,'secondary');b.type='button';b.onclick=()=>perform(fn);return b;};
function invalidate(){preview=null;token='';$('checkout-agree').checked=false;$('checkout-prepare').disabled=true;$('checkout-preview-result').replaceChildren();}
function selection(){return [...$('checkout-orders').querySelectorAll('input[data-order]')].filter(x=>x.checked).map(x=>x.dataset.order);}
async function perform(fn){
 if(busy||windowUi)return;busy=true;const buttons=[...$('checkout-panel').querySelectorAll('button,input,select')],prior=buttons.map(x=>x.disabled);buttons.forEach(x=>x.disabled=true);
 try{await fn();}catch(e){notice(e.message);}finally{busy=false;buttons.forEach((x,i)=>x.disabled=prior[i]);renderControls();}
}
function renderControls(){
 $('checkout-org').disabled=busy||!!windowUi;
 $('checkout-prepare').disabled=busy||!!windowUi||!buyer()||!preview||!$('checkout-agree').checked;
 $('checkout-preview').disabled=busy||!buyer();
 $('checkout-plan-submit').disabled=busy||!seller();
 $('checkout-pay').disabled=busy||!!windowUi||!selected?.configured||selected?.state!=='PREPARED';
 $('checkout-sync').disabled=busy||!selected||['RELEASED','FAILED'].includes(selected.state);
 $('checkout-release').disabled=busy||!!windowUi||!selected||selected.captured||['RELEASED','FAILED'].includes(selected.state);
 $('checkout-confirm').disabled=busy||!selected?.canConfirm;
}
function showSelected(){
 const box=$('checkout-selected');box.replaceChildren();if(!selected){renderControls();return;}
 box.append(element('h3',selected.name),element('strong','이번 결제 '+money(selected.amount)),element('p',(states[selected.state]||selected.state)+' · 확인된 환불 '+money(selected.refunded)),element('p',selected.orderId,'business-note'));
 for(const a of selected.items)box.append(element('p',a.name+' · '+(stageName[a.stage]||a.stage)+' '+money(a.amount)+' · 환불 '+money(a.refunded)+' · '+a.ord));
 if(selected.message)box.append(element('p',selected.message,'business-note'));
 renderControls();
}
async function refresh(){
 data=await call('checkoutList');invalidate();$('checkout-orders').replaceChildren();$('checkout-plans').replaceChildren();$('checkout-history').replaceChildren();$('checkout-alerts').replaceChildren();
 const old=$('checkout-plan-order').value;$('checkout-plan-order').replaceChildren(new Option('주문 선택',''));
 for(const o of data.orders){
  if(o.seller===org()&&['REQUESTED','APPROVED'].includes(o.state)&&!o.paid)$('checkout-plan-order').append(new Option(o.name+' · '+o.id,o.id));
  const p=o.plan;
  if(p){
   const card=element('article',null,'business-task');card.append(element('strong',o.name+' · 계약금 '+p.percent+'%'),element('p','계약금 기한 '+p.deposit_due+' · 잔금 기한 '+p.balance_due),element('p',p.accepted?'구매자 조건 확인 완료':'구매자 조건 확인 필요','business-note'));
   if(o.buyer===org()&&!p.accepted&&buyer())card.append(button('결제 조건 확인·동의',async()=>{if(!window.confirm('주문 '+money(p.total)+' · 계약금 '+p.percent+'% · 잔금 완납 후 출고 · 출고 전 납입액 전액 환불 조건에 동의할까요?'))return;await call('planAccept',{id:o.id,revision:p.revision,confirmed:true});await refresh();notice('분할결제 조건에 동의했습니다.');}));
   $('checkout-plans').append(card);
  }
  if(o.buyer!==org())continue;
  if(['APPROVED','DEPOSIT_PAID'].includes(o.state)&&!o.funding?.pending&&!o.funding?.cancel_requested){
   const label=element('label',null,'business-check checkout-order-choice'),input=element('input');input.type='checkbox';input.dataset.order=o.id;input.disabled=!buyer()||!!p&&!p.accepted;input.onchange=invalidate;
   label.append(input,element('span',o.name+' · '+(states[o.state]||o.state)+' · 총 '+money(o.total)+' · 납입 '+money(o.paid)+' · 배송비 '+money(o.shipping)+' · '+o.id));$('checkout-orders').append(label);
  }
  if(o.funding?.captured&&!o.funding.pending&&buyer()){
   const net=o.funding.captured-o.funding.refunded;
   const cancel=['APPROVED','DEPOSIT_PAID','PAID'].includes(o.state);
   const adjust=['PARTIAL','RECEIVED'].includes(o.state)&&o.received===o.billed&&(o.state==='RECEIVED'||o.receipt_closed);
   if(net>0&&(cancel||adjust)){
    const kind=cancel?'CANCEL':'ADJUST',amount=cancel?net:o.adjustRefund;
    if(amount>0)$('checkout-orders').append(button(o.name+' · '+(cancel?'출고 전 주문 취소':'검수 차액 환불')+' '+money(amount),async()=>{
     if(!window.confirm(o.id+' · '+money(amount)+'만 환불 대기 등록할까요? 같은 PG에 포함된 다른 주문은 유지합니다.'))return;
     const r=await call('checkoutRefund',{id:o.id,kind,amount,confirmed:true});await refresh();notice(r.message||'환불 결과를 조회하세요.');
    }));
   }
  }
 }
 if([...$('checkout-plan-order').options].some(x=>x.value===old))$('checkout-plan-order').value=old;
 for(const c of data.checkouts){
  const box=element('article',null,'business-task');box.append(element('strong',c.name+' · '+money(c.amount)),element('p',(states[c.state]||c.state)+' · 재조회 시도 '+c.attempts+'회','business-note'),button('결제·환불 상세 선택',async()=>{selected=await call('checkoutStatus',{orderId:c.orderId});showSelected();}));
  if(['REVIEW','REFUNDING','CONFIRMING'].includes(c.state))box.append(button('재조회 대기 다시 등록',async()=>{await call('checkoutRetry',{orderId:c.orderId});await refresh();notice('새 결제를 만들지 않고 기존 PG 결과 재조회를 대기 등록했습니다.');}));
  $('checkout-history').append(box);
 }
 for(const a of data.alerts.filter(x=>x.state==='OPEN'))$('checkout-alerts').append(element('p',(a.kind==='PAYMENT_OVERDUE'?'결제 기한 확인':a.kind==='CHECKOUT_RETRY'?'PG 결과 재조회 필요':'자동 작업 확인 필요')+' · '+a.ref,'business-note'));
 if(!data.alerts.some(x=>x.state==='OPEN'))$('checkout-alerts').append(element('p','열린 운영 알림 없음','business-note'));
 if(selected){selected=data.checkouts.find(x=>x.id===selected.id)||null;showSelected();}
 renderControls();
}
$('checkout-refresh').onclick=()=>perform(refresh);
$('checkout-org').onchange=()=>perform(async()=>{selected=null;sessionStorage.setItem('smartnf.business.org:'+accountKey(),org());await refresh();});
$('checkout-plan-form').onsubmit=e=>{e.preventDefault();perform(async()=>{
 const id=$('checkout-plan-order').value,p=data.orders.find(x=>x.id===id)?.plan;
 await call('planSet',{id,revision:p?.revision||0,percent:$('checkout-percent').value,deposit_due:$('checkout-deposit-due').value,balance_due:$('checkout-balance-due').value});await refresh();notice('조건을 제안했습니다. 구매 업체의 동의 후 결제할 수 있습니다.');
});};
$('checkout-preview').onclick=()=>perform(async()=>{
 preview=await call('checkoutPreview',{orders:selection()});token=crypto.randomUUID();const box=$('checkout-preview-result');box.replaceChildren(element('strong','이번 결제 합계 '+money(preview.amount)));
 for(const a of preview.items)box.append(element('p',a.name+' · '+stageName[a.stage]+' '+money(a.amount)+' · 주문 총액 '+money(a.total)+'(배송비 '+money(a.shipping)+' 포함) · 이후 잔액 '+money(a.remaining)));
 box.append(element('p',preview.policy,'business-note'));$('checkout-agree').checked=false;
});
$('checkout-agree').onchange=renderControls;
$('checkout-prepare').onclick=()=>perform(async()=>{
 if(!preview||!$('checkout-agree').checked)throw Error('금액·조건을 먼저 확인하세요.');
 selected=await call('checkoutPrepare',{orders:preview.items.map(x=>x.order),signature:preview.signature,requestId:token,confirmed:true});await refresh();showSelected();notice('통합 결제를 준비했습니다. 주문별 재고를 한 번 예약했습니다.');
});
$('checkout-sync').onclick=()=>perform(async()=>{selected=await call('checkoutSync',{orderId:selected.orderId});await refresh();showSelected();notice('PG 재조회 결과를 반영했습니다.');});
$('checkout-confirm').onclick=()=>perform(async()=>{
 if(!window.confirm('인증한 결제 '+money(selected.amount)+'의 승인을 같은 요청 번호로 다시 확인할까요?'))return;
 selected=await call('checkoutConfirm',{orderId:selected.orderId,amount:selected.amount});await refresh();showSelected();
});
$('checkout-release').onclick=()=>perform(async()=>{
 if(!window.confirm('PG에서 미승인 상태를 확인한 뒤 이 결제 준비를 해제할까요?'))return;
 selected=await call('checkoutRelease',{orderId:selected.orderId});await refresh();showSelected();
});
$('checkout-pay').onclick=()=>perform(async()=>{
 if(!window.TossPayments)await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://js.tosspayments.com/v2/standard';s.onload=resolve;s.onerror=()=>reject(Error('결제창 스크립트를 불러오지 못했습니다.'));document.head.append(s);});
 const widgets=window.TossPayments(selected.clientKey).widgets({customerKey:selected.customerKey});await widgets.setAmount({currency:'KRW',value:selected.amount});windowUi=await widgets.renderPaymentWindow({orderName:selected.name.slice(0,100)});
 const snapshot=selected,paymentOrg=org();
 windowUi.on('cancel',()=>{windowUi.destroy();windowUi=null;renderControls();});
 windowUi.on('paymentRequest',async({paymentMethod})=>{
  try{if(paymentMethod.method!=='CARD')throw Error('이번 검증은 카드 테스트 경로를 사용하세요.');
   const base=location.origin+location.pathname+'?mode=combined&org='+encodeURIComponent(paymentOrg)+'&checkout='+encodeURIComponent(snapshot.orderId);
   await widgets.requestPayment({orderId:snapshot.orderId,orderName:snapshot.name.slice(0,100),successUrl:base+'&result=success',failUrl:base+'&result=fail'});
  }catch(e){notice(e.message);}
 });
});
perform(async()=>{
 organizations=await api('/api/me/business-trade/organizations',{});if(organizations.error)throw Error(organizations.error);
 $('checkout-org').replaceChildren(...organizations.map(x=>new Option(x.name,x.id)));
 const saved=query.get('org')||sessionStorage.getItem('smartnf.business.org:'+accountKey());if(organizations.some(x=>x.id===saved))$('checkout-org').value=saved;
 if(!organizations.length){notice('비즈니스 홈에서 작업 업체를 먼저 선택하세요.');return;}
 await refresh();const id=callback.orderId||query.get('checkout');
 if(id){selected=await call('checkoutStatus',{orderId:id});
  if(callback.paymentKey)selected=await call('checkoutConfirm',callback);await refresh();showSelected();}
 notice('결제할 주문을 선택해 금액·조건을 확인하세요. 예약 모집은 게시된 조건으로, 일반 발주는 판매자 제안·구매자 동의 후 분할결제합니다.');
});
