import {createShoppingTrends} from './shopping-trends.mjs?v=mypage-summary-20261215';
import {api,accountKey,element,button} from './food-studio-core.js';
import {isCookingWater,loadReference} from './shopping-budget.js?cooking-water-20261214';
import {confirmedChoiceReference,won} from './price-budget.js?actions267';

const sourceLabels = new Map([
 ['MEAL','한 끼 식단'], ['DAY','하루 식단'], ['WEEK','주간 식단'],
 ['MONTH','월간 식단'], ['CHOICE','오늘의 선택'], ['IMPORT','MyRecipe·식단 계획에서 추가']
]);

function cartOptionLabel(list, lists){
 const source=sourceLabels.get(list.sourceKind)||'출처 미확인';
 const matching=lists.filter(other=>other.shoppingDate===list.shoppingDate&&other.sourceKind===list.sourceKind);
 const order=matching.length>1?' · 목록 '+(matching.findIndex(other=>other.id===list.id)+1):'';
 return list.shoppingDate+' · '+source+' · '+list.items.length+'종'+order;
}

function isFoodProduct(ingredient, name){
 const title=String(name??'').normalize('NFKC');
 if(/식기\s*세척기|연수(?:기|\s*장치)|공업용|산업용|제설(?:제|용)|수처리|살균제|세정제|세척제|사료용/.test(title))return false;
 if(!/^(?:(?:정제|꽃|맛|굵은|식용)\s*)?소금$|^(?:천일염|정제염)$/.test(ingredient.trim()))return true;
 return /꽃\s*소금|천일염|정제\s*소금|식용|맛\s*소금|굵은\s*소금|구운\s*소금|요리용|김장(?:용|\s*소금)|조리용|한주\s*소금/.test(title);
}

function rowEstimate(reference){
 if(!reference)return '참고가 미확인';
 const basis=reference.referenceBasis==='PACKAGE'?'포장 기준 약 ':'약 ';
 return basis+won(reference.estimated);
}


if(location.pathname==='/preview/shopping/lists'){
 try{
  const key='smartnf.shopping-store.v1',record=JSON.parse(sessionStorage.getItem(key));
  sessionStorage.removeItem(key);
  const owner=document.querySelector('header[data-account-key]')?.dataset.accountKey;
  if(record?.owner===owner&&record.expires>Date.now()&&typeof record.name==='string'&&typeof record.address==='string'){
   document.querySelector('main h1')?.after(element('p','선택 매장 · '+record.name+' · '+record.address+' · 이번 조회에만 표시'));
  }
 }catch{}
}

const jump=document.querySelector('[data-shopping-jump]');
if(jump){
 const section=document.getElementById('purchase-history');
 const syncJump=()=>{
  const active=section.getBoundingClientRect().top<=Math.min(160,window.innerHeight/3)
    || window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-2&&section.getBoundingClientRect().top<window.innerHeight;
  for(const link of jump.querySelectorAll('a')){
   if((link.hash==='#purchase-history')===active)link.setAttribute('aria-current','location');
   else link.removeAttribute('aria-current');
  }
 };
 window.addEventListener('scroll',syncJump,{passive:true});
 window.addEventListener('resize',syncJump);
 syncJump();
}

const calendarFrame=document.querySelector('[data-shopping-calendar-date]');
if(calendarFrame&&window.parent!==window&&typeof ResizeObserver!=='undefined'){
 const height=()=>window.parent.postMessage({type:'smartnf-shopping-height',height:calendarFrame.scrollHeight+40},location.origin);
 new ResizeObserver(height).observe(calendarFrame);
 height();
}

for(const root of document.querySelectorAll('[data-shopping-source]'))mount(root);
if(location.pathname==='/mypage/shopping/history'){
 const historySummary=document.getElementById('purchase-history-summary');
 if(historySummary)requestAnimationFrame(()=>historySummary.scrollIntoView({block:'start'}));
}

