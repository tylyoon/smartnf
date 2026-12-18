import {api,accountKey} from './food-studio-core.js';
import {element,table,money,labels,states,roles,businessSummary} from './business-format.js';
const $=id=>document.getElementById(id);
const definitions={
 purchaseRequest:['내부 구매 요청','sku packs quote? delivery? region?','BUY','상품·가격을 확인해 검토 요청합니다. 승인 후 가격이 바뀌면 재요청해야 합니다.'],
 reviewPurchase:['구매 요청 승인·반려','id decision reason','APPROVER FINANCE','자기 요청은 다른 담당자가 검토합니다. 고액 건은 정산 담당자가 검토합니다.'],
 placeApprovedOrder:['내부 승인된 요청 발주','id','BUY','내부 승인 건을 판매자에게 발주합니다. 판매자 승인은 별도 단계입니다.'],
 approvalPolicy:['내부 구매 결재 설정','enabled finance_above allow_self','ADMIN','적용 이후 새 발주부터 결재를 요구합니다. 기존 주문은 유지됩니다.'],
 joinOrg:['기존 업체 참여 요청','targetOrg','ANY','업체 관리자의 승인을 받아 소속 담당자로 참여합니다.'],
 reviewJoin:['업체 참여 요청 검토','id decision role','ADMIN','요청을 확인한 뒤 필요한 직무만 부여하세요.'],
 staffUpdate:['업체 담당자 직무 변경','member role','ADMIN','등록된 활성 회원만 지정할 수 있습니다.'],
 revokeStaff:['업체 담당자 해제','member','ADMIN','마지막 업체 관리자는 해제할 수 없습니다.'],
 orgProfile:['업체 정보 검토 요청','business_no? contact? address?','ADMIN','사업자번호·담당 연락처를 등록합니다. 검토 제출은 사업자 인증 완료를 뜻하지 않습니다.'],
 verifyOrg:['제출 업체 정보 검토','targetOrg state reason','SITE','사이트 관리자가 별도 확인한 증빙을 기준으로 처리합니다.'],
 settlementPolicy:['새 주문 정산 비용 설정','platform_bps pg_bps insurance other reason','ADMIN','비율은 1bp=0.01%입니다. 새 주문에만 적용됩니다. 입력한 PG 비용은 계약 기준 예상 비용입니다.'],
 payoutProfile:['지급대행 셀러 연결','seller_ref','ADMIN','토스에 별도로 등록된 테스트 셀러 ID를 입력합니다. 계좌정보는 이 화면에 입력하지 않습니다.'],
 payoutApprove:['테스트 지급대행 요청 승인','id','SITE','정산 명세·환불을 확인한 뒤 승인합니다. 별도 지급대행 테스트 키와 셀러 등록이 필요합니다.'],
 payoutReconcile:['보류 지급대행 결과 대조','id external_ref','SITE','외부에서 확인한 지급대행 번호를 조회해 대상·금액을 검증합니다. 요청을 다시 송금하지 않습니다.'],
 deliveryRegister:['출고 운송장 연결','shipment carrier tracking','STORE','택배사 API 숫자 코드와 운송장 번호를 등록하세요. 배송완료와 수량 검수는 별도입니다.'],
 deliveryEvent:['직접 배송 상태 기록','id status description','STORE','택배 연동 전 직접 납품도 처리할 수 있습니다.'],
 evidenceUpload:['배송·검수 증빙 접수','id kind file','BUY SELL STORE FINANCE','거래 당사자만 열람합니다. PNG·JPEG·PDF, 5MB 이하입니다.'],
 evidenceDownload:['거래 증빙 다운로드','id','BUY SELL STORE FINANCE','거래 당사자의 첨부파일만 다운로드합니다.'],
 openDispute:['거래 분쟁 협의 시작','id reason','BUY SELL FINANCE','협의가 열려 있는 동안 출고·정산·결제 처리가 보류됩니다.'],
 proposeDispute:['분쟁 합의안 제안','id resolution','BUY SELL FINANCE','합의 내용과 후속 수량·환불 조정을 구체적으로 기재하세요.'],
 acceptDispute:['상대 업체 합의안 동의','id','BUY SELL FINANCE','상대 업체 제안을 확인한 뒤 동의합니다. 합의 후 반품·환불은 해당 업무에서 처리하세요.'],
 documentMap:['문서 품목 매핑 제안','doc version','BUY FINANCE','상품명 후보와 공급업체 차이를 안내합니다. 원문과 비교한 뒤 문서 접수·검수 화면에서 저장·승인하세요.'],
 campaignTerms:['모집 선결제·취소 조건','id prepay cancel_terms percent? deposit_due? balance_due?','SELL','예약 참여 전 확정하세요. 비율을 비우면 기존 100% 선결제입니다. 1~99%와 두 기한을 입력하면 계약금·잔금으로 나눕니다. 목표 미달은 납입액 전액 환불 대기 처리합니다.'],
 cancelPledge:['모집 참여 취소','id','BUY','모집 중인 참여를 취소합니다. 선결제 주문은 자동 취소·환불 확인 대기열에 등록됩니다.']
};
const titles={...labels, enabled:'내부 결재 적용',finance_above:'정산 담당자 결재 기준금액(원)',allow_self:'자기 요청 승인 허용',targetOrg:'참여·검토할 업체',business_no:'사업자번호',platform_bps:'플랫폼 수수료(bp)',pg_bps:'PG 예상 수수료(bp)',insurance:'보험 비용(원)',other:'기타 비용(원)',seller_ref:'외부 테스트 셀러 ID',external_ref:'외부 지급대행 번호',carrier:'택배사 API 코드',tracking:'운송장 번호',status:'배송 상태',description:'배송 설명',file:'증빙 파일',version:'문서 버전',percent:'계약금 비율(1~99%)',deposit_due:'계약금 기한',balance_due:'잔금 기한',prepay:'선결제 사용 여부',cancel_terms:'예약 취소·목표 미달 처리 조건'};
const names={...states,PENDING:'검토 대기',APPROVED:'승인 완료',REJECTED:'반려',ORDERED:'발주 완료',DRAFT:'작성 중',QUEUED:'지급 요청 대기',REVIEW:'결과 확인 필요',REQUESTED:'외부 접수 완료',COMPLETED:'완료',RECOVERABLE:'지급금 회수 협의 필요',SUPERSEDED:'변경 명세로 대체',VERIFIED:'업체 확인 완료',SUBMITTED:'업체 검토 대기',OPEN:'협의 중',PROPOSED:'합의안 확인 대기',AGREED:'합의 완료',READY:'배송 준비',IN_TRANSIT:'배송 중',DELIVERED:'배송 완료',EXCEPTION:'배송 문제'};
let organizations=[],directory=[],data={},work={},mealId='',busy=false,pendingMutation=null;
const org=()=>$('org').value;
const role=()=>organizations.find(o=>o.id===org())?.role;
const message=e=>$('message').textContent=e?.message||String(e);
async function call(action,payload={}){const value=await api('/api/me/business-trade/'+action,{org:org(),...payload});if(value.error)throw Error(value.error);return value;}
async function mutate(action,payload){
 const fingerprint=JSON.stringify([org(),action,payload]);
 if(!pendingMutation||pendingMutation.fingerprint!==fingerprint)pendingMutation={fingerprint,id:crypto.randomUUID()};
 const result=await call(action,{...payload,requestId:pendingMutation.id});pendingMutation=null;return result;
}
function choose(items,optional=false){const select=element('select');select.append(new Option(optional?'선택 안 함':'선택하세요',''));for(const [key,text]of items)select.append(new Option(text,key));return select;}
function candidates(action,key){
 if(key==='targetOrg')return directory.map(r=>[r.id,r.name+' · '+r.id]);
 if(key==='sku')return (data['상품']||[]).filter(r=>r.seller!==org()&&r.active).map(r=>[r.id,r.name+' · '+money(r.price)+'/포장 · '+r.id]);
 if(key==='quote')return(data['견적']||[]).filter(r=>r.buyer===org()&&r.quoteState==='ACTIVE').map(r=>[r.id,r.name+' · '+money(r.price)+' · '+r.id]);
 if(key==='doc')return(data['승인 문서']||[]).map(r=>[r.id,r.name+' · v'+r.version]);
 if(key==='shipment')return(data['출고']||[]).filter(r=>(data['거래']||[]).some(o=>o.id===r.ord&&o.seller===org())).map(r=>[r.id,(r.name||'출고')+' · '+r.qty+' · '+r.id]);
 if(['enabled','allow_self','prepay'].includes(key))return[['0','사용 안 함'],['1','사용']];
 if(key==='role')return Object.entries({...roles,APPROVER:'구매 결재 담당자'});
 if(key==='decision')return[['APPROVED','승인'],['REJECTED','반려']];
 if(key==='state')return[['VERIFIED','확인 완료'],['REJECTED','반려']];
 if(key==='status')return[['READY','배송 준비'],['IN_TRANSIT','배송 중'],['DELIVERED','배송 완료'],['EXCEPTION','배송 문제']];
 if(key==='id'){
  let list;
  if(['reviewPurchase','placeApprovedOrder'].includes(action))list=(work['구매 결재']||[]).filter(r=>r.state===(action==='reviewPurchase'?'PENDING':'APPROVED'));
  else if(action==='reviewJoin')list=(work['업체 참여 요청']||[]).filter(r=>r.state==='PENDING');
  else if(action==='payoutApprove'||action==='payoutReconcile')list=(work['지급 요청']||[]).filter(r=>r.state===(action==='payoutApprove'?'DRAFT':'REVIEW'));
  else if(action==='deliveryEvent')list=work['배송 관리'];
  else if(action==='evidenceDownload')list=work['거래 증빙'];
  else if(action.includes('Dispute')&&action!=='openDispute')list=work['분쟁 협의'];
  else if(['campaignTerms','cancelPledge'].includes(action))list=(data['예약모집']||[]).filter(r=>r.state==='OPEN');
  else list=data['거래'];
  return(list||[]).map(r=>[r.id,[r.name,r.member?'회원 '+r.member:'',r.amount!=null?money(r.amount):'',names[r.state]||r.state,r.id].filter(Boolean).join(' · ')]);
 }
 return null;
}
function fields(){const action=$('workflow-action').value;if(!action)return;const definition=definitions[action];$('workflow-help').textContent=definition[3];$('workflow-fields').replaceChildren();for(const raw of definition[1].split(' ')){const key=raw.replace('?',''),optional=raw.endsWith('?'),label=element('label',(titles[key]||key)+(optional?' (선택)':''));const options=candidates(action,key);let input=options?choose(options,optional):element(key==='resolution'||key==='cancel_terms'?'textarea':'input');input.name=key;input.required=!optional;if(key==='file'){input.type='file';input.accept='.png,.jpg,.jpeg,.pdf';}else if(['delivery','deposit_due','balance_due'].includes(key))input.type='date';else if(['packs','member','finance_above','platform_bps','pg_bps','insurance','other','version','percent'].includes(key)){input.type='number';input.min=['packs','member','version'].includes(key)?1:0;input.step=1;}label.append(input);$('workflow-fields').append(label);}}
function tradeLink(path, action, row) {
 const params=new URLSearchParams({org:org()});
 if(action)params.set('action',action);
 if(row?.order)params.set('order',row.order);
 if(row?.id)params.set('record',row.id);
 return '/preview/business/'+path+'?'+params+(action?'#trade-form':'');
}
function queueAction(action,id){
 const select=$('workflow-action');
 if(![...select.options].some(option=>option.value===action))return;
 select.value=action;
 fields();
 const record=$('workflow-fields').querySelector('[name=id]');
 if(record&&[...record.options].some(option=>option.value===id))record.value=id;
 $('workflow-form').scrollIntoView({block:'start'});
 select.focus();
}
function renderQueue() {
 const root=$('work-queue-list');
 root.replaceChildren();
 const owner=org(), orders=data['거래']||[], requests=work['구매 결재']||[], claims=data['변경요청']||[];
 const belongs=(sides,row)=>row[sides]===owner;
 const byOrder=new Map(orders.map(row=>[row.id,row]));
 const blocked=new Set(claims.filter(row=>row.state==='OPEN').map(row=>row.ord));
 const can=(...roles)=>role()==='ADMIN'||roles.includes(role());
 const shipments=data['출고']||[];
 const shipmentsToCheck=new Set(shipments.filter(row=>Number(row.received)<Number(row.qty)).map(row=>row.ord));
 const orderItems=(rows,label,path,action)=>rows.map(row=>({
  text:(row.name||row.po||row.id)+' · '+label, href:tradeLink(path,action,{order:row.id})
 }));
 const buyRequests=[
  ...requests.filter(row=>row.state==='PENDING').map(row=>({
   text:row.id+' · 결재 대기',
   run:can('APPROVER','FINANCE')?()=>queueAction('reviewPurchase',row.id):null
  })),
  ...requests.filter(row=>row.state==='APPROVED').map(row=>({
   text:row.id+' · 내부 승인 후 발주 대기',
   run:can('BUY')?()=>queueAction('placeApprovedOrder',row.id):null
  }))
 ];
 const sellerOrders=orders.filter(row=>belongs('seller',row)&&row.state==='REQUESTED'&&!blocked.has(row.id));
 const buyerOrders=orders.filter(row=>belongs('buyer',row)&&row.state==='REQUESTED'&&!blocked.has(row.id));
 const release=orders.filter(row=>belongs('seller',row)&&['PAID','PARTIAL_SHIPPED','PARTIAL'].includes(row.state)
  &&!row.receipt_closed&&!blocked.has(row.id)&&Number(row.shipped||0)<Number(row.qty));
 const receive=orders.filter(row=>belongs('buyer',row)&&['SHIPPED','PARTIAL_SHIPPED','PARTIAL'].includes(row.state)
  &&!row.receipt_closed&&!blocked.has(row.id)&&shipmentsToCheck.has(row.id));
 const invoices=orders.filter(row=>belongs('buyer',row)&&['PARTIAL','RECEIVED'].includes(row.state)
  &&!blocked.has(row.id)&&Number(row.received)>0&&row.billed!==row.received);
 const settlements=orders.filter(row=>belongs('buyer',row)&&['PARTIAL','RECEIVED'].includes(row.state)
  &&!blocked.has(row.id)&&Number(row.received)>0&&row.billed===row.received&&(row.state==='RECEIVED'||row.receipt_closed));
 const adjustments=claims.filter(row=>row.state==='OPEN').map(row=>{
  const order=byOrder.get(row.ord)||{};
  const title=({CHANGE:'수량 변경',CANCEL:'취소',SHORTAGE:'부족분',DAMAGE:'파손 반품',RETURN:'반품'})[row.kind]||'검수 조정';
  return {text:(order.name||row.ord)+' · '+title+(row.resolution_due?' · 기한 '+row.resolution_due:''),
   href:tradeLink('orders',belongs('seller',order)&&can('SELL')?'resolveClaim':null,{id:row.id,order:row.ord})};
 });
 const scheduled=(work['예약 취소 대기']||[]).map(row=>({
  text:(byOrder.get(row.ord)?.name||row.ord)+' · 예약 취소 확인 대기',
  href:tradeLink('orders',null,{order:row.ord})
 }));
 const stockCount=(data['재고']||[]).filter(row=>Number(row.qty)>0&&!Number(row.blocked)).length;
 const settledCount=(work['정산 명세']||[]).length;
 const groups=[
  ['구매 결재',buyRequests,tradeLink('operations'), '기존 결재 정책과 담당 직무를 사용합니다.'],
  ['발주·판매 승인',[
   ...orderItems(sellerOrders,'판매 승인 대기','orders',can('SELL')?'approve':null),
   ...orderItems(buyerOrders,'공급자 승인 대기','orders',null)
  ],tradeLink('orders')],
  ['재고·입출고',[
   ...orderItems(release,'출고 대기','purchase',can('STORE')?'ship':null),
   ...orderItems(receive,'입고 검수 대기','purchase',can('STORE')?'receive':null)
  ],tradeLink('purchase'),'보유 재고 위치·로트 '+stockCount+'건'],
  ['명세 대조·정산',[
   ...orderItems(invoices,'승인 명세서 대조','jobs',can('FINANCE')?'invoice':null),
   ...orderItems(settlements,'정산 기록 대기','jobs',can('FINANCE')?'settle':null)
  ],tradeLink('jobs'),'기록된 정산 명세 '+settledCount+'건'],
  ['취소·반품·검수 조정',[...adjustments,...scheduled],tradeLink('orders')]
 ];
 for(const [title,items,href,description] of groups){
  const section=element('article',null,'business-queue-lane');
  section.append(element('h4',title+' '+items.length+'건'));
  if(description)section.append(element('p',description,'business-note'));
  if(items.length){
   const list=element('ul');
   for(const item of items.slice(0,4)){
    const li=element('li');
    if(item.href){
     const a=element('a',item.text);
     a.href=item.href;
     li.append(a);
    }else if(item.run){
     const button=element('button',item.text,'secondary');
     button.type='button';button.onclick=item.run;li.append(button);
    }else li.textContent=item.text;
    list.append(li);
   }
   section.append(list);
  }
  const more=element('a',title+' 업무 화면');
  more.href=href+(title==='구매 결재'?'#workflow-form':'');
  section.append(more);root.append(section);
 }
 $('work-queue-status').textContent='선택한 업체의 현황입니다. 실행 전에 대상과 담당 권한을 확인하세요.';
}

