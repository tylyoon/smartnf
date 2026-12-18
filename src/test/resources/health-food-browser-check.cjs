'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const [browser, temp, origin] = process.argv.slice(2);
const profile = path.join(temp, 'profile');
const edge = spawn(browser, [
 '--headless','--disable-gpu','--disable-software-rasterizer','--no-first-run','--disable-breakpad','--disable-crash-reporter',
 '--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'
],{stdio:'ignore',windowsHide:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){
 for(let i=0;i<200;i++){
  try{const result=await check();if(result)return result;}catch{}
  await sleep(75);
 }
 throw Error(label);
}
async function inspect(page){
 const q=selector=>document.querySelector(selector);
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function until(predicate,label){
  for(let i=0;i<180;i++){if(predicate())return;await sleep(50);}
  throw Error(label);
 }
 const check=(ok,label)=>{if(!ok)throw Error(label);};
 const categoryPhotos=total=>{
  const images=[...document.querySelectorAll('#fn-categories img')];
  return images.length===total&&images.every(img=>img.complete&&img.naturalWidth>0);
 };
 const reviewPhoto=()=>{
  const card=q('[data-category=review]'),image=card.querySelector('img');
  const sibling=q('#fn-categories [data-category]:not([data-category=""]):not([data-category=review]) img');
  check(image.getAttribute('src')==='/images/food-catalog/food-classification-review.webp'&&image.naturalWidth===640&&image.naturalHeight===360,'approved review image decoded');
  check(card.querySelector('strong').textContent==='분류 확인 필요'&&/^\d[\d,]*건$/.test(card.querySelector('small').textContent),'review name and count');
  check(getComputedStyle(image).objectFit===getComputedStyle(sibling).objectFit&&getComputedStyle(image.parentElement).borderRadius===getComputedStyle(sibling.parentElement).borderRadius,'common category thumbnail styles');
  const frame=image.parentElement.getBoundingClientRect(),other=sibling.parentElement.getBoundingClientRect();
  check(Math.abs(frame.width-other.width)<1&&Math.abs(frame.height-other.height)<1,'common category thumbnail dimensions');
  check(q('#fn-category-credits').textContent.includes('AI 생성 이미지 (ChatGPT, 2026-12-03)'),'generated image credit');
 };
 async function openCard(card){
  const button=card.querySelector('.food-representative-toggle');
  button.click();
  check(button.getAttribute('aria-expanded')==='true','accordion did not open');
  const choices=card.querySelector('.food-major-types');if(!choices.hidden){const options=[...choices.querySelectorAll('button')];(options.find(button=>button.textContent.startsWith('등심'))||options.find(button=>button.textContent.startsWith('차돌박이'))||options[0]).click();}
  check(!card.querySelector('input[type=radio]'),'no original record radios');
 }
 function openTray(){
  const tray=q('details.fc-tray');
  if(!tray.open)tray.querySelector('summary').click();
  check(tray.open&&q('#food-plan-save').getClientRects().length,'selection panel access');
 }
 if(page==='recommendations'){
  await until(()=>q('[data-criterion-topic=bp] .food-gauge-arc')&&q('#fc-recommend .food-representative'),'initial criteria and recommendations');
  check(document.querySelectorAll('#fc-recommend .food-representative').length===5&&!q('#fc-review-choice'),'five ranked foods without AI review');
  const categoryCounts=[...document.querySelectorAll('#fc-filters [data-recommend-category]')]
   .map(button=>Number(button.querySelector('small').textContent.replace(/[^0-9]/g,'')));
  check(categoryCounts.length>1&&categoryCounts[0]===categoryCounts.slice(1).reduce((sum,count)=>sum+count,0),'representative category counts partition totals');
  q('#fc-pagination button:last-child').click();
  await until(()=>q('#fc-pagination span')?.textContent.startsWith('2 /')&&document.querySelectorAll('#fc-recommend .food-representative').length===5,'second page of ranked candidates');
  check(q('#fc-recommend .fc-visible-reason').textContent.startsWith('6위'),'relative rank on second page');
  check(q('#fc-filters img')&&q('#fc-filters button:disabled'),'real classification photos and disabled empty groups');
  check(q('#fc-allergy-panel').hidden,'allergy panel collapsed initially');
  q('#fc-allergy-toggle').click();
  check(!q('#fc-allergy-panel').hidden,'allergy editor opens');
  q('#fc-allergy-panel button[type=submit]').click();
  await until(()=>q('#fc-allergy-panel').hidden&&q('#fc-recommend .food-representative'),'allergy apply collapses');
  q('[data-guide-purpose=diabetes]').click();
  await until(()=>q('[data-criterion-topic=diabetes] [data-standard-nutrient]')&&q('#fc-recommend .food-representative'),'combined criteria and recommendations');
  check(q('[data-criterion-topic=diabetes] .food-gauge-arc')&&!q('#fc-guide-search')&&!q('#fc-ai-form'),'verified criteria without extra modes');
  const arc=q('[data-criterion-topic=bp] .food-gauge-arc');
  check(getComputedStyle(arc).strokeWidth==='11px','arc thickness');
  check(getComputedStyle(arc).stroke==='rgb(50, 138, 193)','sodium color');
  const sodium=q('[data-criterion-topic=bp] [data-standard-nutrient=sodium]');
  check(sodium?.querySelector('.food-gauge-label strong')?.textContent==='≤ 2,000'
     &&sodium.querySelector('.food-gauge-label small')?.textContent==='mg/일','visible standard');
  check(!q('#fc-recommend-note').textContent.includes('undefined'),'developer message');
  let card=q('#fc-recommend .food-representative');
  const errors=[];
  window.addEventListener('error',event=>errors.push(event.message));
  await openCard(card);
  for(const candidate of [...document.querySelectorAll('#fc-recommend .food-representative')]){
   if(card.querySelector('#fc-food-detail:not([hidden]) .food-detail-visuals'))break;
   if(candidate!==card){card=candidate;await openCard(card);}
   for(const option of card.querySelectorAll('.food-major-types:not([hidden]) button')){
    if(card.querySelector('#fc-food-detail:not([hidden]) .food-detail-visuals'))break;
    option.click();
   }
  }
  try{await until(()=>card.querySelector('#fc-food-detail:not([hidden]) .food-detail-visuals'),'guide detail inside card');}
  catch(error){throw Error([error.message,card.querySelector('strong').textContent,card.querySelector('input:checked')?.value,card.querySelector('#fc-food-detail')?.hidden,...errors].join(' / '));}
  check(card.querySelectorAll('.food-detail-visuals .food-gauge').length===3,'guide has three nutrient gauges');
  check([...card.querySelectorAll('.food-detail-visuals details')].every(detail=>!detail.open),'guide additional graphs collapsed');
  check(!q('#fc-recommend img, #fc-recommend .food-illustration'),'guide result decoration');
  openTray();
  check(q('[data-criterion-topic=bp]').querySelectorAll('.food-gauge-arc').length===6,'six blood pressure criteria');
  const button=key=>q('[data-guide-purpose='+key+']');
  button('diabetes').click();button('bp').click();
  for(const [key,numeric] of [['lipid',3],['weight',5],['kidney',2],['other',0]]){
   button(key).click();
   await until(()=>q('[data-criterion-topic='+key+']'),'topic '+key);
   const topic=q('[data-criterion-topic='+key+']');
   if(key==='kidney'){
    const panel=q('[data-renal-panel]');
    await until(()=>!panel.hidden&&!q('#fc-clinical-check').hidden,'renal condition panel');
    check(panel.closest('[aria-labelledby=fc-criteria-heading]')&&q('#fc-clinical-comparison').closest('[aria-labelledby=fc-recommend-heading]'),'clinical controls in criteria and results in recommendation');
    panel.querySelector('button').click();
    check(panel.querySelector('[role=status]').textContent.includes('로그인'),'guest cannot read renal profile');
   }
   if(key==='other'){
    const panel=q('[data-other-panel]');
    await until(()=>!panel.hidden,'public clinical evidence panel');
    check(panel.closest('[aria-labelledby=fc-criteria-heading]')&&getComputedStyle(panel.querySelector('button')).backgroundColor==='rgb(25, 102, 78)','official lookup placement and button theme');
    panel.querySelector('input').value='통풍';
    panel.querySelector('form').requestSubmit();
    check(panel.querySelector('[data-clinical-result] a')?.hostname==='rheumatology.org','verified ACR source for gout');
    check(panel.querySelector('[data-clinical-result]').textContent.includes('퓨린'),'missing purine safety gate');
    await until(()=>q('#fc-clinical-comparison').textContent.includes('식재료 후보 7건')&&q('#fc-clinical-comparison').textContent.includes('추가 후보 2건'),'gout evidence automatically ranks measured samples');
    const gout=panel.querySelector('[data-gout-compare]');
    gout.elements.portion.value='50';gout.elements.purine.value='2';gout.requestSubmit();
    await until(()=>q('#fc-clinical-comparison').textContent.includes('식재료 후보 3건')&&q('#fc-clinical-comparison').textContent.includes('50 g 비교'),'measured gout ingredients');
    check(q('#fc-clinical-comparison').textContent.includes('1.15 mg')&&q('#fc-clinical-comparison').textContent.includes('음식 후보 0건'),'scaled measured samples and missing dish evidence');
   }
   check(topic.querySelectorAll('.food-gauge-arc').length===numeric&&topic.querySelectorAll('.ng-topic-nutrient').length===numeric,'criterion content '+key);
   for(const gauge of topic.querySelectorAll('.food-gauge')){
    const svg=gauge.querySelector('svg').getBoundingClientRect(),label=gauge.querySelector('.food-gauge-label').getBoundingClientRect();
    check(svg.bottom<=label.top+1,'graph and text boundaries '+key);
   }
   check([...topic.querySelectorAll('.ng-topic-nutrient')].every(card=>card.getBoundingClientRect().width<=topic.getBoundingClientRect().width),'criteria fit');
   button(key).click();
  }
  button('diabetes').click();
  await until(()=>q('[data-recommend-category="전체"] small')?.textContent==='164건','built-in diabetes ingredient count');
  q('[data-guide-kind=dish]').click();
  await until(()=>q('[data-recommend-category="전체"] small')?.textContent==='2건','diabetes food without allergy restriction');
  q('#fc-allergy-toggle').click();
  q('#fc-allergy-options input[value=peach]').click();
  q('#fc-allergy-panel button[type=submit]').click();
  await until(()=>q('[data-recommend-category="전체"] small')?.textContent==='0건'&&q('#fc-hold').textContent.includes('원재료를 확인할 수 없는 2건'),'allergy excludes two dishes with unknown composition');
  q('[data-guide-kind=ingredient]').click();
  await until(()=>q('[data-recommend-category="전체"] small')?.textContent==='25건'&&!q('[data-recommend-category=grain]')?.disabled,'diabetes peach ingredient expansion');
  q('#fc-allergy-toggle').click();
  q('#fc-allergy-panel button[type=reset]').click();
  q('#fc-allergy-panel button[type=submit]').click();
  await until(()=>q('[data-recommend-category="전체"] small')?.textContent==='164건','reset removes only temporary allergy');
  button('diabetes').click();
  button('bp').click();
  await until(()=>q('#fc-recommend .food-representative'),'restored recommendations');
 }else{
  await until(()=>q('[data-category=""]'),'initial category cards');
  const search=word=>{
   q('#fn-query').value=word;
   q('#fn-search-form').requestSubmit();
  };
  const find=name=>[...document.querySelectorAll('#fn-results .food-representative')].find(card=>card.querySelector('strong').textContent===name);
  await until(()=>categoryPhotos(14),'all ingredient category photos');
  reviewPhoto();
  check(q('#fn-category-credits a[href*="Red_Apple.jpg"]'),'photo reference');
  const submit=word=>{
   q('#fn-query').value=word;q('#fn-search-form').requestSubmit();
  };
  const resultText=()=>q('#fn-result-count').textContent;
  const paging=()=>q('.fn-pagination').getBoundingClientRect().top>=q('#fn-results').getBoundingClientRect().bottom;
  check(q('[data-category=""] .food-overview-photo img'),'ingredient overview photos');
  check(paging(),'initial pagination separated');
  check(resultText().includes('대표 식품 0건')&&!q('#fn-advanced'),'initial empty search and no duplicate filters');
  if(innerWidth>=1024){
   const tray=q('.fc-tray').getBoundingClientRect();
   const list=q('#fn-results').closest('section').getBoundingClientRect();
   check(Math.abs(list.width/tray.width-1.5)<0.03,'60:40 result and selection columns');
  }
  q('[data-category=""]').click();
  q('#fn-next').click();
  check(q('#fn-page').textContent.startsWith('2')&&paging(),'multiple page position');
  for(const word of ['소고기','쇠고기']){
   submit(word);
   try{await until(()=>find('소고기')&&q('[data-category=meat][aria-pressed=true]')&&q('#fn-search-form [type=submit]').textContent==='검색','beef submit and category');}
   catch(error){throw Error([word,error.message,resultText(),q('#fn-status').textContent,q('#fn-search-form [type=submit]').textContent,q('#fn-categories [aria-pressed=true]')?.dataset.category].join(' / '));}
   const beef=find('소고기');
   const states=[...beef.querySelectorAll('.food-group-toggle')];
   const raw=states.find(button=>button.textContent.startsWith('생것'));
   check(states.length>1&&raw,'beef state groups shown on the card');
   raw.click();
   const cuts=[...beef.querySelectorAll('.food-major-types button')];
   check(cuts.length>3,'raw beef cuts');
   check(states.every(button=>getComputedStyle(button).display.endsWith('flex')&&getComputedStyle(button).flexGrow==='0'&&button.offsetWidth<button.parentElement.clientWidth),'compact wrapping state buttons');
   (cuts.find(button=>button.textContent.includes('등심'))||cuts[0]).click();
   await until(()=>beef.querySelector('.fn-nutrients')&&beef.querySelector('.food-major-types [aria-pressed=true]'),'beef original detail');
   check(paging(),'expanded beef pagination separated');
   beef.querySelector('.food-representative-toggle').click();
  }
  search('가리비');
  await until(()=>find('가리비')&&q('[data-category=seafood][aria-pressed=true]'),'scallop search and automatic category');
  const card=find('가리비');
  const scallopStates=[...card.querySelectorAll('.food-group-toggle')];
  const count=button=>Number(button.textContent.match(/\((\d+)\)$/)?.[1]||0);
  check(scallopStates.reduce((sum,button)=>sum+count(button),0)>=2,'scallop has multiple compact options');
  scallopStates.sort((a,b)=>count(b)-count(a))[0].click();
  const types=[...card.querySelectorAll('.food-major-types button')];
  check(types.length>=1,'scallop group offers a choice');
  types[0].click();
  await until(()=>card.querySelector('#fn-detail-body .food-gauge')&&card.querySelector('#fn-detail-body .food-detail-visuals').textContent.includes('기준치'),'food detail and reference');
  const materials=card.querySelector('.food-detail-materials');
  check(!materials.open&&card.querySelector('.food-detail-heading [data-food-select]'),'materials collapsed and upper selection button');
  const compactAction=card.querySelector('.food-detail-heading [data-food-select]');
  check(getComputedStyle(compactAction).display.endsWith('flex')&&compactAction.offsetWidth<compactAction.parentElement.clientWidth&&getComputedStyle(compactAction).backgroundColor==='rgb(25, 102, 78)','compact green selection action');
  materials.open=true;
  const comparison=[...materials.querySelectorAll('details')].find(item=>item.querySelector('summary')?.textContent==='영양성분 비교');
  check(!comparison.open,'comparison collapsed');comparison.open=true;
  check(card.querySelectorAll('.food-detail-visuals .food-gauge').length===3,'three food gauges');
  if(innerWidth>=1024){const tops=[...card.querySelectorAll('.food-detail-visuals .ng-topic-nutrient')].map(node=>node.getBoundingClientRect().top);check(new Set(tops).size===1,'three gauges in one row');}
  check(!card.querySelector('.food-major-types').textContent.includes('?'),'UTF-8 type labels');
  const compare=()=>[...card.querySelectorAll('.food-detail-materials button')].find(button=>button.textContent==='비교에 담기');
  compare().click();
  const first=card.querySelector('[data-food-select]').dataset.foodSelect;
  const firstFacts=card.querySelector('.fn-nutrients').textContent;
  const select=types.find(button=>button.dataset.variantId!==first&&button.textContent.includes('관자'))||
   types.find(button=>button.dataset.variantId!==first)||[...materials.querySelectorAll('button[data-variant-id]')].find(button=>button.dataset.variantId!==first);
  select.click();
  await until(()=>card.querySelector('[data-food-select]')?.dataset.foodSelect!==first&&card.querySelector('[data-food-select]'),'type selection');
  check(firstFacts!==card.querySelector('.fn-nutrients').textContent,'original IDs and separate nutrition');
  compare().click();
  check(card.querySelector('.food-compare-set'),'types with common basis are comparable');
  card.querySelector('[data-food-select]').click();
  await until(()=>q('.food-choice-donut')?.textContent==='1','actual selection donut');
  openTray();
  check(!q('#fn-results img,#fn-results .food-illustration,[data-selection-list] img'),'nutrition / tray image removal');
  search('냉동 가리비 관자');
  await until(()=>find('가리비')&&q('#fn-query').value.startsWith('냉동')&&q('#fn-result-count').textContent.includes('대표 식품 1건'),'variant search');
  check(q('details.fc-tray [data-selection-count]').textContent==='1개','selection survives search');
  q('#fn-search-reset').click();
  await until(()=>q('[data-selection-count]').textContent==='1개'&&q('.food-choice-donut'),'reset retains ingredient choice');
  check(q('#fn-query').value===''&&q('[data-category=""][aria-pressed=true]'),'reset search and category');
  q('[data-source=mfds_dishes]').click();
  await until(()=>categoryPhotos(13),'food tab sources and photographs are ready');
  reviewPhoto();
  search('국수');
  await until(()=>find('국수')&&resultText().includes('대표 식품 1건'),'one prepared noodle dish family');
  check([...document.querySelectorAll('#fn-results .food-representative-toggle span')].every(node=>!node.textContent.includes('식재료')),'prepared ingredients excluded from food tab');
  search('김치찌개');
  await until(()=>find('김치찌개')&&q('[data-category=soup][aria-pressed=true]')&&categoryPhotos(13),'dish group and category photo');
  check(q('details.fc-tray [data-selection-count]').textContent==='0개','ingredient selection hidden on dish tab');
  submit('짬뽕');
  await until(()=>find('짬뽕')&&resultText().includes('대표 식품 1건'),'one representative jjampong result');
  check([...document.querySelectorAll('#fn-results .food-representative-toggle strong')].every(node=>node.textContent==='짬뽕'),'related dishes absent from direct results');
  const dish=find('짬뽕');
  await openCard(dish);
  await until(()=>find('짬뽕')?.querySelector('.food-detail-visuals'),'dish detail');
  dish.querySelector('[data-food-select]').click();
  await until(()=>q('[data-selection-title]').textContent==='나의 선택 음식'&&q('.food-choice-donut')?.textContent==='1','dish choice and donut');
  q('#fn-search-reset').click();check(q('.food-choice-donut')?.textContent==='1','dish choice survives reset');
  q('.food-choice-remove').click();
  await until(()=>q('[data-selection-count]').textContent==='0개'&&!q('.food-choice-donut'),'remove only the selected dish');
  if(find('짬뽕'))find('짬뽕').querySelector('.food-representative-toggle').click();
  check(!q('#fn-results #fn-detail')&&paging(),'collapse detail and pagination');

  q('[data-source=rda_10_4]').click();
  await until(()=>q('[data-selection-title]').textContent==='나의 선택 식재료'&&q('.food-choice-donut')?.textContent==='1','ingredient selection restored');
  q('.food-choice-remove').click();
  await until(()=>q('[data-selection-count]').textContent==='0개'&&!q('.food-choice-donut'),'remove only the selected ingredient');
  await until(()=>q('[data-category=""]')&&!q('#fn-classification').hidden,'ingredient index ready');
  q('[data-category=""]').click();
 }
 check(document.documentElement.scrollWidth===document.documentElement.clientWidth,'page overflow');
 return true;
}
(async()=>{
 let socket,closeBrowser;
 const watchdog=setTimeout(()=>{console.error('Browser verification timed out');process.exit(1);},120000);
 try{
  const endpoint=await until(async()=>{
   const [port]=(await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/);
   const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
   return tabs.find(tab=>tab.type==='page')?.webSocketDebuggerUrl;
  },'Edge debugger connection');
  socket=new WebSocket(endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let id=0;const replies=new Map();
  let exitDialogs=0;
  socket.onmessage=event=>{
   const reply=JSON.parse(event.data);
   if(reply.method==='Page.javascriptDialogOpening'&&reply.params.type==='beforeunload'){
    exitDialogs++;
    void cdp('Page.handleJavaScriptDialog',{accept:true});return;
   }
   if(!reply.id)return;
   const handler=replies.get(reply.id);replies.delete(reply.id);handler?.(reply);
  };
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
   const current=++id;
   const timeout=process.env.SMARTNF_LIVE_GEMINI_TEST==='true'&&params.awaitPromise?90000:15000;
   const timer=setTimeout(()=>{replies.delete(current);reject(Error(method+' timed out'));},timeout);
   replies.set(current,reply=>{
    clearTimeout(timer);
    if(reply.error)reject(Error(reply.error.message));else resolve(reply.result);
   });
   socket.send(JSON.stringify({id:current,method,params}));
  });
  const evaluate=(expression,awaitPromise=false)=>cdp('Runtime.evaluate',{expression,awaitPromise,returnByValue:true});
  closeBrowser=()=>cdp('Browser.close');
  await cdp('Page.enable');
  if(process.env.SMARTNF_TEST_LOGIN){
   const run=async fn=>{
    const result=await evaluate('('+fn.toString()+')()',true);
    if(result.exceptionDetails)throw Error((result.exceptionDetails.exception?.description||'Authenticated flow failed')+' / check: '+fn.toString().split('\n')[0]);
    return result.result.value;
   };
   const go=async path=>{
    await cdp('Page.navigate',{url:origin+path});
    await until(async()=>{
     const result=await evaluate('location.pathname+location.search==='+JSON.stringify(path)+'&&document.readyState==="complete"&&!!document.querySelector("main")');
     return result.result.value===true;
    },'page ready '+path);
   };
   const login=async email=>{
    await go('/login');
    const result=await evaluate('(async ({email,password})=>{const form=document.querySelector("form input[name=username]").form;const body=new URLSearchParams(new FormData(form));body.set("username",email);body.set("password",password);const response=await fetch(form.action,{method:"POST",body});return !new URL(response.url).searchParams.has("error");})('+JSON.stringify({email,password:process.env.SMARTNF_TEST_PASSWORD})+')',true);
    if(result.result.value!==true)throw Error('Fixture sign-in failed');
   };
   const pick=async(word,dish)=>{
    if(dish){
     await until(async()=>await run(()=>!!document.querySelector('[data-source=mfds_dishes]')&&!document.querySelector('#fn-classification').hidden),'dish tab ready');
     await run(()=>document.querySelector('[data-source=mfds_dishes]').click());
    }
    await until(async()=>await run(()=>document.readyState==='complete'&&!document.querySelector('#fn-classification').hidden),'catalog ready');
    const submitted=await evaluate('(()=>{const input=document.querySelector("#fn-query");input.value='+JSON.stringify(word)+';input.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("#fn-search-form").requestSubmit();return true;})()');
    if(!submitted.result.value)throw Error('Search submission failed');
    try{await until(async()=>await run(()=>!!document.querySelector('#fn-results .food-representative-toggle')),'search result '+word);}
    catch(error){throw Error(error.message+' / '+await run(()=>document.querySelector('#fn-status')?.textContent+' / '+document.querySelector('#fn-result-count')?.textContent));}
    await run(()=>document.querySelector('#fn-results .food-representative-toggle').click());
    await run(()=>{const types=document.querySelector('.food-major-types:not([hidden])'); if(types){const options=[...types.querySelectorAll('button')];(options.find(button=>/차돌박이|등심|삶은것/.test(button.textContent))||options[0])?.click();}});
    await until(async()=>await run(()=>!!document.querySelector('[data-food-select]')),'actual representative food');
    return run(()=>{const button=document.querySelector('[data-food-select]');button.click();return button.dataset.foodSelect;});
   };
   const read=(scope)=>run(async()=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts().map(p=>[p.type,p.value]));
    const day=await window.SmartNFHealthAPI.request('/plans/day?date='+[parts.year,parts.month,parts.day].join('-'));
    return day.plans.flatMap(p=>p.items.map(item=>({id:item.foodId,scope:p.scope})));
   }).then(rows=>rows.filter(row=>!scope||row.scope===scope).map(row=>row.id));
   const save=async (id,scope='GENERAL')=>{
    await until(async()=>await run(()=>!document.querySelector('#food-plan-save-button').disabled),'save enabled');
    await run(()=>document.querySelector('#food-plan-save-button').click());
    try{await until(async()=>(await read(scope)).includes(id),'HTTP day contains selected ID and purpose');}
    catch(error){throw Error(error.message+' / '+await run(()=>document.querySelector('#plan-save-status').textContent));}
   };
   const shows=async (name)=>until(async()=>{
    const result=await evaluate('[...document.querySelectorAll(".plan-food strong")].some(node=>node.textContent.replaceAll("짜장면","자장면").includes('+JSON.stringify(name)+'))');
    return result.result.value===true;
   },'MyPage saved food '+name);
   await login(process.env.SMARTNF_TEST_LOGIN);
   if(process.env.SMARTNF_RECIPE_REFINE==='true'){
    await go('/preview/recipes/recommend');
    await until(async()=>await run(()=>!!window.SmartNFRecipeSelection),'recipe refine mounted');
    await run(()=>{
     document.querySelector('[name=recipe-mode][value=food-name]').click();
     const input=document.getElementById('recipe-food-name');
     input.value='테스트 두부 요리';
     input.dispatchEvent(new Event('input',{bubbles:true}));
     document.getElementById('recipe-finder').requestSubmit();
    });
    await until(async()=>await run(()=>document.querySelector('#recipe-cards')?.textContent.includes('SmartNF 추천')),'stored DB recommendation');
    await run(()=>document.querySelector('[data-part=recipe-compare]').click());
    await until(async()=>await run(()=>document.getElementById('meal-cart-count').textContent.includes('1/20개')&&
      !document.getElementById('meal-cart-open').disabled),'live cart selection');
    const capture=async name=>{
     const dir=process.env.SMARTNF_RECIPE_REFINE_CAPTURE;
     if(!dir)return;
     await fs.mkdir(dir,{recursive:true});
     const shot=await cdp('Page.captureScreenshot',{format:'png'});
     await fs.writeFile(path.join(dir,name+'.png'),Buffer.from(shot.data,'base64'));
    };
    for(const width of [1366,1024,390,360,320]){
     await cdp('Emulation.setDeviceMetricsOverride',{width,height:900,mobile:false,deviceScaleFactor:1});
     if(!await run(()=>document.documentElement.scrollWidth<=innerWidth+1))throw Error('Refine overflow '+width);
     await capture(width+'-refine');
     await run(()=>document.getElementById('recipe-results').scrollIntoView({block:'start',behavior:'instant'}));
     await capture(width+'-results');
     await run(()=>scrollTo(0,0));
    }
    await run(()=>document.getElementById('recipe-save').click());
    await until(async()=>await run(()=>document.getElementById('recipe-action-feedback').textContent.includes('레시피를 확정했습니다')),'combined save');
    await go('/mypage/recipes');
    await until(async()=>await run(()=>document.querySelectorAll('[data-recipe-generation-source]').length>0),'MyRecipe provenance persisted');
    await go('/mypage/shopping');
    await until(async()=>await run(()=>document.getElementById('shopping-records').textContent.includes('양파')),'shopping list persisted');
    await go('/preview/shopping');
    await until(async()=>await run(()=>document.querySelector('[data-shopping-source] [data-items]').textContent.includes('양파')),'purchase home reload');
    await go('/preview/recipes/recommend');
    await until(async()=>await run(()=>!!window.SmartNFRecipeSelection),'combined shopping recipe module');
    await run(async()=>{
     const flow=window.SmartNFRecipeSelection;
     const batch=crypto.randomUUID(), input={dishes:['합산 확인 두부 요리','테스트 채소 요리'],settings:{consent:false}};
     const [first]=await flow.recommendations({batch,unit:0,input});
     const [second]=await flow.recommendations({batch,unit:1,input});
     const confirmation={combineShopping:true,items:[
      {recipe:{batch,unit:first.unit,edited:first.recipe},shoppingIndices:[1,2]},
      {recipe:{batch,unit:second.unit,edited:second.recipe},shoppingIndices:[0,1]}
     ]};
     const result=await flow.confirm(confirmation);
     const retry=await flow.confirm(confirmation);
     if(JSON.stringify(result)!==JSON.stringify(retry)||result.shoppingLists.length!==1)
      throw Error('Combined confirmation retry did not preserve receipt');
     const response=await fetch('/api/me/shopping-lists/'+result.shoppingLists[0]);
     const saved=await response.json();
     if(!response.ok||saved.items.length!==2||
       !saved.items.some(item=>item.name==='양파'&&item.grams===200)||
       !saved.items.some(item=>item.name==='양파'&&item.quantities.some(q=>q.unit==='ml'&&q.amount===100)))
      throw Error('Combined quantities: '+JSON.stringify({status:response.status,items:saved.items?.map(item=>({
       name:item.name,grams:item.grams,quantities:item.quantities.map(q=>[q.unit,q.amount])
      }))}));
    });
    await go('/mypage/ai-consent');
    await run(()=>document.querySelector('main form button').click());
    await until(async()=>await run(()=>document.querySelector('main [role=status]').textContent==='동의함'),'AI consent saved');
    if(process.env.SMARTNF_LIVE_GEMINI_TEST==='true'){
     await go('/preview/recipes/recommend');
     await until(async()=>await run(()=>!!window.SmartNFRecipeSelection),'live recipe module mounted');
     await run(()=>{
      document.querySelector('[name=recipe-mode][value=food-name]').click();
      const input=document.getElementById('recipe-food-name');
      input.value='김치찌개';input.dispatchEvent(new Event('input',{bubbles:true}));
      document.getElementById('recipe-finder').requestSubmit();
     });
     await until(async()=>await run(()=>[...document.querySelectorAll('#recipe-cards [data-part=recipe-generated-meta]')]
      .some(node=>node.textContent.includes('Gemini 추천'))||document.getElementById('recipe-feedback').textContent.includes('다시 시도할 수 있습니다')),'Gemini completed');
     if(!await run(()=>document.getElementById('recipe-cards').textContent.includes('Gemini 추천')))
      throw Error('Live Gemini did not produce a visible recipe');
     await until(async()=>await run(()=>[...document.querySelectorAll('[data-part=recipe-generated-photo] img')]
      .some(img=>img.naturalWidth>0)),'live recipe photo');
     await cdp('Emulation.setDeviceMetricsOverride',{width:1366,height:900,mobile:false,deviceScaleFactor:1});
     await run(()=>document.getElementById('recipe-results').scrollIntoView({block:'start',behavior:'instant'}));
     await sleep(150);
     await capture('gemini-recipe');
     // The live check is part of the recipe-refine completion assertion.
    }
    await go('/mypage/ai-consent');
    await run(()=>document.querySelector('main form button').click());
    await until(async()=>await run(()=>document.querySelector('main [role=status]').textContent==='미동의'),'AI consent withdrawn');
    console.log('PASS RECIPE REFINE');
    return;
   }
   if(process.env.SMARTNF_TEST_SHOPPING_ID){
    const where=path.resolve(process.env.SMARTNF_SHOPPING_VISUAL_DIR);
    await fs.mkdir(where,{recursive:true});
    const query=new URLSearchParams({listId:process.env.SMARTNF_TEST_SHOPPING_ID,listRevision:process.env.SMARTNF_TEST_SHOPPING_REVISION,entryNo:'0'});
    async function capture(width,name,state){
     const shot=await cdp('Page.captureScreenshot',{format:'png'});
     await fs.writeFile(path.join(where,width+'-'+name+'-'+state+'.png'),Buffer.from(shot.data,'base64'));
    }
    const pages={home:'/preview/shopping',compare:'/preview/shopping/compare?'+query,online:'/preview/shopping/online',
     stores:'/preview/shopping/stores',lists:'/preview/shopping/lists',mypage:'/mypage/shopping?date='+process.env.SMARTNF_TEST_SHOPPING_DATE};
    for(const width of [1366,1024,390,360,320]){
     await cdp('Emulation.setDeviceMetricsOverride',{width,height:950,mobile:false,deviceScaleFactor:1});
     for(const [name,url] of Object.entries(pages)){
      await go(url);
      if(name==='mypage'){
       await until(async()=>await run(()=>!![...document.querySelectorAll('#shopping-records button')].find(x=>x.textContent.includes('목록 보기'))),'long list loaded');
       await run(()=>[...document.querySelectorAll('#shopping-records button')].find(x=>x.textContent.includes('목록 보기')).click());
       await until(async()=>await run(()=>document.querySelectorAll('.shopping-item-editor').length===41),'41 editor rows');
      }else if(name==='home'){
       await until(async()=>await run(()=>document.querySelectorAll('[data-shopping-source] input[type=checkbox]').length===41),'41 purchase rows');
       if(process.env.SMARTNF_SHOPPING_ASSERT==='true'){
        const ready=await run(()=>[...document.querySelector('[data-lists]').options].some(option=>option.textContent.includes('-22')));
        if(!ready)throw Error('Default month lost late shopping date');
        await evaluate(`(()=>{const list=document.querySelector('[data-lists]');list.value=${JSON.stringify(process.env.SMARTNF_TEST_SHOPPING_ID)};list.dispatchEvent(new Event('change'));})()`);
        await until(async()=>await run(()=>document.querySelectorAll('[data-shopping-source] input[type=checkbox]').length===41),'owned list selected');
        await run(()=>[...document.querySelectorAll('[data-shopping-source] input[type=checkbox]')].slice(0,2).forEach(box=>box.click()));
       }
      }else if(name==='compare'){
       await until(async()=>await run(()=>document.querySelector('#purchase-needed').value==='100'),'comparison receives stored amount');
      }else if(process.env.SMARTNF_SHOPPING_ASSERT==='true'&&['online','lists'].includes(name)){
       await until(async()=>await run(()=>document.querySelector('[data-lists]')?.options.length>=2),'saved list options');
       await evaluate(`(()=>{const list=document.querySelector('[data-lists]');list.value=${JSON.stringify(process.env.SMARTNF_TEST_SHOPPING_ID)};list.dispatchEvent(new Event('change'));})()`);
       try{
        await until(async()=>await run(()=>document.querySelector('[data-shopping-source] [data-items]')?.textContent.includes('확인용 양파 500g')),'saved product shown');
       }catch(error){
        const diagnostic=await run(async()=>{
         const root=document.querySelector('[data-shopping-source]'),id=root.querySelector('[data-lists]').value;
         const response=await fetch('/api/me/shopping-products?listId='+encodeURIComponent(id));
         return {mode:root.dataset.shoppingSource,status:root.querySelector('[data-status]').textContent,
          content:root.querySelector('[data-items]').textContent,http:response.status,
          products:response.ok?(await response.json()).map(x=>({stale:x.stale,productName:x.productName})):[]};
        });
        throw Error(error.message+' '+JSON.stringify(diagnostic));
       }
       if(name==='online'){
        const productLink=await run(()=>document.querySelector('[data-items] a[target="_blank"]')?.href);
        if(productLink!=='https://www.costco.co.kr/Foods/Fresh-Foods/Vegetables/Eco-Friendly-Onions-4kg-x-2/p/655046')
         throw Error('Saved product detail URL did not survive retrieval');
        const directory=await run(()=>{
         const field=document.getElementById('seller-query');field.value='토마토 소스';field.dispatchEvent(new Event('input'));
         return [...document.querySelectorAll('#seller-directory a')].every(link=>link.protocol==='https:'&&link.rel==='noopener noreferrer')
           &&document.querySelectorAll('#seller-directory a').length===14;
        });
        if(!directory)throw Error('Seller directory links');
       }
      }else if(name==='stores'&&process.env.SMARTNF_SHOPPING_LIVE_MAP==='true'){
       await run(()=>{document.querySelector('#store-region').value='성남시 수정구 수진동';document.querySelector('#store-select-form').requestSubmit();});
       await until(async()=>await run(()=>document.querySelector('#store-marker-choice').options.length>1&&!document.querySelector('#store-map').hidden),'live map markers');
      }
      await run(()=>window.scrollTo({top:0,behavior:'instant'}));
      await sleep(160);
      await capture(width,name,'overview');
      const selector={home:'[data-shopping-source]',compare:'#product-search-panel',online:'main h1',stores:'#store-select-form',lists:'[data-shopping-source]',mypage:'#shopping-editor'}[name];
      await evaluate('document.querySelector('+JSON.stringify(selector)+')?.scrollIntoView({block:"center",behavior:"instant"})');
      await sleep(120);
      await capture(width,name,'controls');
      if(process.env.SMARTNF_SHOPPING_ASSERT==='true'&&['home','online','lists'].includes(name)){
       const previous=await run(()=>[document.querySelector('[data-start]').value,document.querySelector('[data-end]').value]);
       await run(()=>{
        document.querySelector('[data-start]').value=document.querySelector('[data-end]').value='2000-01-01';
        document.querySelector('[data-shopping-source] form').requestSubmit();
       });
       await until(async()=>await run(()=>document.querySelector('[data-shopping-source] [data-status]').textContent.includes('없습니다')),'empty state');
       await capture(width,name,'empty');
       await evaluate(`(()=>{document.querySelector('[data-start]').value=${JSON.stringify(previous[0])};document.querySelector('[data-end]').value=${JSON.stringify(previous[1])};document.querySelector('[data-shopping-source] form').requestSubmit();})()`);
       await until(async()=>await run(()=>document.querySelector('[data-lists]')?.options.length>=2),'range restored');
      }
      if(name==='stores'&&process.env.SMARTNF_SHOPPING_LIVE_MAP==='true'){
       await run(()=>{
        const chooser=document.querySelector('#store-marker-choice');
        window.addEventListener('error',event=>{chooser.dataset.popupError=event.message;},{once:true});
        chooser.selectedIndex=1;chooser.dispatchEvent(new Event('change'));
       });
       const popupResult=await until(async()=>await run(()=>
        document.querySelector('#store-marker-choice').dataset.popupError||!!document.querySelector('.store-popup button')),'live map popup');
       if(popupResult!==true)throw Error('Map popup: '+popupResult);
       await run(()=>document.querySelector('#store-map').scrollIntoView({block:'center',behavior:'instant'}));
       await sleep(140);
       await capture(width,name,'popup');
       await run(()=>[...document.querySelectorAll('.store-popup button')].find(x=>x.textContent==='이 매장 선택').click());
       if(!await run(()=>document.querySelector('#store-selection').textContent.includes('선택 매장')))throw Error('Map popup selection');
      }
      if(process.env.SMARTNF_SHOPPING_ASSERT==='true'&&!await run(()=>document.documentElement.scrollWidth<=innerWidth+1))
       throw Error('Shopping overflow '+name+' at '+width);
      if(name==='mypage'&&width===320&&process.env.SMARTNF_SHOPPING_ASSERT==='true'){
       await run(()=>{
        const row=document.querySelector('.shopping-item-editor');
        row.querySelector('details').open=true;
        const amount=row.querySelector('input[type=number]');
        amount.value='100.125';amount.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelector('#shopping-save').click();
       });
       await until(async()=>await run(()=>document.querySelector('#shopping-editor-status').textContent.includes('변경 내용을 저장했습니다')),'41 item editor saved');
       await run(()=>document.querySelector('#shopping-reload').click());
       await until(async()=>await run(()=>document.querySelector('#shopping-editor-status').textContent===''&&
        document.querySelector('.shopping-item-editor input[type=number]').value==='100.125'&&
        document.querySelectorAll('.shopping-item-editor').length===41),'saved editor observed after re-query');
      }
     }
    }
    process.stdout.write('PASS SHOPPING AUDIT');
    return;
   }
   if(process.env.SMARTNF_TEST_RECIPE_SELECTION==='true'){
    await go('/preview/recipes/recommend');
    await until(async()=>await run(()=>!!window.SmartNFRecipeSelection),'recipe selection mounted');
    for(const width of [1366,1024,390,360,320]){
     await cdp('Emulation.setDeviceMetricsOverride',{width,height:920,mobile:false,deviceScaleFactor:1});
     if(!await run(()=>{
      const modes=[...document.querySelectorAll('.recipe-mode-grid input')].map(input=>input.value).join(',');
      return modes==='ingredients,food-name,choice,consultation'&&document.documentElement.scrollWidth<=innerWidth+1;
     }))throw Error('Recipe search geometry '+width);
    }
    await cdp('Emulation.clearDeviceMetricsOverride');
    await run(()=>document.querySelector('[name=recipe-mode][value=choice]').click());
    await until(async()=>await run(()=>document.querySelectorAll('[data-selection-foods] input').length===4),'actual saved choices shown');
    await run(()=>{
     document.querySelectorAll('[data-selection-foods] input').forEach(input=>input.click());
     if(!document.querySelector('[data-selection-summary]').textContent.includes('생성 예정 3개'))throw Error('UI predicted unit count');
    });
    const context=await run(async()=>{
     const health=window.SmartNFHealthAPI;
     const saved=await health.request('/diet-requirements/consultations',{requestKey:crypto.randomUUID(),preferences:['quickPrep','weightTrend']});
     const source=await health.request('/recipe-selection/choices');
     const request=window.SmartNFRecipeSelection.payload({consent:true});
     request.ingredients=['당근'];
     request.keys.push(request.keys[0]);
     request.consultation={id:saved.requirement.id,version:1,preferences:['quickPrep']};
     const preview=await health.request('/recipe-selection/preview',request);
     const [ingredients,rice,stew]=preview.units;
     if(preview.units.length!==3||ingredients.names.length!==3||ingredients.choices.length!==2||
       ingredients.management.join(',')!=='bp,weight'||rice.management.length!==0||stew.management.join(',')!=='lipid'||
       preview.preferences.join(',')!=='quickPrep')throw Error('Unit and purpose separation');
     if((await health.request('/recipe-selection/choices?date=2000-01-01')).choices.length)throw Error('Empty date');
     const automatic=await health.request('/recipe-selection/preview',{count:3,consultation:request.consultation});
     if(automatic.units.length!==3||automatic.units.some(unit=>unit.kind!=='consultation'))throw Error('Consultation count');
     if((await health.request('/recipe-selection/preview',{ingredients:['두부','브로콜리']})).units.length!==1)throw Error('Direct ingredient grouping');
     if((await health.request('/recipe-selection/preview',{dishes:['귀리밥','된장찌개']})).units.length!==2)throw Error('Direct dish grouping');
     if(await health.request('/recipe-selection/preview',{}).then(()=>0,e=>e.status)!==400)throw Error('Empty preview accepted');
     return {request,date:source.date};
    });
    await run(()=>document.querySelector('[name=recipe-mode][value=consultation]').click());
    await until(async()=>await run(()=>!!document.querySelector('[data-selection-consultation] [data-consultation-list] button')),'recipe consultation picker');
    await run(()=>{
     const scope=document.querySelector('[data-selection-consultation]');
     scope.querySelector('[data-consultation-list] button').click();
     scope.querySelector('[value=quickPrep]').click();
     scope.querySelector('[data-selection-apply]').click();
     if(window.SmartNFRecipeSelection.payload().consultation.preferences.join(',')!=='quickPrep')throw Error('Explicit consultation selection');
     scope.querySelector('[data-selection-clear]').click();
     if(window.SmartNFRecipeSelection.payload().consultation)throw Error('Consultation removal');
     scope.querySelector('[value=quickPrep]').click();
     scope.querySelector('[data-selection-apply]').click();
    });
    if(process.env.SMARTNF_UI_CAPTURE_DIR){
     const where=path.resolve(process.env.SMARTNF_UI_CAPTURE_DIR);
     await fs.mkdir(where,{recursive:true});
     for(const width of [1366,390,320]){
      await cdp('Emulation.setDeviceMetricsOverride',{width,height:920,mobile:false,deviceScaleFactor:1});
      await run(()=>document.querySelector('#recipe-selection').scrollIntoView({block:'start',behavior:'instant'}));
      const shot=await cdp('Page.captureScreenshot',{format:'png'});
      await fs.writeFile(path.join(where,width+'-recipe-selection.png'),Buffer.from(shot.data,'base64'));
     }
     await cdp('Emulation.clearDeviceMetricsOverride');
    }
    if(process.env.SMARTNF_LIVE_GEMINI_TEST==='true'){
     const generated=await evaluate(`(async ({request})=>{
      const flow=window.SmartNFRecipeSelection;
      const batch=crypto.randomUUID();
      const numbers=[];
      const generate=async input=>{
       try{return await flow.generate({...input,sensitiveConsent:true});}
       catch(error){
        if(![422,502,503,504].includes(error.status))throw error;
        await new Promise(resolve=>setTimeout(resolve,1000));
        return flow.generate({...input,sensitiveConsent:true});
       }
      };
      for(let unit=0;unit<3;unit++){
       const answer=await generate({batch,unit,input:request});
       if(answer.unit!==unit||!answer.recipe.steps.length)throw Error('Invalid live recipe unit '+unit);
       const again=await flow.generate({batch,unit,input:request,sensitiveConsent:true});
       if(JSON.stringify(again)!==JSON.stringify(answer))throw Error('Duplicate generation '+unit);
       const saved=await flow.save({batch,unit});
       const duplicate=await flow.save({batch,unit});
       if(duplicate.number!==saved.number)throw Error('Duplicate save '+unit);
       const source=await window.SmartNFHealthAPI.request('/recipe-selection/source/'+saved.number);
       if(source.reference.date!==request.date||source.reference.consultation.preferences.join(',')!=='quickPrep'||
          source.choices.length!==(unit===0?2:1))throw Error('Provenance readback '+unit);
       numbers.push(saved.number);
      }
      if(new Set(numbers).size!==3)throw Error('Independent MyRecipe save');
      const auto={count:2,consultation:request.consultation,settings:request.settings};
      const id=crypto.randomUUID(),first=await generate({batch:id,unit:0,input:auto});
      const next=await generate({batch:id,unit:1,input:auto});
      if(first.recipe.name===next.recipe.name)throw Error('Consultation recommendations duplicated');
      return numbers;
     })(${JSON.stringify(context)})`,true);
     if(generated.exceptionDetails)throw Error(generated.exceptionDetails.exception?.description||'Live recipe selection failed');
     await run(()=>{
      document.querySelector('[name=recipe-mode][value=food-name]').click();
      document.querySelectorAll('[data-selection-foods] input:checked').forEach(input=>input.click());
      const name=document.getElementById('recipe-food-name');
      name.value='귀리밥';
      name.dispatchEvent(new Event('input',{bubbles:true}));
      document.getElementById('recipe-ai-consent').checked=true;
      document.getElementById('recipe-finder').requestSubmit();
     });
     await until(async()=>await run(()=>!!document.querySelector('#recipe-cards .recipe-candidate .recipe-generation-sources')),'actual result card rendered');
     if(!await run(()=>document.querySelectorAll('#recipe-cards .recipe-candidate').length===1&&
      document.querySelector('#recipe-cards .recipe-candidate [data-part=recipe-compare]')?.textContent==='요리 선택'))
       throw Error('Result card count or confirmation selection');
     await go('/mypage/recipes');
     const shown=await run(()=>document.querySelectorAll('[data-recipe-generation-source]').length);
     if(shown!==3)throw Error('Saved provenance cards are missing');
     await run(()=>{
      const source=document.querySelector('[data-recipe-generation-source]');
      source.closest('[data-recipe-number]').open=true;
      source.open=true;
     });
     await until(async()=>await run(()=>document.querySelector('[data-recipe-generation-source] [role=status]').textContent.includes('확정 적용 항목')),'MyRecipe provenance opened in browser');
    }
    await run(async()=>{
     const form=document.querySelector('form[action$="/logout"]');
     await fetch(form.action,{method:'POST',body:new URLSearchParams(new FormData(form))});
    });
    await login(process.env.SMARTNF_TEST_OTHER_LOGIN);
    await go('/preview/recipes/recommend');
    const isolated=await evaluate(`(async request=>{
     const own=await window.SmartNFHealthAPI.request('/recipe-selection/choices');
     if(own.choices.length)return false;
     return window.SmartNFHealthAPI.request('/recipe-selection/preview',{count:1,consultation:request.consultation}).then(()=>false,error=>error.status===404);
    })(${JSON.stringify(context.request)})`,true);
    if(isolated.result.value!==true)throw Error('Cross-account access to recipe inputs');
    process.stdout.write('PASS RECIPE SELECTION');
    return;
   }
   await go('/preview/health/foods');
   if(!await run(()=>document.querySelector('header[data-account-key]').dataset.accountKey.startsWith('member:')))throw Error('Authenticated header missing');
   const ingredient=await pick('국수 삶은것',false);await save(ingredient);
   if(!await run(()=>document.querySelector('[data-selection-title]').textContent==='나의 선택 식재료'))throw Error('Moved food not selectable as ingredient');
   await go('/mypage/plans');await shows('국수');
   await cdp('Page.reload');await shows('국수');
   await go('/preview/health/foods');
   await until(async()=>await run(()=>document.querySelector('[data-selection-count]').textContent==='1개'),'restore ingredient after navigation');
   await cdp('Page.reload');
   await until(async()=>await run(()=>document.querySelector('[data-selection-count]')?.textContent==='1개'),'restore ingredient after reload');
   const dish=await pick('짜장면',true);await save(dish);
   if(await run(async()=> (await fetch('/api/me/health/plans',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status)!==403)
    throw Error('Write without CSRF unexpectedly allowed');
   if(await run(()=>!document.querySelector('#food-plan-save-button').disabled))throw Error('duplicate save is enabled');
   if(exitDialogs)throw Error('Food selection navigation raised an unload prompt');
   await go('/mypage/plans');await shows('국수');await shows('자장면');
   if((await read()).length!==3)throw Error('Saved IDs, existing item or duplicate protection mismatch');
   await go('/preview/health/recommendations');
   await until(async()=>await run(()=>!!document.querySelector('#fc-recommend .food-representative-toggle')),'health criteria candidates');
   await run(async()=>{
    const api=window.SmartNFHealthAPI;
    const consent=await api.request('/consent');
    if(!consent.agreed)await api.request('/consent',{documentVersion:consent.version,decision:'AGREED',expectedEventId:consent.eventId});
    document.querySelector('[data-guide-purpose=kidney]').click();
    document.querySelector('[data-renal-panel] button').click();
   });
   await until(async()=>await run(()=>!document.querySelector('[data-renal-form]').hidden),'authenticated renal consent form');
   await run(()=>{
    const form=document.querySelector('[data-renal-form]');
    Object.entries({stage:'G3A',dialysis:'NO',clinicianReviewed:'YES',nutritionRisk:'NO',sodiumWasting:'NO',weightKg:'70'}).forEach(([name,value])=>form.elements[name].value=value);
    form.elements.agreed.checked=true;
    form.requestSubmit();
   });
   await until(async()=>await run(()=>document.querySelector('[data-renal-references]').textContent.includes('56 g/day')),'saved renal references');
   await run(()=>{const compare=document.querySelector('[data-renal-compare]');compare.elements.sodium.value='500';compare.requestSubmit();});
   await until(async()=>await run(()=>{
    const results=document.querySelector('[data-renal-comparison]');
    return results.querySelectorAll('h4').length===2&&[...results.querySelectorAll(':scope>ol')].every(list=>list.children.length<=5)
     &&!!results.querySelector('li')&&results.textContent.includes('100 g 비교');
   }),'comparison of real food records with a user-selected limit');
   await go('/preview/health/recommendations');
   await until(async()=>await run(()=>!!document.querySelector('[data-guide-purpose=kidney]')),'renal revisit');
   await run(()=>{const topic=document.querySelector('[data-guide-purpose=kidney]');if(topic.getAttribute('aria-pressed')!=='true')topic.click();document.querySelector('[data-renal-panel] button').click();});
   await until(async()=>await run(()=>document.querySelector('[data-renal-form]').elements.stage.value==='G3A'),'renal preferences persisted across navigation');
   await run(()=>document.querySelector('[data-renal-withdraw]').click());
   await until(async()=>await run(async()=>!(await window.SmartNFHealthAPI.request('/renal-food')).conditions),'withdrawn conditions not returned');
   await run(()=>document.querySelector('[data-guide-purpose=kidney]').click());
   await until(async()=>await run(()=>!!document.querySelector('#fc-recommend .food-representative-toggle')),'existing recommendations after renal withdrawal');
   const chooseHealth=()=>run(()=>{
    const first=document.querySelector('#fc-recommend .food-representative-toggle');first.click();
    const root=first.closest('.food-representative');
    if(!root.querySelector('[data-select-food]'))root.querySelector('.food-major-types button')?.click();
    const button=root.querySelector('[data-select-food]');if(!button)throw Error('Health candidate missing');
    button.click();return button.dataset.selectFood;
   });
   const healthId=await chooseHealth();
   await until(async()=>await run(()=>document.querySelector('[data-selection-title]').textContent==='나의 건강 식재료'&&document.querySelector('[data-selection-count]').textContent==='1개'),'independent health selection');
   await save(healthId,'HEALTH');
   await until(async()=>await run(()=>!!document.querySelector('[data-guide-kind=dish]')),'health food tab available after first save');
   await run(()=>document.querySelector('[data-guide-kind=dish]').click());
   await until(async()=>await run(()=>!!document.querySelector('#fc-recommend .food-representative-toggle')),'health food tab candidates');
   const healthDish=await chooseHealth();
   await until(async()=>await run(()=>document.querySelector('[data-selection-title]').textContent==='나의 건강 음식'&&document.querySelector('[data-selection-count]').textContent==='1개'),'independent health dish selection');
   await save(healthDish,'HEALTH');
   await go('/mypage/plans');await shows('국수');await shows('자장면');
   await until(async()=>await run(()=>[...document.querySelectorAll('.plan-detail-card h4')].some(node=>node.textContent==='건강 음식')),'health purpose displayed');
   for(const path of ['/preview/health/diet?legacy=1','/preview/shopping']){
    await go(path);
    await until(async()=>await run(()=>!!document.querySelector('[data-saved-items] button')),'choice reader ready');
    const labels=await run(()=>[...document.querySelectorAll('[data-saved-types] button')].map(button=>button.textContent));
    if(labels.join('|')!=='일반 식재료 1개|일반 음식 2개|건강 식재료 1개|건강 음식 1개')throw Error('Choice reader scope mismatch');
    await run(()=>document.querySelector('[data-saved-items] button').click());
    if(!await run(()=>!document.querySelector('[data-saved-detail]').hidden&&document.querySelector('[data-saved-detail] h3').textContent.includes('국수')))throw Error('Choice reader detail missing');
    if(path.endsWith('/shopping')){
     await run(()=>document.querySelector('[data-saved-detail] button').click());
     await until(async()=>await run(()=>!!document.querySelector('[data-purchase-items] input')),'purchase draft');
     await run(()=>{
      document.querySelector('[data-saved-detail] button').click();
      const inputs=document.querySelectorAll('[data-purchase-items] input');
      if(inputs.length!==1||inputs[0].value)throw Error('Duplicate or inferred purchasing quantity');
      inputs[0].value='250';
      document.querySelector('#purchase-draft form').requestSubmit();
     });
     await until(async()=>await run(()=>document.querySelector('[data-purchase-status]').textContent==='저장된 구매 목록을 확인했습니다.'),'confirmed purchase list');
     if((await read()).length!==5)throw Error('Purchase wrote to source plan');
     await go('/mypage/shopping');
     await until(async()=>await run(()=>document.querySelector('#shopping-records')?.textContent.includes('국수')),'purchase MyPage readback');
     await go('/preview/shopping');
     if(await run(async()=> (await fetch('/api/me/product-collection-jobs/current')).status)!==403)throw Error('Regular account can access the collection operator endpoint');
     await until(async()=>await run(()=>document.querySelector('[data-shopping-source=home] [data-items]')?.textContent.includes('국수')),'purchase home loads saved shopping items');
     await run(()=>document.querySelector('[data-shopping-source=home] [data-items] input[type=checkbox]').click());
     if(!await run(()=>!!document.querySelector('[data-shopping-source=home] [data-items] a[href*="listRevision="]:not([hidden])')))throw Error('Selected shopping item is not forwarded to compare');
     await go('/preview/shopping/lists');
     await until(async()=>await run(()=>document.querySelector('[data-shopping-source=lists] [data-items]')?.textContent.includes('확정한 상품이 없습니다')&&
      !!document.querySelector('nav[aria-label="장보기 하위 메뉴"] a[aria-current=page]')),'purchase history has separate empty state and active navigation');
     const purchase=await run(async()=>{
      const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format();
      const response=await fetch('/api/me/shopping-lists?from='+date+'&to='+date);
      const data=await response.json(),record=data.lists.find(item=>item.items.some(food=>food.name.includes('국수')));
      return {id:record.id,revision:record.revision};
     });
     await cdp('Page.navigate',{url:origin+'/preview/shopping/compare?listId='+purchase.id+'&entryNo=0&listRevision='+purchase.revision});
     await until(async()=>await run(()=>document.querySelector('#purchase-name')?.value.includes('국수')&&document.querySelector('#purchase-needed')?.value==='250'),'migrated compare loads real saved purchase quantity');
     const day=await run(()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()));
     await cdp('Page.navigate',{url:origin+'/mypage/plans?shopping=1&date='+day+'#plans'});
     await until(async()=>await run(()=>{
      const frame=document.getElementById('shopping-plan-frame');
      return frame?.contentDocument?.querySelector('#shopping-records')?.textContent.includes('국수');
     }),'embedded calendar purchase list for selected date');
     await run(()=>{
      const frame=document.getElementById('shopping-plan-frame');
      frame.style.height='850px';
      window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:window,data:{type:'smartnf-shopping-height',height:1941}}));
      if(frame.style.height!=='850px')throw Error('Unrelated sender resized calendar iframe');
      window.dispatchEvent(new MessageEvent('message',{origin:location.origin,source:frame.contentWindow,data:{type:'smartnf-shopping-height',height:1941}}));
      if(frame.style.height!=='1941px')throw Error('Embedded calendar rejected its own frame');
     });
     await run(()=>{
      const filter=[...document.querySelectorAll('.plan-list-filters button')].find(button=>button.textContent==='오늘의 선택');
      if(!filter)throw Error('Calendar choice filter missing');
      filter.click();
     });
     await until(async()=>await run(()=>!document.getElementById('shopping-plan-frame')),'nonshopping calendar mode excludes iframe');
     await run(()=>[...document.querySelectorAll('.plan-list-filters button')].find(button=>button.textContent==='장보기').click());
     await until(async()=>await run(()=>!!document.getElementById('shopping-plan-frame')),'shopping calendar mode restores iframe');
    }
   }
   await go('/preview/health/foods');
   await until(async()=>await run(()=>document.querySelector('[data-selection-count]')?.textContent==='1개'),'same member draft before session loss');
   await cdp('Network.clearBrowserCookies');
   const unauthenticated=await run(async()=>{
    try{await window.SmartNFHealthAPI.request('/plans/consent');return 200;}
    catch(error){return error.status;}
   });
   if(unauthenticated!==401)throw Error('Lost authentication was not distinguished from save failure');
   if(!await run(()=>document.querySelector('[data-selection-count]')?.textContent==='1개'))throw Error('In-page selection was lost');
   const reauthenticated=await evaluate(`(async ({email,password})=>{
    const response=await fetch('/login',{cache:'no-store'});
    const form=new DOMParser().parseFromString(await response.text(),'text/html').querySelector('form input[name=username]').form;
    const body=new URLSearchParams(new FormData(form));body.set('username',email);body.set('password',password);
    const result=await fetch(new URL(form.getAttribute('action'),location.origin),{method:'POST',body});
    return !new URL(result.url).searchParams.has('error');
   })(${JSON.stringify({email:process.env.SMARTNF_TEST_LOGIN,password:process.env.SMARTNF_TEST_PASSWORD})})`,true);
   if(reauthenticated.result.value!==true)throw Error('Same member reauthentication failed');
   await cdp('Page.reload');
   await until(async()=>await run(()=>document.querySelector('[data-selection-count]')?.textContent==='1개'),'draft restored after same member reauthentication');
   await go('/preview/recipes/recommend');
   await run(()=>{
    document.querySelector('[data-selection-choice]').open=true;
   });
   await until(async()=>await run(()=>document.querySelectorAll('[data-selection-foods] input').length===5),'both saved inputs resolved');
   if(!await run(()=>document.querySelectorAll('[data-selection-foods] input:not(:disabled)').length===1))throw Error('Health and dish preview bypassed input restrictions');
   await run(()=>{
    document.querySelector('[data-selection-foods] input:not(:disabled)').click();
    document.querySelector('[data-selection-add-ingredients]').click();
   });
   await until(async()=>await run(()=>document.querySelector('#recipe-ingredients').value.includes('국수')),'selected ingredient explicitly applied');
   await go('/mypage/plans');
   if(!await run(()=>document.querySelector('#diet-tracking a[href="/mypage#meals"]')))throw Error('Existing MyPage tracking routes missing');
   await run(()=>{
    const tracker=document.querySelector('#diet-tracking');
    tracker.open=true;tracker.querySelector('form').requestSubmit();
   });
   await until(async()=>await run(()=>{
    const summary=document.querySelector('[data-tracking-output]').textContent;
    return summary.includes('일반 선택 식품 3건')&&summary.includes('건강 선택 식품 2건');
   }),'native MyPage tracking counts');
   await go('/preview/health/diet');
   await run(()=>{
    const x=document.querySelector('#diet-interview');
    x.querySelector('textarea').value='체중이 늘었고 식사 시간이 불규칙합니다. 저녁에 과식하고 채소를 적게 먹습니다.';
    x.requestSubmit();
   });
   await until(async()=>await run(()=>!document.querySelector('#diet-interview textarea').value&&document.querySelector('[data-preference-options] input[value=vegetables]')?.checked&&document.querySelector('[data-preference-options] input[value=portions]')?.checked&&document.querySelector('[value=weightTrend]')?.checked&&document.querySelector('[value=mealRhythm]')?.checked&&document.querySelector('[data-diet-messages]').textContent.includes('체중 변화')),'authenticated structured diet analysis');
   if(process.env.SMARTNF_LIVE_GEMINI_TEST==='true'){
    if(!await run(()=>document.querySelector('#diet-solution').textContent.includes('AI 질문 · ')))throw Error('Actual Gemini dialogue response was not displayed');
   }
   await run(()=>{
    const x=document.querySelector('#diet-interview');
    x.querySelector('textarea').value='저녁은 빼고, 대신 점심은 바빠서 간단한 요리를 원합니다.';
    x.requestSubmit();
   });
   await until(async()=>await run(()=>{
    const root=document.querySelector('#diet-solution');
    return root.querySelectorAll('[data-diet-messages] li').length===4&&root.querySelector('[value=quickPrep]')
      &&root.querySelector('[value=lunch]')&&!root.querySelector('[value=dinner]');
   }),'follow-up updates and preserves consultation context');
   if(process.env.SMARTNF_LIVE_GEMINI_TEST==='true'&&!await run(()=>[...document.querySelectorAll('[data-diet-messages] li')].filter(row=>row.textContent.startsWith('AI 질문 · ')).length===2))
    throw Error('Actual Gemini follow-up was not displayed');
   await run(()=>{
    const form=document.querySelector('#diet-confirm');
    if(form.querySelector('select'))throw Error('Destination selector remains');
    form.requestSubmit();
    form.requestSubmit();
   });
   await until(async()=>await run(()=>location.pathname.endsWith('/diet')&&document.querySelector('[data-solution-status]').textContent.includes('오늘의 상담에 저장했습니다')),'durable consultation without navigation');
   const consultation=await run(async()=>{
    const rows=await window.SmartNFHealthAPI.request('/diet-requirements/consultations');
    if(rows.length!==1||!rows[0].problems.length||!rows[0].goals.length)throw Error('Consultation snapshot missing');
    return rows[0];
   });
   const requirement=consultation.requirement.id;
   await run(()=>{
    const root=document.querySelector('#diet-solution');
    root.querySelector('#diet-interview textarea').value='아직 보내지 않은 메모';
    root.querySelector('[data-saved-consultations]').open=true;
   });
   await until(async()=>await run(()=>!!document.querySelector('[data-consultation-list] button')),'same-page stored consultations');
   await run(()=>{
    const textarea=document.querySelector('#diet-interview textarea');
    const button=document.querySelector('[data-consultation-list] button');
    if(textarea.value!=='아직 보내지 않은 메모')throw Error('Consultation browsing modified draft');
    window.confirm=()=>false;
    button.click();
    if(textarea.value!=='아직 보내지 않은 메모')throw Error('Cancellation modified draft');
    window.confirm=()=>true;
    button.click();
    if(textarea.value||!document.querySelector('[value=weightTrend]')?.checked)throw Error('Explicit loading did not restore selected version');
   });
   await run(async()=>{
    const api=(path,body)=>window.SmartNFHealthAPI.request('/diet-requirements/consultations'+path,body);
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    const [{requirement:original}]=await api('?date='+day);
    const created=await api('',{requestKey:crypto.randomUUID(),preferences:original.preferences});
    const revision={requestKey:crypto.randomUUID(),id:created.requirement.id,expectedVersion:1,preferences:original.preferences};
    await api('',revision);
    await api('',revision);
    const counts=await api('/counts?from='+day+'&to='+day);
    const saved=await api('?date='+day);
    if(counts.length!==1||counts[0].count!==2||saved.length!==3||!saved.every(row=>row.savedAt))throw Error('Distinct consultation count, idempotency or timestamp incorrect');
   });
   await go('/mypage/plans');
   await until(async()=>await run(()=>!!document.querySelector('#today-consultations [data-consultation-list] a')),'MyPage consultation history');
   await until(async()=>await run(()=>document.querySelectorAll('.plan-management-option').length>=4),'saved health plan controls mounted');
   for(const width of [1366,1024,390,360,320]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:920,mobile:false,deviceScaleFactor:1});
    await until(async()=>await run(()=>[...document.querySelectorAll('.plan-consultation-count')].some(button=>button.textContent==='오늘의 상담 2')),'calendar count at '+width);
    if(!await run(()=>document.documentElement.scrollWidth<=innerWidth+1&&!!document.querySelector('#today-consultations').previousElementSibling?.matches('.mc-calendar')))throw Error('Calendar layout at '+width);
    const managementAligned=await run(()=>{
     const options=[...document.querySelectorAll('.plan-management-option')].filter(option=>option.getClientRects().length);
     const geometry=options.map(option=>{
      const box=option.querySelector('input').getBoundingClientRect();
      const label=option.querySelector('span').getBoundingClientRect();
      return {horizontal:label.left-box.right,vertical:((box.top+box.bottom)-(label.top+label.bottom))/2,
        display:getComputedStyle(option).display,direction:getComputedStyle(option).flexDirection};
     });
     return {count:options.length,misaligned:geometry.filter(item=>item.horizontal<0||Math.abs(item.vertical)>=4)};
    });
    if(managementAligned.count<4||managementAligned.misaligned.length)throw Error('Management checkbox geometry at '+width+': '+JSON.stringify(managementAligned));
    if(process.env.SMARTNF_UI_CAPTURE_DIR){
     await run(()=>document.querySelector('.mc-calendar').scrollIntoView({behavior:'instant',block:'start'}));
     const where=path.resolve(process.env.SMARTNF_UI_CAPTURE_DIR);
     await fs.mkdir(where,{recursive:true});
     const shot=await cdp('Page.captureScreenshot',{format:'png'});
     await fs.writeFile(path.join(where,width+'-consultation-calendar.png'),Buffer.from(shot.data,'base64'));
    }
   }
   await cdp('Emulation.clearDeviceMetricsOverride');
   async function chooseConsultation(path){
    await go(path);
    await run(()=>{
     if(window.SmartNFDietGenerationRef)throw Error('Consultation auto applied');
     if(document.getElementById('recipe-selection'))document.querySelector('[name=recipe-mode][value=consultation]').click();
     else document.querySelector('[data-consultations] form').requestSubmit();
    });
    await until(async()=>await run(()=>!!document.querySelector('[data-consultation-list] button')),'consultation list loaded');
    await run(()=>{const cards=[...document.querySelectorAll('[data-consultation-list] details')];cards.at(-1).querySelector('button').click();});
    await until(async()=>await run(()=>document.getElementById('recipe-selection')
     ? !document.querySelector('[data-selection-preferences]').hidden
     : [...document.querySelectorAll('[data-input-solution] button')].some(b=>b.textContent==='이 요구사항을 다음 생성 요청에 적용')),'consultation version resolved');
   }
   await chooseConsultation('/preview/recipes/recommend');
   const liveGemini=process.env.SMARTNF_LIVE_GEMINI_TEST==='true';
   if(liveGemini){
    const generated=await run(async()=>{
     document.querySelectorAll('[data-selection-preferences] input').forEach(input=>input.checked=true);
     document.querySelector('[data-selection-apply]').click();
     const {id,version}=window.SmartNFRecipeSelection.payload().consultation;
     const csrf=document.querySelector('meta[name="_csrf"]').content;
     const header=document.querySelector('meta[name="_csrf_header"]').content;
     const response=await fetch('/api/recipes/generate',{
      method:'POST',headers:{'Content-Type':'application/json',[header]:csrf},
      body:JSON.stringify({foodName:'채소 두부 볶음',consent:true,requirement:{id,version}})
     });
     const recipe=response.ok?await response.json():null;
     return {status:response.status,valid:!!recipe?.name&&recipe.servings===1&&recipe.ingredients?.length>0&&recipe.steps?.length>0};
    });
    if(!generated.valid)throw Error('Recipe handoff did not generate an actual recipe: HTTP '+generated.status);
    await chooseConsultation('/preview/recipes/simulator');
    await run(()=>document.querySelector('#fs-tab-day').click());
    await until(async()=>await run(()=>document.querySelector('#fs-period-heading')?.textContent==='나의 하루 식단'
     &&/3끼/.test(document.querySelector('#fs-generation-count')?.textContent)),'daily simulator tab and count');
    const meal=await run(async()=>{
     [...document.querySelectorAll('[data-input-solution] button')]
      .find(button=>button.textContent==='이 요구사항을 다음 생성 요청에 적용').click();
     const csrf=document.querySelector('meta[name="_csrf"]').content;
     const header=document.querySelector('meta[name="_csrf_header"]').content;
     const day=await window.SmartNFHealthAPI.request('/recipe-selection/choices');
     const saved=day.choices.find(choice=>choice.kind==='ingredient');
     const requirement=window.SmartNFDietGenerationRef;
     const response=await fetch('/api/me/meal-period/generate',{
      method:'POST',headers:{'Content-Type':'application/json',[header]:csrf},
      body:JSON.stringify({requestId:crypto.randomUUID(),first:day.date,
       days:1,meals:['breakfast','lunch','dinner'],criteria:{general:true,special:false,lowerSodium:false,fiber:false,excluded:[],personal:{}},
       usePreferences:false,consent:true,previousNames:[],
       sources:{selection:{date:day.date,revision:day.revision,keys:[saved.key],
         consultation:{...requirement,preferences:['quickPrep']},count:1},recipeNumbers:[]}})
     });
     const plan=await response.json();
     return {status:response.status,valid:plan.provider==='GEMINI'&&plan.slots?.length===3&&plan.slots.every(slot=>slot.recommended.length>=2)};
    });
    if(!meal.valid)throw Error('Meal handoff did not generate an actual period result: HTTP '+meal.status);
   }else{
    await chooseConsultation('/preview/recipes/simulator');
    const ref=await run(()=>{
     [...document.querySelectorAll('[data-input-solution] button')]
      .find(button=>button.textContent==='이 요구사항을 다음 생성 요청에 적용').click();
     return window.SmartNFDietGenerationRef;
    });
    if(ref?.id!==requirement||ref.version!==1)throw Error('Meal input did not receive the explicitly chosen version');
   }
   await go('/mypage/plans');
   const tracked=await evaluate(`(async (id,live)=>{
    const api=(suffix,body)=>window.SmartNFHealthAPI.request('/diet-requirements'+suffix,body);
    const versions=await api('');
    const savedVersions=versions.filter(item=>item.id===id);
    if(savedVersions.length!==1||!savedVersions.some(item=>item.version===1&&item.targets.includes('recipe')&&item.targets.includes('meal')&&['portions','vegetables','lunch','quickPrep'].every(code=>item.preferences.includes(code))&&!item.preferences.includes('dinner')))return false;
    const common={requirementId:id,version:1,choices:[],directFoodIds:[]};
    const [recipe,meal]=await Promise.all(['recipe','meal'].map(target=>api('/resolve',{...common,target})));
    if(JSON.stringify(recipe.requirement)!==JSON.stringify(meal.requirement))return false;
    const choices=await api('/available?type=shopping');
    if(!choices.length)return false;
    const source=choices[0];
    const first=await api('/'+id+'/versions/1/links',{type:'shopping',id:source.id,revision:source.revision});
    if(first.links.length!==1||first.links[0].status!=='current')return false;
    const version=await api('',{requestKey:crypto.randomUUID(),id,expectedVersion:1,preferences:['legumes'],targets:['recipe']});
    if(version.version!==2)return false;
    const legacy=await api('/resolve',{...common,version:2,target:'recipe'});
    if(legacy.requirement.targets.join(',')!=='recipe')return false;
    if(await api('/resolve',{...common,version:2,target:'meal'}).then(()=>200,error=>error.status)!==400)return false;
    if((await api('/'+id+'/versions/2')).links.length!==0)return false;
    if((await api('/'+id+'/versions/1')).links.length!==1)return false;
    const otherRequest={requestKey:crypto.randomUUID(),preferences:['lessSweet']};
    const other=await api('/consultations',otherRequest);
    const retry=await api('/consultations',otherRequest);
    if(retry.requirement.id!==other.requirement.id||retry.requirement.version!==1)return false;
    const revised=await api('/consultations',{requestKey:crypto.randomUUID(),id:other.requirement.id,expectedVersion:1,preferences:['lessSweet','mealRhythm']});
    if(revised.requirement.version!==2||revised.requirement.preferences.length!==2)return false;
    const later=await api('/consultations?date='+other.date);
    if(later.length!==5||(await api('/consultations?date=2000-01-01')).length)return false;
    const blocked=live||await api('/dialogue',{preferences:['vegetables'],answered:[]}).then(()=>false,error=>error.status===503);
    const forbidden=await fetch('/api/me/health/diet-requirements',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    return blocked&&forbidden.status===403;
   })(${JSON.stringify(requirement)},${liveGemini})`,true);
   if(tracked.result.value!==true)throw Error('Versioned requirement, real shopping link, or CSRF/default model gate failed');
   await go('/preview/shopping');
   await run(()=>{
    const draft=document.querySelector('#diet-purchase');
    draft.open=true;draft.querySelector('[data-draft-load]').click();
   });
   await until(async()=>await run(()=>document.querySelector('[data-recipe-options] option')!==null),'owned MyRecipe shown as purchase source');
   await run(()=>{
    const draft=document.querySelector('#diet-purchase');
    draft.querySelector('[data-recipe-options] option').selected=true;
    draft.querySelector('form').requestSubmit();
   });
   await until(async()=>await run(()=>document.querySelector('[data-draft-results] label')?.textContent.includes('35 g')&&
    document.querySelector('[data-draft-status]').textContent.includes('1건')),'purchase import preserves known quantity and excludes unknown');
   await run(()=>{
    document.querySelector('[data-draft-results] input[type=checkbox]').click();
    document.querySelector('[data-draft-results] button').click();
   });
   await until(async()=>await run(()=>document.querySelector('[data-draft-status]')?.textContent==='구매 목록을 저장하고 다시 조회했습니다.'),'explicit imported purchase save and readback');
   await go('/preview/health/recommendations');
   await until(async()=>await run(()=>!!document.querySelector('[data-guide-purpose=other]')),'clinical recommendation topic');
   await run(()=>{
    const topic=document.querySelector('[data-guide-purpose=other]');
    if(topic.getAttribute('aria-pressed')!=='true')topic.click();
    const form=document.querySelector('[data-other-panel] form');
    form.querySelector('input').value='통풍';
    form.requestSubmit();
   });
   await until(async()=>await run(()=>!!document.querySelector('#fc-clinical-comparison ol a')),'clinical candidate original link');
   const clinicalLink=await run(()=>document.querySelector('#fc-clinical-comparison ol a').getAttribute('href'));
   const clinicalId=new URL(clinicalLink,origin).searchParams.get('food');
   await go(clinicalLink);
   await until(async()=>await run(()=>!!document.querySelector('[data-food-select]')),'clinical original selectable');
   await run(()=>document.querySelector('[data-food-select]').click());
   await save(clinicalId);
   await go('/mypage/plans');
   await shows('양파');
   const foodHandoff=await evaluate(`(async foodId=>{
    const api=window.SmartNFHealthAPI;
    const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    const day=await api.request('/plans/day?date='+date);
    const item=day.plans.filter(plan=>plan.scope==='GENERAL').flatMap(plan=>plan.items).find(food=>food.foodId===foodId);
    if(!item)return false;
    const choices=[{date,revision:day.revision,scope:'GENERAL',foodId,originalVersion:item.version}];
    const results=await Promise.all(['recipe','meal'].map(target=>api.request('/diet-requirements/resolve',{target,choices})));
    return results.every(result=>result.foods.some(food=>food.id===foodId));
   })(${JSON.stringify(clinicalId)})`,true);
   if(foodHandoff.result.value!==true)throw Error('Saved clinical candidate was not available as a general ingredient in both services');
   await run(async()=>{const form=document.querySelector('form[action$="/logout"]');if(!form)throw Error('Logout form missing');await fetch(form.action,{method:'POST',body:new URLSearchParams(new FormData(form))});});
   await login(process.env.SMARTNF_TEST_OTHER_LOGIN);
   await go('/mypage/plans');
   if((await read()).length)throw Error('Different member can see saved plan');
   const privateResult=await evaluate(`window.SmartNFHealthAPI.request('/diet-requirements/'+${JSON.stringify(requirement)}+'/versions/1').then(()=>200,error=>error.status)`,true);
   if(privateResult.result.value!==404)throw Error('Different member can see a saved requirement');
   const consultationIsolation=await run(async()=>{
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    const api=window.SmartNFHealthAPI;
    const counts=await api.request('/diet-requirements/consultations/counts?from='+day+'&to='+day);
    const rows=await api.request('/diet-requirements/consultations?date='+day);
    return counts.length===0&&rows.length===0;
   });
   if(!consultationIsolation)throw Error('Different member can see consultation calendar data');
   await go('/preview/health/foods');
   await until(async()=>await run(()=>document.querySelector('[data-selection-count]').textContent==='0개'),'different member temporary selection cleared');
   const forbidden=await run(async()=>{
    const header=document.querySelector('meta[name=_csrf_header]').content;
    const token=document.querySelector('meta[name=_csrf]').content;
    const path='/admin/recipe-photos/decision';
    const body=new URLSearchParams({key:'fixture-food',image:'https://upload.wikimedia.org/fixture.jpg',approve:'true'});
    const page=await fetch('/admin/health/food-photos');
    const update=await fetch(path,{method:'POST',headers:{[header]:token},body});
    return page.status===403&&update.status===403;
   });
   if(!forbidden)throw Error('Nonadmin photo management access was not denied');
   await run(async()=>{const form=document.querySelector('form[action$="/logout"]');await fetch(form.action,{method:'POST',body:new URLSearchParams(new FormData(form))});});
   await login(process.env.SMARTNF_TEST_ADMIN_LOGIN);
   await go('/admin/health/food-photos');
   const admin=await run(async()=>{
    const form=[...document.querySelectorAll('form[data-photo-review-form]')].find(form=>form.querySelector('input[value="fixture-food"]'));
    if(!form)return false;
    const saved=await fetch('/admin/recipe-photos/decision',{method:'POST',body:new URLSearchParams(new FormData(form,form.querySelector('button[value=true]')))});
    if(!saved.ok)return false;
    const result=await saved.json();
    return result.changed&&result.approved;
   });
   if(!admin)throw Error('Admin photo approval failed');
   process.stdout.write('PASS AUTH');
   return;
  }
  async function photoSnapshot(page,kind,width,fileSuffix=''){
   const selector=page==='foods'?'#fn-categories':'#fc-filters';
   const tab=page==='foods'
    ?'[data-source='+(kind==='ingredient'?'rda_10_4':'mfds_dishes')+']'
    :'[data-guide-kind='+kind+']';
   await until(async()=>!!(await evaluate('!!document.querySelector('+JSON.stringify(tab)+')')).result.value,'comparison tab');
   if(kind==='dish')await evaluate('document.querySelector('+JSON.stringify(tab)+').click()');
   await until(async()=>{
    const r=await evaluate(`(()=>{
     const tab=document.querySelector(${JSON.stringify(tab)}), grid=document.querySelector(${JSON.stringify(selector)});
     const media=[...grid.querySelectorAll('img')];
     return tab?.getAttribute('aria-pressed')==='true'&&grid.getBoundingClientRect().width>0&&media.length>1&&media.every(image=>image.complete&&image.naturalWidth>0);
    })()`);
    return r.result.value;
   },'matched photo grid '+page+' '+kind);
   const r=await evaluate(`(()=>{
    const grid=document.querySelector(${JSON.stringify(selector)});
    grid.scrollIntoView({block:'center',behavior:'instant'});
    const cards=[...grid.querySelectorAll('button')];
    const values=(node,properties)=>properties.split(' ').map(p=>getComputedStyle(node)[p]);
    const selected=cards[0],normal=cards.find(card=>card.dataset.category);
    const view=card=>{
     const photo=card.querySelector('.food-category-image'), image=photo.querySelector('img');
     const rect=photo.getBoundingClientRect();
     return {markup:[card.className,[...card.children].map(x=>[x.tagName,x.className])],
      button:values(card,'display flexDirection backgroundColor borderColor borderWidth borderRadius padding gap alignItems'),
      image:values(image,'objectFit position'),aspect:Math.round(rect.width/rect.height*100),
      title:values(card.querySelector('strong'),'fontSize color'),count:values(card.querySelector('small'),'fontSize color')};
    };
    return {columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,selected:view(selected),normal:view(normal)};
   })()`);
   if(process.env.SMARTNF_UI_CAPTURE_DIR){
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true);
    const where=path.resolve(process.env.SMARTNF_UI_CAPTURE_DIR);
    await fs.mkdir(where,{recursive:true});
    const shot=await cdp('Page.captureScreenshot',{format:'png'});
    await fs.writeFile(path.join(where,`${width}-${page}-${kind}${fileSuffix}.png`),Buffer.from(shot.data,'base64'));
    await fs.writeFile(path.join(where,`${width}-${page}-${kind}${fileSuffix}.json`),JSON.stringify(r.result.value,null,2));
   }
   return r.result.value;
  }
  let passed=0;
  for(const width of [1366,1024,390,360,320]){
   await cdp('Emulation.setDeviceMetricsOverride',{width,height:920,mobile:false,deviceScaleFactor:1});
   for(const page of ['recommendations','foods']){
    await cdp('Page.navigate',{url:origin+'/preview/health/'+page});
    try{
     await until(async()=>{
      const result=await evaluate('location.pathname.endsWith("/'+page+'")&&document.readyState==="complete"');
      return result.result.value===true;
     },'navigation');
     const result=await evaluate('('+inspect.toString()+')('+JSON.stringify(page)+')',true);
     if(result.result.value!==true)throw Error(result.exceptionDetails?.exception?.description||'page checks');
     await cdp('Page.bringToFront');
     const initial=await evaluate(`(() => {
      const button=document.querySelector('.food-catalog-cards .food-representative-toggle');
      button.focus();
      return document.activeElement===button?button.getAttribute('aria-expanded'):'focus failed';
     })()`);
     await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',text:' ',unmodifiedText:' ',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
     await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
     const updated=await evaluate("document.activeElement.getAttribute('aria-expanded')");
     if(updated.result.value!==(initial.result.value==='true'?'false':'true'))throw Error('keyboard accordion toggle ('+initial.result.value+' to '+updated.result.value+')');
    }catch(error){throw Error(page+' '+width+' '+error.message);}
    passed++;
   }
   const photos={};
   for(const page of ['foods','recommendations']){
    await cdp('Page.navigate',{url:origin+'/preview/health/'+page});
    await until(async()=> (await evaluate('location.pathname.endsWith("/'+page+'")&&document.readyState==="complete"')).result.value,'photo comparison navigation');
    photos[page]={ingredient:await photoSnapshot(page,'ingredient',width),dish:await photoSnapshot(page,'dish',width)};
   }
   if(JSON.stringify(photos.foods)!==JSON.stringify(photos.recommendations))
    throw Error('Photo card computed styles differ '+width+' '+JSON.stringify(photos));
   if(process.env.SMARTNF_UI_CAPTURE_DIR&&[1366,390].includes(width)){
    const baseline=await fs.readFile(path.join(path.dirname(process.env.SMARTNF_UI_CAPTURE_DIR),'food-detail-common.css'),'utf8').catch(()=>null);
    if(baseline){
     await evaluate(`(()=>{
      document.querySelector('link[href*="food-categories.css"]').disabled=true;
      document.querySelector('link[href*="food-detail-common.css"]').disabled=true;
      const style=document.createElement('style');style.textContent=${JSON.stringify(baseline)};
      document.head.append(style);
     })()`);
     const before=await photoSnapshot('recommendations','dish',width,'-previous-style');
     if(before.selected.aspect===200)throw Error('previous category photo aspect not reproduced '+width);
    }
   }
   for(const path of ['/preview/health/diet','/preview/shopping']){
    await cdp('Page.navigate',{url:origin+path});
    await until(async()=> (await evaluate('location.pathname==='+JSON.stringify(path)+'&&document.readyState==="complete"')).result.value,'navigation '+path);
    const result=await evaluate(`document.querySelector('main h1')?.textContent.includes(${JSON.stringify(path.endsWith('/diet')?'AI 맞춤 식생활 솔루션':'식재료 구매')})
      && document.documentElement.scrollWidth <= innerWidth + 1
      && (${path.endsWith('/diet')} ? !document.querySelector('#diet-legacy') && !!document.querySelector('a[href="/preview/health/diet?legacy=1"]') : document.querySelector('[data-shopping-source=home] [data-status]')?.textContent.includes('로그인'))
      && !!document.querySelector('footer')`);
    if(result.result.value!==true)throw Error(path+' '+width+' layout or guest availability');
    if(path.endsWith('/diet')){
     const flow=await evaluate(`(()=>{
      const root=document.querySelector('#diet-solution');
      const grid=getComputedStyle(root.querySelector('.diet-solution-grid'));
      if(grid.gridTemplateColumns.split(' ').length!==(innerWidth>700?2:1))return false;
      const text=root.querySelector('textarea');
      text.value='점심에 채소를 활용하고 싶어요';
      root.querySelector('#diet-interview').requestSubmit();
      if(!root.querySelector('[data-preference-options] input[value=vegetables]:checked')||
         !root.querySelector('[data-preference-options] input[value=lunch]:checked'))return false;
      if(text.value||root.querySelector('#diet-confirm').hidden)return false;
      if(root.querySelector('select[name=destination]')||!(root.querySelector('[data-diet-messages]').compareDocumentPosition(root.querySelector('#diet-interview'))&Node.DOCUMENT_POSITION_FOLLOWING))return false;
      return true;
     })()`);
     if(flow.result.value!==true)throw Error('Solution confirmation '+width);
     if(process.env.SMARTNF_UI_CAPTURE_DIR){
      const pathUtil=require('node:path');
      const where=pathUtil.resolve(process.env.SMARTNF_UI_CAPTURE_DIR);
      await fs.mkdir(where,{recursive:true});
      await evaluate('document.getElementById("diet-solution").scrollIntoView({block:"center",behavior:"instant"})');
      const shot=await cdp('Page.captureScreenshot',{format:'png'});
      await fs.writeFile(pathUtil.join(where,`${width}-diet-dialogue.png`),Buffer.from(shot.data,'base64'));
     }
     await evaluate('document.querySelector("#diet-confirm").requestSubmit()');
     await until(async()=> (await evaluate("location.pathname.endsWith('/diet')&&document.querySelector('[data-solution-status]').textContent.includes('로그인')")).result.value,'guest save requires login without navigation');
    }
    passed++;
   }
   await cdp('Page.navigate',{url:origin+'/preview/recipes/simulator'});
   await until(async()=> (await evaluate("location.pathname.endsWith('/simulator')&&document.readyState==='complete'")).result.value,'simulator layout');
   const daily=await evaluate(`(()=>{
    const dates=document.querySelector('#fs-start');dates.value='2026-12-07';
    document.querySelector('#fs-tab-day').click();
    return document.querySelector('#fs-period-heading').textContent==='나의 하루 식단'
      &&document.querySelector('#fs-generation-count').textContent.includes('3끼')
      &&document.documentElement.scrollWidth<=innerWidth+1;
   })()`);
   if(daily.result.value!==true)throw Error('Daily simulator layout '+width);
  }
  await cdp('Page.navigate',{url:origin+'/preview/shopping/stores'});
  await until(async()=> (await evaluate("location.pathname.endsWith('/stores')&&document.readyState==='complete'")).result.value,'stores page');
  if(process.env.SMARTNF_MAP_REPORT){
   const probe=await evaluate(`(async()=>{
    const cfg=await (await fetch('/api/places/config')).json();
    const response=await fetch('/api/places/search?'+new URLSearchParams({region:'서울 종로구',category:'전통시장'}));
    document.querySelector('#store-region').value='서울 종로구';
    document.querySelector('#store-select-form').requestSubmit();
    for(let i=0;i<60;i++){
     if(document.querySelector('#store-results article')&&!document.querySelector('#store-map').hidden)break;
     await new Promise(resolve=>setTimeout(resolve,200));
    }
    const sdk=!!window.naver?.maps?.Map;
    const status=document.querySelector('#store-status').textContent;
    return {searchConfigured:cfg.searchConfigured,mapConfigured:Boolean(cfg.keyId),searchHttp:response.status,
      stores:document.querySelectorAll('#store-results article').length,sdk,canvasVisible:!document.querySelector('#store-map').hidden,
      authenticationWarning:status.includes('인증'),failure:status.includes('표시하지 못했습니다')};
   })()`,true);
   if(probe.result.value)await fs.writeFile(process.env.SMARTNF_MAP_REPORT,JSON.stringify(probe.result.value));
   await cdp('Page.reload');
   await until(async()=> (await evaluate("document.readyState==='complete'&&!!document.querySelector('#store-filters button')")).result.value,'stores reset after provider probe');
  }
  const stores=await evaluate(`(async()=>{
   const original=window.fetch,requested=[];
   const source={
    '전통시장':['시장 후보','전통시장'],
    '마트':['동네 사례','슈퍼마켓'],
    '대형마트':['큰 매장','대형마트'],
    '창고형매장':['창고 후보','창고형매장'],
    '쇼핑센터':['쇼핑 후보','쇼핑몰']
   };
   window.fetch=async (url,...args)=>{
    const address=new URL(url,location.origin);
    if(address.pathname==='/api/places/config')return Response.json({searchConfigured:true,keyId:''});
    if(address.pathname!=='/api/places/search')return original(url,...args);
    const category=address.searchParams.get('category'),[name,type]=source[category];requested.push(category);
    return Response.json({items:[{title:name,category:type,roadAddress:'서울특별시 종로구 예시길 1',mapx:'',mapy:''}]});
   };
   document.querySelector('#store-region').value='서울 종로구';
   document.querySelector('#store-select-form').requestSubmit();
   for(let i=0;i<40&&document.querySelectorAll('#store-results article').length!==5;i++)await new Promise(resolve=>setTimeout(resolve,25));
   const all=document.querySelectorAll('#store-results article').length;
   document.querySelector('#store-filters button:nth-child(2)').click();
   const filtered=document.querySelectorAll('#store-results article').length;
   document.querySelector('#store-filters button:first-child').click();
   return requested.length===5&&new Set(requested).size===5&&all===5&&filtered===1&&document.querySelectorAll('#store-results article').length===5&&document.querySelector('#store-map').hidden;
  })()`,true);
  if(stores.result.value!==true)throw Error('Five-store-type synthetic search and visibility');
  process.stdout.write('PASS '+passed);
 }catch(error){process.stdout.write(error.message);process.exitCode=1;}
 finally{
  clearTimeout(watchdog);
  if(edge.exitCode===null){
   const exited=new Promise(resolve=>edge.once('exit',resolve));
   if(closeBrowser)await Promise.race([closeBrowser().catch(()=>{}),exited,sleep(2000)]);
   await Promise.race([exited,sleep(2000)]);
   if(edge.exitCode===null){edge.kill();await Promise.race([exited,sleep(2000)]);}
  }
  socket?.close();
 }
})();