function mount(root){
 const mode=root.dataset.shoppingSource, get=query=>root.querySelector(query);
 const params=new URLSearchParams(location.search);
 const requestedDate=mode==='home'?params.get('date'):null;
 let requestedList=mode==='home'?params.get('listId'):null;
 const summaryOnly=mode==='summary-cart'||mode==='summary-history';
 const history=mode==='history'||mode==='summary-history'||
  (mode==='lists'&&document.querySelector('[data-purchase-history=true]')!==null);
 const inlineHistory=document.querySelector('[data-shopping-source=history]');
 const start=get('[data-start]'), end=get('[data-end]'), status=get('[data-status]');
 const lists=get('[data-lists]'), items=get('[data-items]'), selector=get('[data-lists-label]');
 let highlighted;
 const trend=!calendarFrame&&(mode==='home'||mode==='lists'||history||summaryOnly)
  ?createShoppingTrends(status,history?'history':'cart',summaryOnly):null;
 const period=()=>({from:start.value,to:end.value});
 const endpoint='/api/me/shopping-purchase-records';
 const storePanel=mode==='home'?document.querySelector('[data-inline-store-panel]'):null;
 let handleStoreSelection;
 function closeStorePanel(){
  if(storePanel)storePanel.hidden=true;
  handleStoreSelection=undefined;
 }
 storePanel?.querySelector('[data-close-store]').addEventListener('click',closeStorePanel);
 storePanel?.addEventListener('smartnf:select-store',event=>handleStoreSelection?.(event.detail));
 let writePending=false;
 async function write(list,action,entries,extra={},feedback=status){
  if(writePending)return false;
  writePending=true;
  try{
   await api(endpoint,{listId:list.id,listRevision:list.revision,action,entries,...extra});
   return true;
  }catch(error){feedback.textContent='구매 목록 저장 실패 · '+error.message;return false;}
  finally{writePending=false;}
 }
 function purchaseUrl(value){
  try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}
  catch{return null;}
 }
 let data=[], token=0, selected=new Set(),loadedRange;
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
 const calendarDate=calendarFrame?.dataset.shoppingCalendarDate;
 const rangeKey=(calendarDate?'smartnf.calendar-purchase-range.v1:'+calendarDate+':':summaryOnly?'smartnf.mypage.range:'+mode+':':history?'smartnf.purchase-history-range.v1:':'smartnf.shopping-range.v1:')+accountKey(), form=root.querySelector('form');
 const firstDate=/^\d{4}-\d{2}-\d{2}$/;
 function selectMonth(reference,offset=0){
  const date=new Date(reference.slice(0,7)+'-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+offset);start.value=date.toISOString().slice(0,10);
  date.setUTCMonth(date.getUTCMonth()+1);date.setUTCDate(0);end.value=date.toISOString().slice(0,10);
 }
 function read(key){try{return JSON.parse(sessionStorage.getItem(key));}catch{return null;}}
 function store(key,value){try{sessionStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
 const draft=read(rangeKey);
 if(calendarDate&&firstDate.test(calendarDate)){start.value=calendarDate;end.value=calendarDate;}
 else if(firstDate.test(requestedDate)&&Number.isFinite(Date.parse(requestedDate))){start.value=requestedDate;end.value=requestedDate;}
 else if(firstDate.test(draft?.from)&&firstDate.test(draft?.to)){start.value=draft.from;end.value=draft.to;}else selectMonth(today);
 for(const control of root.querySelectorAll('[data-month]'))control.addEventListener('click',()=>{
  selectMonth(firstDate.test(start.value)?start.value:today,Number(control.dataset.month));form.requestSubmit();
 });
 const label={g:'g',ml:'mL',ea:'개',pack:'팩',bag:'봉',bottle:'병'};
 function compare(list,index){
  return '/preview/shopping/compare?'+new URLSearchParams({listId:list.id,entryNo:index,listRevision:list.revision,ingredient:list.items[index].name});
 }
 function productKey(list,index){return "smartnf.purchase-product:"+JSON.stringify([accountKey(),list.id,list.revision,index]);}
 function remember(list){
  store('smartnf.shopping-selection.v1',{account:accountKey(),id:list.id,revision:list.revision,entries:[...selected]});
 }
 async function draw(notice){
  if(history)return;
  if(loadedRange)trend?.update(data,loadedRange);
  const seq=++token, list=data.find(row=>row.id===lists.value);
  closeStorePanel();
  items.replaceChildren();selected=new Set();
  if(!list)return;
  store(rangeKey,{from:start.value,to:end.value,list:list.id});
  const prior=read('smartnf.shopping-selection.v1');
  if(prior?.account===accountKey()&&prior.id===list.id&&prior.revision===list.revision&&Array.isArray(prior.entries))
   selected=new Set(prior.entries.filter(index=>Number.isInteger(index)&&list.items[index]));
  const heading=element('header',undefined,'shopping-list-heading');
  heading.append(element('h3',list.shoppingDate+' 예정 · '+list.items.length+'종'),
   element('p','식단 사용 기간 '+list.sourceFrom+' ~ '+list.sourceTo));
  items.append(heading);
  let choices=[],choiceLookupFailed=false;
  try {choices=await api('/api/me/shopping-products?listId='+encodeURIComponent(list.id));}
  catch(error){choiceLookupFailed=true;if(seq===token)status.textContent='선택 상품 조회 실패 · '+error.message;}
  if(seq!==token)return;
  let records=[];
  if(mode==='home'||mode==='lists'||(mode==='online'&&new URLSearchParams(location.search).has('embedded'))){
   try{records=await api(endpoint+'?'+new URLSearchParams({listId:list.id,history:String(history)}));}
   catch(error){if(seq===token)status.textContent='구매 목록을 불러오지 못했습니다. '+error.message;return;}
   if(seq!==token)return;
  }
  const returnStore=mode==='home'?read('smartnf.shopping-store-return.v2'):null;
  if(returnStore?.owner===accountKey()&&returnStore.listId===list.id&&returnStore.revision===list.revision){
   const entries=returnStore.entries.filter(index=>Number.isInteger(index)&&list.items[index]&&!isCookingWater(list.items[index].name)).map(entryNo=>({entryNo}));
   if(entries.length&&await write(list,'STORE',entries,{storeName:returnStore.name,storeAddress:returnStore.address})){
    sessionStorage.removeItem('smartnf.shopping-store-return.v2');
    if(seq===token)await draw({message:returnStore.name+'에 구매할 품목을 담았습니다.'});
    return;
   }
  }
  const byEntry=new Map(records.map(record=>[record.entryNo,record]));
  if(mode==='home'||mode==='lists'&&!history){
   const remaining=list.items.filter((item,index)=>!isCookingWater(item.name)&&byEntry.get(index)?.quantity==null).length;
   heading.firstChild.textContent=list.shoppingDate+' 예정 · 구매 대상 '+remaining+'종';
  }
  function purchaseForm(entryNo,onCancel){
    const record=byEntry.get(entryNo)||{entryNo,revision:null};
    const item=list.items[entryNo];
    const choice=choices.find(row=>row.entryNo===entryNo&&!row.stale);
    const unit=item.grams>0?'g':item.quantities?.[0]?.unit||'ea';
    const defaultUnit=choice&&!record.storeName?'pack':unit;
    const form=element('form',undefined,'shopping-source-controls');
    const product=element('input');
    const lastProduct=read(productKey(list,entryNo));
    Object.assign(product,{type:'text',maxLength:300,value:(typeof lastProduct==='string'?lastProduct:lastProduct?.name)||choice?.productName||item.name,required:true});
    const channel=element('select'),vendor=element('input');
    channel.required=true;
    for(const [value,name] of [['','선택'],['ONLINE','온라인 구매'],['STORE','매장 구매']]){
     const option=element('option',name);option.value=value;channel.append(option);
    }
    const knownVendor=lastProduct?.vendor||choice?.merchant||'';
    channel.value=record.storeName?'STORE':knownVendor?'ONLINE':'';
    Object.assign(vendor,{maxLength:120,required:true,value:channel.value==='STORE'?record.storeName:knownVendor});
    channel.addEventListener('change',()=>{vendor.value=channel.value==='STORE'?record.storeName||'':knownVendor;});
    const quantity=element('input'),amount=element('input'),units=element('select'),date=element('input');
    const purchaseToday=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    Object.assign(date,{type:'date',required:true,min:'1900-01-01',max:purchaseToday,value:purchaseToday});
    Object.assign(quantity,{type:'number',min:'0.001',max:'10000000',step:'0.001',required:true,value:record.quantity??''});
    Object.assign(amount,{type:'number',min:'0',max:'100000000',step:'1',required:true,value:record.totalWon??''});
    for(const [value,name] of Object.entries(label)){const option=element('option',name);option.value=value;units.append(option);}
    units.value=record.unit||defaultUnit;
    for(const [text,control] of [['구매 방식',channel],['구매처',vendor],['구매 상품명',product],['구매일',date],['구매 수량',quantity],['구매 단위',units],['품목 총금액(원)',amount]]){
     const field=element('label',text);field.append(control);form.append(field);
    }
    const save=element('button',onCancel?'구매 내역 저장':'구매 완료','ui-button');save.type='submit';
    const feedback=element('p');
    feedback.setAttribute('role','status');
    form.append(save);
    if(onCancel)form.append(button('취소',()=>{if(!writePending)onCancel();}));
    form.append(feedback);
    form.addEventListener('submit',async event=>{
     event.preventDefault();
     if(writePending)return;
     if(!vendor.value.trim()){feedback.textContent='구매처를 입력하세요.';vendor.focus();return;}
     if(!product.value.trim()){feedback.textContent='구매 상품명을 입력하세요.';product.focus();return;}
     save.disabled=true;
     try{
      const saved=await write(list,'ACTUAL',[{entryNo:record.entryNo,revision:record.revision,quantity:Number(quantity.value),totalWon:Number(amount.value),unit:units.value,purchaseDate:date.value,productName:product.value.trim(),purchaseChannel:channel.value,purchaseVendor:vendor.value.trim()}],{},feedback);
      if(saved&&seq===token){
       await draw({message:item.name+' 구매 완료했습니다.'});
       inlineHistory?.dispatchEvent(new CustomEvent('smartnf:purchase-saved',{detail:{
        date:date.value,listId:list.id,entryNo,revision:list.revision
       }}));
      }
     }finally{save.disabled=false;}
    });
    return form;
  }
  if(mode==='lists'){
   const saved=list.items.flatMap((item,entryNo)=>{
    const record=byEntry.get(entryNo);
    return isCookingWater(item.name) ? [] : [record||{entryNo,revision:null}];
   });
   if(typeof notice?.message==='string')status.textContent=notice.message;
   if(!saved.length){items.append(element('p','장바구니가 비어 있습니다. 내 장보기에서 품목을 담아 주세요.'));return;}
   for(const record of saved){
    const item=list.items[record.entryNo];
    const choice=choices.find(row=>row.entryNo===record.entryNo&&!row.stale);
    const row=element('article',undefined,'purchase-card');
    row.append(element('h3',item.name),element('p','필요량 '+(item.grams>0?item.grams+'g':(item.quantities||[]).map(q=>q.amount+label[q.unit]).join(' · '))));
    if(record.storeName)row.append(element('p',record.storeName+(record.storeAddress?' · '+record.storeAddress:'')));
    else if(choice)row.append(element('p',choice.productName+' · '+(choice.packageAmount??choice.packGrams)+(label[choice.quantityUnit]||'g')+'/포장'));
    if(record.quantity!=null){
     row.append(element('span','구매 완료','shopping-badge'));
    }else{
     row.append(purchaseForm(record.entryNo));
    }
    items.append(row);
   }
   return;
  }
  if(mode==='online'&&new URLSearchParams(location.search).has('embedded'))choices=choices.filter(choice=>byEntry.get(choice.entryNo)?.quantity===null&&selected.has(choice.entryNo));
  if(mode!=='home'){
   fillSellerSelect(list,selected);
   const sellers=new Map();
   for(const choice of choices.filter(row=>!row.stale)){
    if(!sellers.has(choice.merchant))sellers.set(choice.merchant,[]);
    sellers.get(choice.merchant).push(choice);
   }
   if(!sellers.size&&!choiceLookupFailed)items.append(element('p','이 목록에 확정한 상품이 없습니다.','shopping-status'));
   for(const [merchant,rows] of sellers){
    const section=element('section',undefined,mode==='online'?'shopping-merchant':'shopping-record');
    const amount=rows.reduce((total,row)=>total+Number(row.price)*row.packs,0);
    section.append(element('h3',merchant),element('p',rows.length+'개 상품 · 상품금액 '+
     (Number.isFinite(amount)?amount.toLocaleString('ko-KR')+'원':'확인 필요')+' · 배송비 미확인'));
    for(const choice of rows){
     const row=element('article',undefined,'shopping-source-row');
     row.append(element('strong',choice.productName),
      element('span',[choice.packageAmount??choice.packGrams,label[choice.quantityUnit||'g'],choice.packs+'포장',
       (Number(choice.price)*choice.packs).toLocaleString('ko-KR')+'원','배송비 확인 필요',choice.checkedAt].join(' · ')));
     if(mode==='online'){
      const href=globalThis.SmartNFSellers.productURL(choice.url);
      if(href){
       const link=element('a','상품 상세 열기');link.href=href;link.target='_blank';link.rel='noopener noreferrer';row.append(link);
      }else{
       const sites=globalThis.SmartNFSellers.entries(choice.productName);
       const normalize=value=>String(value).replace(/\s/g,'').toLowerCase();
       const merchantLabel=normalize(merchant);
       const fallback=sites.find(site=>merchantLabel&&normalize(site.name).startsWith(merchantLabel))||sites[0];
       const link=element('a',fallback.action==='상품 검색'?'상품명으로 검색':fallback.action+' 열기');link.href=fallback.url;link.target='_blank';link.rel='noopener noreferrer';row.append(link);
      }
     }else row.append(element('span','선택 저장 · 결제 미기록','shopping-badge'));
     if(list.items[choice.entryNo]){
      const change=element('a','비교에서 선택 변경');change.href=compare(list,choice.entryNo);row.append(change);
     }
     section.append(row);
    }
    items.append(section);
   }
   return;
  }
  const all=button('전체 선택',()=>{
   const boxes=[...items.querySelectorAll('input[type=checkbox]:not(:disabled)')], enable=boxes.some(box=>!box.checked);
   for(const box of boxes){box.checked=enable;}
   selected=new Set(enable?boxes.map(box=>Number(box.value)):[]);update();
  });
  const actions=element('div',undefined,'shopping-source-controls shopping-inline-actions'),count=element('span');
  const statusLine=element('p');statusLine.setAttribute('role','status');
  const panel=element('section',undefined,'shopping-inline-purchase');panel.hidden=true;
  const results=element('div',undefined,'shopping-online-results'), provider=element('select'),seller=element('select');
  for(const [value,name] of [['KAKAO','쇼핑 검색'],['DANAWA','다나와'],['ENURI','에누리'],['OASIS','오아시스'],['EMART','이마트'],['LOTTE','롯데마트'],['HOMEPLUS','홈플러스']]){
   const option=element('option',name);option.value=value;provider.append(option);
  }
  const headingText=element('h3');
  const choicePicker=element('select'),choiceLabel=element('label','구매할 품목');
  const sellerLabel=element('label','판매처');
  choiceLabel.append(choicePicker);sellerLabel.append(seller);
  choicePicker.addEventListener('change',()=>showComparison(Number(choicePicker.value)));
  seller.addEventListener('change',renderProducts);
  const advanced=element('details'), query=element('input');
  advanced.append(element('summary','검색 설정'));
  const providerLabel=element('label','검색처'),queryLabel=element('label','검색어');
  query.type='search';query.maxLength=100;
  providerLabel.append(provider);queryLabel.append(query);
  const close=button('닫기',()=>closePanel());
  const search=button('다시 조회',()=>void searchProducts());
  const tools=element('div',undefined,'shopping-source-controls');
  tools.append(choiceLabel,sellerLabel,close);
  const searchSettings=element('div',undefined,'shopping-source-controls');
  searchSettings.append(providerLabel,queryLabel,search);
  advanced.append(searchSettings);
  panel.append(headingText,tools,advanced,results);
  let currentEntry=null,searchVersion=0,foundProducts=[];
  function closePanel(){searchVersion++;panel.hidden=true;search.disabled=false;results.replaceChildren();}
  function openCompare(){
   closeStorePanel();
   const index=Math.min(...selected);
   if(!Number.isFinite(index))return;
   choicePicker.replaceChildren(...[...selected].sort((a,b)=>a-b).map(entry=>{
    const option=element('option',list.items[entry].name);option.value=entry;return option;
   }));
   showComparison(index);
  }
  function showComparison(index){
   if(!selected.has(index))return;
   currentEntry=index;
   choicePicker.value=index;
   query.value=list.items[index].name;
   headingText.textContent=list.items[index].name+' 온라인 구매';
   panel.hidden=false;
   panel.scrollIntoView({block:'nearest'});
   void searchProducts();
  }
  async function searchProducts(){
   const version=++searchVersion;
   if(currentEntry==null)return;
   const keyword=query.value.trim();
   if(!keyword){results.textContent='검색어를 입력해 주세요.';return;}
   search.disabled=true;seller.disabled=true;results.textContent='판매 상품을 조회하고 있습니다…';
   try{
    const response=await api('/api/me/ingredient-products?'+new URLSearchParams({query:keyword,provider:provider.value}));
    if(seq!==token||version!==searchVersion)return;
    foundProducts=response.products.filter(product=>isFoodProduct(list.items[currentEntry].name,product.name));
    const all=element('option','전체 판매처');all.value='';
    seller.replaceChildren(all);
    for(const name of [...new Set(foundProducts.map(merchantName))].sort((a,b)=>a.localeCompare(b,'ko'))){
     const option=element('option',name);option.value=name;seller.append(option);
    }
    seller.value='';
    renderProducts();
   }catch(error){if(seq===token&&version===searchVersion)results.textContent=error.message;}
   finally{if(version===searchVersion){search.disabled=false;seller.disabled=false;}}
  }
  function merchantName(product){return product.merchant||product.provider||'판매처 미확인';}
  function sortPrice(product){return Number(product.price)>0?Number(product.price):Infinity;}
  function renderProducts(){
   const visible=foundProducts.filter(product=>!seller.value||merchantName(product)===seller.value)
    .sort((a,b)=>sortPrice(a)-sortPrice(b)||a.name.localeCompare(b.name,'ko'));
   results.replaceChildren();
   if(!visible.length){results.textContent='조회된 상품이 없습니다. 검색 설정에서 검색어나 검색처를 바꿔 보세요.';return;}
   for(const product of visible)renderProduct(product,currentEntry);
  }
  function renderProduct(product,index){
   const card=element('article',undefined,'shopping-online-product');
   const row=element('div',undefined,'shopping-online-row'),url=purchaseUrl(product.url);
   const price=Number(product.price);
   row.append(element('strong',product.name),element('span',merchantName(product)),
    element('span',price>0?'판매 표시가격 '+won(price):'판매 표시가격 미확인'));
   if(url){
    const link=element('a','판매처 연결');
    Object.assign(link,{href:url,target:'_blank',rel:'noopener noreferrer'});
    const rememberProduct=()=>store(productKey(list,index),{name:String(product.name??'').slice(0,300),vendor:merchantName(product).slice(0,120)});
    link.addEventListener('click',rememberProduct);
    link.addEventListener('auxclick',event=>{if(event.button===1)rememberProduct();});
    row.append(link);
   }
   card.append(row);results.append(card);
  }
  const online=button('온라인 구매',()=>openCompare(),'ui-button');
  const stores=button('매장 구매',()=>{
   if(!storePanel||!selected.size)return;
   closePanel();
   handleStoreSelection=async store=>{
    if(seq!==token||storePanel.hidden||writePending)return;
    const entries=[...selected].map(entryNo=>({entryNo}));
    if(!entries.length)return;
    const feedback=storePanel.querySelector('#store-selection');
    store.onPending();
    feedback.textContent='선택한 품목에 매장을 연결하고 있습니다.';
    const saved=await write(list,'STORE',entries,{storeName:store.name,storeAddress:store.address},feedback);
    if(!saved){store.onError();return;}
    if(seq===token)await draw({message:store.name+'에 구매할 품목 '+entries.length+'개를 연결했습니다.',store});
   };
   storePanel.hidden=false;
   storePanel.dispatchEvent(new Event('smartnf:open-store-map'));
   storePanel.scrollIntoView({block:'nearest'});
  });
  function update(){
   const available=list.items.filter((item,index)=>!isCookingWater(item.name)&&byEntry.get(index)?.quantity==null).length;
   count.textContent=selected.size+'개 선택';all.textContent=available>0&&selected.size===available?'전체 해제':'전체 선택';
   online.disabled=!selected.size;
   stores.disabled=!storePanel||!selected.size;
   closeStorePanel();
   if(!panel.hidden)closePanel();
   remember(list);
  }
  actions.append(all,count,online,stores);items.append(actions);
  let openEditor=null,openTrigger=null;
  function closeEditor(){
   openEditor?.remove();
   openTrigger?.setAttribute('aria-expanded','false');
   openEditor=null;openTrigger=null;
  }
  function rowEditor(row,item,index,quantities,purchased){
   const controls=element('div',undefined,'shopping-source-controls');
   if(purchased){
    for(const label of ['수정','삭제']){
     const control=element('button',label);
     control.type='button';control.disabled=true;
     controls.append(control);
    }
    return controls;
   }
   const edit=button('수정',()=>{
    if(writePending)return;
    const alreadyOpen=openEditor?.dataset.entry===String(index);
    closeEditor();
    if(alreadyOpen)return;
    const form=element('form',undefined,'shopping-source-controls purchase-card');
    form.dataset.entry=String(index);
    const name=element('input'),amount=element('input'),unit=element('select'),source=element('select');
    Object.assign(name,{required:true,maxLength:200,value:item.name});
    Object.assign(amount,{type:'number',required:true,min:'0.001',max:'10000000',step:'0.001'});
    for(const q of quantities){const option=element('option',q.amount+(label[q.unit]||q.unit));option.value=q.unit;source.append(option);}
    for(const [value,text] of Object.entries(label)){const option=element('option',text);option.value=value;unit.append(option);}
    function setQuantity(){
     const current=quantities.find(q=>q.unit===source.value)||quantities[0];
     source.value=current.unit;unit.value=current.unit;amount.value=current.amount;
    }
    setQuantity();source.addEventListener('change',setQuantity);
    const feedback=element('p');feedback.setAttribute('role','status');
    for(const [text,input] of [['재료명',name],['수정할 현재 단위',source],['필요량',amount],['단위',unit]]){
     const field=element('label',text);field.append(input);form.append(field);
     if(input===source&&quantities.length===1)field.hidden=true;
    }
    const save=element('button','변경 저장','ui-button');save.type='submit';
    const cancel=button('취소',()=>{if(writePending)return;closeEditor();edit.focus();});
    form.append(save,cancel,feedback);
    form.addEventListener('submit',async event=>{
     event.preventDefault();
     if(!name.value.trim()){feedback.textContent='재료명을 입력하세요.';name.focus();return;}
     save.disabled=true;
     try{await commitItem(index,{name:name.value.trim(),amount:Number(amount.value),unit:unit.value,previousUnit:source.value},feedback);}
     finally{save.disabled=false;}
    });
    openEditor=form;row.after(form);name.focus();
   });
   edit.disabled=!quantities.length;
   const remove=button('삭제',async()=>{
    if(writePending||!window.confirm(item.name+'을(를) 이 장바구니에서 삭제할까요?'))return;
    await commitItem(index,{remove:true},statusLine);
   });
   remove.disabled=list.items.length<=1;
   if(remove.disabled)remove.title='마지막 재료는 MyPage에서 목록 단위로 삭제할 수 있습니다.';
   controls.append(edit,remove);
   if(!isCookingWater(item.name)){
    const complete=button('구매 완료',()=>{
     if(writePending)return;
     const alreadyOpen=complete.getAttribute('aria-expanded')==='true';
     closeEditor();
     if(alreadyOpen)return;
     const form=purchaseForm(index,()=>{closeEditor();complete.focus();});
     form.classList.add('purchase-card');
     form.setAttribute('aria-label',item.name+' 구매 내역');
     complete.setAttribute('aria-expanded','true');
     openEditor=form;openTrigger=complete;
     row.after(form);
     form.querySelector('input').focus();
    });
    complete.setAttribute('aria-expanded','false');
    controls.append(complete);
   }
   return controls;
  }
  let pendingEdit;
  async function commitItem(index,change,feedback){
   if(writePending)return;
   writePending=true;
   let errorBody;
   const signature=JSON.stringify([list.id,list.revision,index,change]);
   if(pendingEdit?.signature!==signature)pendingEdit={signature,id:crypto.randomUUID()};
   try{
    const saved=await api(endpoint+'/item/edit',{listId:list.id,listRevision:list.revision,entryNo:index,requestId:pendingEdit.id,...change,remove:change.remove===true},undefined,response=>{
     if(!response.ok)errorBody=response.clone().json().catch(()=>null);
    });
    pendingEdit=null;
    data=data.map(row=>row.id===saved.id?saved:row);
    const option=[...lists.options].find(entry=>entry.value===saved.id);
    if(option)option.textContent=cartOptionLabel(saved,data);
    const selection=read('smartnf.shopping-selection.v1');
    if(selection?.id===saved.id&&selection.revision===list.revision){
     const entries=change.remove?selection.entries.filter(entry=>entry!==index).map(entry=>entry>index?entry-1:entry):selection.entries;
     store('smartnf.shopping-selection.v1',{...selection,entries,revision:saved.revision});
    }
    if(seq===token)await draw({message:change.remove?'재료를 삭제했습니다.':saved.revision===list.revision?'변경된 내용이 없습니다.':'재료를 수정했습니다.'});
   }catch(error){
    if(error.status>=400&&error.status<500)pendingEdit=null;
    const body=await errorBody;
    const reason=typeof body?.message==='string'?body.message:typeof body?.detail==='string'?body.detail:'';
    feedback.textContent=error.status===404?'수정 저장 경로를 찾지 못했습니다. 최신 파일을 적용한 뒤 개발 서버를 재시작해 주세요.'
     :reason||(error.status?'변경 저장 실패 (HTTP '+error.status+') · '+error.message:error.message);
   }
   finally{writePending=false;}
  }
  const storeGroups=new Map();
  for(const [index,item] of list.items.entries()){
   const record=byEntry.get(index);
   const key=JSON.stringify([record?.storeName||'',record?.storeAddress||'']);
   if(!storeGroups.has(key))storeGroups.set(key,{name:record?.storeName,address:record?.storeAddress,entries:[]});
   storeGroups.get(key).entries.push([index,item]);
  }
  for(const group of [...storeGroups.values()].sort((a,b)=>Number(Boolean(b.name))-Number(Boolean(a.name)))){
   const section=element('section',undefined,'shopping-cart-group');
   const remaining=group.entries.filter(([index,item])=>!isCookingWater(item.name)&&byEntry.get(index)?.quantity==null).length;
   section.append(element('h3',(group.name||'매장 미지정')+' · 남은 품목 '+remaining+'개'));
   if(group.address)section.append(element('p',group.address));
   items.append(section);
   renderCartRows(group.entries,section);
   if(notice?.store&&notice.store.name===group.name&&notice.store.address===(group.address||'')){
    const heading=section.firstElementChild;
    heading.tabIndex=-1;
    heading.focus({preventScroll:true});
    section.scrollIntoView({block:'nearest'});
   }
  }
  function renderCartRows(entries,section){
   for(const [index,item] of entries){
    const record=byEntry.get(index),purchased=record?.quantity!=null;
    const row=element('article',undefined,'shopping-source-row'),field=element('label'),box=element('input');
    box.type='checkbox';box.value=String(index);box.checked=selected.has(index);
    box.addEventListener('change',()=>{if(box.checked)selected.add(index);else selected.delete(index);update();});
    field.append(box,element('strong',item.name));
    const quantities=[...(Number(item.grams)>0?[{amount:item.grams,unit:'g'}]:[]),...(item.quantities||[]).filter(q=>q.unit!=='g')];
    const choice=choices.find(row=>row.entryNo===index&&!row.stale);
    const cookingWater=isCookingWater(item.name);
    box.disabled=cookingWater||purchased;box.checked=!box.disabled&&box.checked;
    if(box.disabled)selected.delete(index);
    const price=element('span',cookingWater?'기본 재료':'예상가격 확인 중…','shopping-row-estimate');
    const priceCell=element('div');
    if(!purchased)priceCell.append(price);
    row.append(field,element('span',quantities.map(q=>q.amount+label[q.unit]).join(' · ')||'필요량 확인 필요'),priceCell);
    if(purchased){
     priceCell.append(element('span','구매 완료','shopping-badge'));
    }else if(!cookingWater){
     const detail=record?.storeName||choice?.productName||'구매 예정';
     const saved=element('small',detail);saved.style.display='block';priceCell.append(saved);
    }
    priceCell.append(rowEditor(row,item,index,quantities,purchased));
    section.append(row);
    if(cookingWater||purchased)continue;
    void loadReference(item).then(outcome=>{
     if(seq!==token)return;
     const reference=outcome?.reference || confirmedChoiceReference(choice,item);
     price.textContent=rowEstimate(reference);
    }).catch(()=>{if(seq===token)price.textContent='참고가 확인 실패';});
   }
  }
  if(notice?.message)statusLine.textContent=notice.message;
  items.append(statusLine,panel);
  update();
 }
 const manual=mode==='home'&&document.querySelector('[data-manual-grocery]');
 if(manual){
  let pendingItem=null;
  manual.addEventListener('submit',async event=>{
   event.preventDefault();
   const feedback=document.querySelector('[data-manual-status]');
   const list=data.find(row=>row.id===lists.value);
   if(!list){feedback.textContent='재료를 추가할 장보기 목록을 먼저 선택하세요.';return;}
   const fields=new FormData(manual),submit=manual.querySelector('button');
   const input={listId:list.id,listRevision:list.revision,name:String(fields.get('ingredientName')).trim(),amount:Number(fields.get('amount')),unit:fields.get('unit')};
   if(!input.name){feedback.textContent='재료명을 입력하세요.';return;}
   const signature=JSON.stringify(input);
   if(pendingItem?.signature!==signature)pendingItem={signature,requestId:crypto.randomUUID()};
   submit.disabled=true;
   try{
    const saved=await api(endpoint+'/item',{...input,requestId:pendingItem.requestId});
    pendingItem=null;
    data=data.map(row=>row.id===saved.id?saved:row);
    const option=[...lists.options].find(entry=>entry.value===saved.id);
    if(option)option.textContent=cartOptionLabel(saved,data);
    const selection=read('smartnf.shopping-selection.v1');
    if(selection?.id===saved.id&&selection.revision===list.revision)store('smartnf.shopping-selection.v1',{...selection,revision:saved.revision});
    manual.reset();feedback.textContent=input.name+'을(를) 추가했습니다.';
    if(lists.value===saved.id)await draw();
   }catch(error){feedback.textContent=error.message;}
   finally{submit.disabled=false;}
  });
 }
 const undated=get('[data-undated]'),channelFilter=get('[data-purchase-channel]');
 channelFilter?.addEventListener('change',()=>form.requestSubmit());
 undated?.addEventListener('change',()=>form.requestSubmit());
 lists?.addEventListener('change',draw);
 if(mode==='history')root.addEventListener('smartnf:purchase-saved',event=>{
  highlighted=event.detail;
  if(undated)undated.checked=false;
  if(channelFilter)channelFilter.value='';
  selectMonth(highlighted.date,0);
  form.requestSubmit();
  window.history.replaceState(window.history.state,'','#purchase-history');
  document.getElementById('purchase-history')?.scrollIntoView();
 });
 form.addEventListener('submit',async event=>{
  event.preventDefault();const seq=++token;closeStorePanel();items.replaceChildren();if(selector)selector.hidden=true;
  trend?.clear();
  loadedRange=null;
  const days=(Date.parse(end.value+'T12:00:00Z')-Date.parse(start.value+'T12:00:00Z'))/86400000;
  if(!Number.isFinite(days)||days<0||days>62){status.textContent='시작일과 종료일을 63일 이내로 선택하세요.';return;}
  if(history){
   const range=period();
   const showUndated=Boolean(undated?.checked);
   store(rangeKey,range);
   status.textContent='구매내역을 조회하고 있습니다.';
   try{
    const results=await api(endpoint+'?'+new URLSearchParams({...range,undated:String(showUndated)}));
    const records=results.filter(record=>!channelFilter?.value||record.purchaseChannel===channelFilter.value);
    if(seq!==token)return;
    if(!showUndated)trend?.update(records,range);
    status.textContent=records.length?records.length+'개 품목':showUndated?'구매일이 미기록된 내역이 없습니다.':'이 기간에 구매한 품목이 없습니다.';
    if(summaryOnly&&!showUndated)return;
    const groups=new Map();
    for(const record of records){
     const modeName={ONLINE:'온라인 구매',STORE:'매장 구매'}[record.purchaseChannel]||'구매 방식 미기록';
     const vendor=record.purchaseVendor||(record.purchaseChannel==='STORE'?record.storeName:null);
     const key=vendor?modeName+' · '+vendor:modeName;
     if(!groups.has(key)){
      const section=element('section',undefined,'shopping-history-group');
      section.append(element('h3',key));items.append(section);groups.set(key,section);
     }
     const row=element('article',undefined,'purchase-card');
     row.append(element('h3',record.productName||record.ingredientName),
      element('p',(record.purchaseDate||'구매일 미기록')+' · '+record.quantity+(label[record.unit]||record.unit)+' · '+won(record.totalWon)));
     groups.get(key).append(row);
     if(highlighted&&record.listId===highlighted.listId&&record.entryNo===highlighted.entryNo&&record.listRevision===highlighted.revision){
      row.classList.add('shopping-recent-purchase');
      row.tabIndex=-1;
      row.focus({preventScroll:true});
     }
    }
    highlighted=undefined;
   }catch(error){if(seq===token)status.textContent=error.message;}
   return;
  }
  status.textContent='장보기 목록을 조회하고 있습니다.';
  try{
   const range=period();
   const value=await api('/api/me/shopping-lists?'+new URLSearchParams(range));
   if(seq!==token)return;
   data=value.lists;loadedRange=range;trend?.update(data,range);
   if(summaryOnly){
    store(rangeKey,range);
    status.textContent=data.length?data.length+'개 장바구니'+(value.truncated?' · 더 좁은 기간으로 조회할 수 있습니다.':''):'이 기간의 장바구니가 없습니다.';
    return;
   }
   lists.replaceChildren(...data.map(list=>{const option=element('option',cartOptionLabel(list,data));option.value=list.id;return option;}));
   const saved=read(rangeKey), preferred=requestedList||saved?.list;
   if(data.some(list=>list.id===preferred))lists.value=preferred;
   requestedList=null;
   store(rangeKey,{from:start.value,to:end.value,list:lists.value});selector.hidden=!data.length;
   status.textContent=data.length?data.length+'개 '+(mode==='home'||mode==='lists'&&!history?'장바구니':'목록')+(value.truncated?' · 더 좁은 기간으로 조회할 수 있습니다.':''):'이 기간의 장보기 목록이 없습니다.';
   if(data.length)void draw();else fillSellerSelect();
  }catch(error){if(seq===token)status.textContent=[401,403].includes(error.status)?'로그인 후 장보기 목록을 조회할 수 있습니다.':error.message;}
 });
 if(accountKey()&&accountKey()!=='anonymous')form.requestSubmit();
 else status.textContent='로그인 후 본인의 장보기 목록을 조회할 수 있습니다.';
}


const sellerQuery=document.getElementById('seller-query');
const sellerSelect=document.getElementById('seller-ingredient');
function renderSellers(){
 if(!sellerQuery)return;
 const directory=document.getElementById('seller-directory');
 directory.replaceChildren();
 for(const seller of globalThis.SmartNFSellers.entries(sellerQuery.value)){
  const link=element('a',undefined,'shopping-seller'),icon=element('img'),copy=element('span');
  icon.src=seller.origin+'/favicon.ico';icon.width=32;icon.height=32;icon.alt='';icon.loading='lazy';icon.referrerPolicy='no-referrer';
  icon.addEventListener('error',()=>{icon.hidden=true;});
  copy.append(element('strong',seller.name),element('small',seller.action+' · '+(seller.collection?'상품 조회 지원':'외부 연결')));
  link.append(icon,copy);link.href=seller.url;link.rel='noopener noreferrer';link.target='_blank';
  directory.append(link);
 }
}
function fillSellerSelect(list,selected){
 if(!sellerSelect)return;
 const previous=sellerSelect.value;
 const blank=element('option','재료 선택');blank.value='';
 sellerSelect.replaceChildren(blank);
 for(const [index,item] of (list?.items||[]).entries()){
  if(selected?.size&&!selected.has(index))continue;
  const option=element('option',item.name);option.value=item.name;sellerSelect.append(option);
 }
 if([...sellerSelect.options].some(option=>option.value===previous))sellerSelect.value=previous;
 sellerSelect.hidden=false;
}
sellerQuery?.addEventListener('input',renderSellers);
sellerSelect?.addEventListener('change',()=>{sellerQuery.value=sellerSelect.value;renderSellers();});
if(sellerSelect)fillSellerSelect();
renderSellers();