async function refresh(){
 $('work-queue-list').replaceChildren();
 $('work-queue-status').textContent='업체 업무를 불러오는 중입니다.';
 if(!org()){
  $('work-queue-status').textContent='내가 담당하는 업체가 없습니다.';
  return;
 }
 const selected=org();
 let snapshots;
 try{
  snapshots=await Promise.all([call('dashboard'),call('workflowDashboard')]);
 }catch(error){
  $('work-queue-status').textContent='업체 업무를 불러오지 못했습니다. 최신 이력 확인으로 다시 조회하세요.';
  throw error;
 }
 if(selected!==org())return;
 [data,work]=snapshots;
 const value=$('workflow-action').value;$('workflow-action').replaceChildren();for(const [key,d]of Object.entries(definitions))if(role()==='ADMIN'||d[2]==='ANY'||d[2].split(' ').includes(role()))$('workflow-action').append(new Option(d[0],key));
 if([...$('workflow-action').options].some(o=>o.value===value))$('workflow-action').value=value;
 fields();renderQueue();$('workflow-data').replaceChildren();
 const configs={
 '구매 결재':['id','member','amount','state','reviewer','reason','ord','created'],
 '담당자':['member','role'],'업체 참여 요청':['id','member','state','role'],'업체 정보':['org','business_no','contact','address','state'],
 '정산 명세':['id','ord','revision','gross','refund','platform_fee','pg_fee','shipping','insurance','other','payable'],
 '지급 요청':['id','statement','amount','state','seller_ref','external_ref'],'배송 관리':['id','shipment','carrier','tracking','state'],
 '배송 이력':['delivery','description','occurred'],'거래 증빙':['id','ord','kind','name','created'],'분쟁 협의':['id','ord','reason','proposal','state'],
 '식단 생산':['id','use_day','people','state'],'업무 이력':['ref','member','kind','details','created']};
 const captions={...titles,reviewer:'결재 회원',revision:'변경 차수',gross:'검수 인정금액',refund:'차액 환불금액',platform_fee:'플랫폼 수수료',pg_fee:'PG 예상 수수료',payable:'지급예정금액',statement:'정산 명세',delivery:'배송 내역',occurred:'배송 시각',proposal:'합의안',details:'처리 내용',use_day:'생산·사용일'};
 for(const [title,keys]of Object.entries(configs)){const list=work[title]||[],box=element('details');box.append(element('summary',title+' ('+list.length+')'));if(list.length)table(box,title,list,keys.map(k=>[k,captions[k]||k,v=>k==='state'?names[v]||v:k==='role'?roles[v]||v:['amount','gross','refund','platform_fee','pg_fee','shipping','insurance','other','payable'].includes(k)?money(v):v??'미확인']));$('workflow-data').append(box);}
}
async function perform(fn){
 if(busy)return;
 busy=true;
 const controls=[...document.querySelectorAll('button'),$('org')];
 const old=controls.map(control=>control.disabled);
 controls.forEach(control=>control.disabled=true);
 try{await fn();}
 catch(error){message(error);}
 finally{
  busy=false;
  controls.forEach((control,index)=>control.disabled=old[index]);
  $('meal-purchase').disabled=!mealId;
 }
}
$('workflow-action').onchange=fields;
$('org').onchange=()=>perform(async()=>{
 try{sessionStorage.setItem('smartnf.business.org:'+accountKey(),org());}catch{/* Storage can be disabled. */}
 mealId='';data={};work={};
 for(const id of ['meal-rows','meal-result','workflow-result','workflow-data','workflow-action','workflow-fields','scan-result','barcode-output']){
  $(id).replaceChildren();
 }
 $('workflow-help').textContent='';
 $('meal-source').textContent='';
 await refresh();addMeal();
});
$('workflow-form').onsubmit=event=>{event.preventDefault();perform(async()=>{const action=$('workflow-action').value,form=Object.fromEntries(new FormData(event.target));for(const key of Object.keys(form))if(form[key]==='')delete form[key];if(action==='reviewJoin')form.member=(work['업체 참여 요청']||[]).find(r=>r.id===form.id)?.member;
if(action==='joinOrg'){form.org=form.targetOrg;delete form.targetOrg;}if(action==='evidenceUpload'){const file=form.file;if(!file||file.size>5000000)throw Error('5MB 이하 증빙 파일을 선택하세요.');form.content=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('파일을 읽지 못했습니다.'));reader.readAsDataURL(file);});form.name=file.name;delete form.file;}const result=await mutate(action,form);if(action==='evidenceDownload'){const blob=new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))],{type:result.mime});const url=URL.createObjectURL(blob),a=element('a');a.href=url;a.download=result.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}else{$('workflow-result').hidden=false;$('workflow-result').textContent=businessSummary(result);}await refresh();message('처리 결과를 확인하세요.');});};
$('refresh-workflows').onclick=()=>perform(refresh);
function addMeal(source={}){const row=element('div',null,'meal-row'),product=element('label','상품'+(source.name?' · '+source.name:''));const select=choose(candidates('purchaseRequest','sku')||[]);select.dataset.key='sku';product.append(select);const quantity=element('label','1인 필요량'),input=element('input');input.type='number';input.step='any';input.min='0.001';input.dataset.key='perPerson';input.value=source.perPerson??'';quantity.append(input);const unit=element('label','단위'),units=choose([['g','g'],['kg','kg'],['ml','mL'],['l','L'],['ea','개']]);units.dataset.key='unit';units.value=source.unit||'g';unit.append(units);const remove=element('button','삭제','secondary');remove.type='button';remove.onclick=()=>{row.remove();mealId='';$('meal-purchase').disabled=true;};row.append(product,quantity,unit,remove);row.oninput=()=>{mealId='';$('meal-purchase').disabled=true;};row.onchange=row.oninput;$('meal-rows').append(row);}
$('meal-add').onclick=()=>addMeal();
$('meal-load').onclick=()=>perform(async()=>{if(!$('meal-consent').checked)throw Error('재료 불러오기 동의 여부를 확인하세요.');const date=$('meal-day').value;if(!date)throw Error('생산·사용일을 선택하세요.');const result=await api('/api/me/business-meal-ingredients?date='+encodeURIComponent(date)+'&consent=true');if(result.error)throw Error(result.error);$('meal-rows').replaceChildren();for(const item of result.ingredients)addMeal(item);$('meal-source').textContent=result.note+(result.ingredients.length?'':' 해당 날짜에 일반 식단 재료가 없습니다.');mealId='';});
$('meal-calculate').onclick=()=>perform(async()=>{const items=[...$('meal-rows').children].map(row=>Object.fromEntries([...row.querySelectorAll('[data-key]')].map(x=>[x.dataset.key,x.value])));const result=await mutate('mealBatch',{people:$('meal-people').value,delivery:$('meal-day').value,items});mealId=result.id;$('meal-result').replaceChildren();table($('meal-result'),'식단 소요량',result['소요량'],[['name','상품'],['needed','총 필요량'],['stock','유효 재고'],['shortage','부족 수량'],['unit','단위'],['packs','구매 포장 수'],['amount','예상금액',money]]);message(result['안내']);});
$('meal-purchase').onclick=()=>perform(async()=>{if(!mealId)throw Error('소요량을 먼저 계산하세요.');const result=await mutate('mealPurchases',{id:mealId});mealId='';await refresh();message('내부 구매 요청 '+result['구매 요청'].length+'건을 등록했습니다. 결재 후 발주하세요.');});
for(const id of ['meal-day','meal-people'])$(id).oninput=()=>{mealId='';$('meal-purchase').disabled=true;};
async function scan(action){const result=await call(action,{barcode:$('scan-token').value});if(action==='barcodeLabel'){$('barcode-output').replaceChildren(element('h4',result.name),element('p',result.id),element('p',result['소비기한']?'소비기한 '+result['소비기한']:''));const img=element('img');img.alt=result.name+' 바코드';img.src='data:image/svg+xml;base64,'+result.svg;$('barcode-output').append(img);$('print-label').disabled=false;}else{$('scan-result').hidden=false;$('scan-result').textContent=businessSummary(result);}}
$('scan-form').onsubmit=e=>{e.preventDefault();perform(()=>scan('scan'));};$('trace').onclick=()=>perform(()=>scan('lotTrace'));$('label').onclick=()=>perform(()=>scan('barcodeLabel'));$('print-label').onclick=()=>window.print();
perform(async()=>{[organizations,directory]=await Promise.all([call('organizations'),call('publicOrganizations')]);$('org').replaceChildren(...organizations.map(r=>new Option(r.name+' · '+(roles[r.role]||r.role),r.id)));const saved=new URLSearchParams(location.search).get('org')||sessionStorage.getItem('smartnf.business.org:'+accountKey());if(organizations.some(r=>r.id===saved))$('org').value=saved;if(!organizations.length){$('work-queue-status').textContent='내가 담당하는 업체가 없습니다.';message('비즈니스 홈에서 업체를 등록하거나 아래에서 기존 업체에 참여 요청하세요.');$('workflow-action').append(new Option('기존 업체 참여 요청','joinOrg'));fields();return;}await refresh();addMeal();$('meal-day').value=new Date().toLocaleDateString('en-CA');});
