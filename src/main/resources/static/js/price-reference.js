import {setReference,koreaTime} from './price-budget.js?actions267';
import {api,element} from './food-studio-core.js';
const $=id=>document.getElementById(id),money=n=>Number(n).toLocaleString('ko-KR',{maximumFractionDigits:0})+'원';
let epoch=0,timer;
function changed(name,grams,result){setReference(name,grams,result,$('purchase-unit')?.value||'g');window.dispatchEvent(new Event('smartnf:reference-ready'));}
const source=p=>({KAMIS:'KAMIS 소매 조사',CHAMPRICE:'참가격 판매점 조사'}[p]||'가격 조사');
const units={g:'g',ml:'mL',ea:'개',pack:'팩',bag:'봉',bottle:'병'};
function surveyEvidence(result,unit){
 const details=element('details',undefined,'price-evidence');
 const references=(result.references||[]).filter(quote=>(quote.unit||(quote.surveyGrams>0?'g':''))===unit);
 details.append(element('summary','가격 조사 근거 · '+(references.length?references.length+'건':'자료 없음')));
 details.append(element('p','조사 가격은 장보기 예상금액의 참고 자료입니다. 판매처 결제 가격과 배송비는 상품 페이지에서 확인하세요.'));
 for(const quote of references){
  const block=element('p',source(quote.provider)+' · '+quote.name+' · 조사일 '+(quote.surveyDate||'미확인')
      +' · 기준량 '+(quote.surveyAmount??quote.surveyGrams??'미확인')+(units[quote.unit]||'')
      +' · '+(quote.estimated==null?'필요량 비용 자료 없음':'필요량 참고 '+money(quote.estimated))
      +(quote.oldData?' · 이전 조사 자료':''));
  try{const url=new URL(quote.sourceUrl);if(url.protocol==='https:'&&!url.username&&!url.password){
   const link=element('a','조사 출처');link.href=url.href;link.rel='noopener noreferrer';link.target='_blank';
   block.append(document.createTextNode(' · '),link);
  }}catch{/* A missing URL does not remove the survey record. */}
  details.append(block);
 }
 for(const provider of result.sourceErrors||[])details.append(element('p',source(provider)+' · 자료 읽기 실패'));
 return details;
}
export function sellerLinks(root,name){
 root.replaceChildren();
 const query=(name||'').split(',')[0].trim();
 for(const seller of globalThis.SmartNFSellers.entries(query)){
  const link=element('a'),image=element('img'),label=element('span',seller.name);
  image.src=seller.origin+'/favicon.ico';image.alt='';image.width=40;image.height=40;
  image.loading='lazy';image.referrerPolicy='no-referrer';
  image.addEventListener?.('error',()=>{image.hidden=true;});
  link.append(image,label);link.href=seller.url;link.target='_blank';link.rel='noopener noreferrer';
  link.title=seller.action;root.append(link);
 }
}
export async function refreshReference(){
 const root=$('price-reference-results');if(!root)return;const token=++epoch,name=$('purchase-name').value,grams=$('purchase-needed').value,unit=$('purchase-unit')?.value||'g';
 changed(name,grams,null);sellerLinks($('purchase-seller-links'),name);root.replaceChildren();$('price-reference-status').textContent='수집된 판매상품을 확인하고 있습니다…';
 if(!name.trim()||!(Number(grams)>0)){ $('price-reference-status').textContent='비교할 재료와 필요량을 입력하면 판매상품을 확인할 수 있습니다.';return;}
 try{
  const result=await api('/api/me/price-reference?query='+encodeURIComponent(name)+'&grams='+encodeURIComponent(grams)+'&unit='+encodeURIComponent(unit));if(token!==epoch)return;
  sellerLinks($('purchase-seller-links'),result.searchName||name);const search=$('product-search-query');if(search&&search.value===name.split(',')[0])search.value=result.searchName||search.value;
  $('price-reference-status').textContent='수집된 판매상품 '+(result.market||[]).length+'개 · '+[result.message,!result.kamisAvailable?'KAMIS 자료는 아직 확인되지 않았습니다.':'','조사 참고가격은 내 장보기에서 확인하세요.'].filter(Boolean).join(' ');changed(name,grams,null);
  root.append(surveyEvidence(result,unit));
  for(const p of result.market||[]){
   const card=element('article',undefined,'purchase-card'),quantity=p.surveyAmount??p.surveyGrams;
   card.append(element('strong','정기수집 판매상품 · '+p.provider+' · '+p.name),element('p',p.merchant+' · 판매포장 가격 '+money(p.price)+' · 규격 '+(quantity==null?'미확인':quantity+p.unit)),element('p',p.unitPrice==null?'단위당 가격: 규격 확인 필요':(['g','ml'].includes(p.unit)?'100':'1')+({ea:'개',pack:'팩',bag:'봉',bottle:'병'}[p.unit]||p.unit)+'당 '+money(p.unitPrice)+' · 동일 단위·식품·조건끼리 비교'));
   if(p.estimated!=null&&p.packs!=null&&p.purchaseAmount!=null)card.append(element('p','필요량 '+grams+(units[unit]||unit)+' 예상비용 '+money(p.estimated)+' · 구매 포장 '+p.packs+'개 / '+money(p.purchaseAmount)+' · 잔량 '+p.leftover+(units[p.unit]||p.unit)));
   else card.append(element('p','필요량 계산 보류 · '+(p.comparisonReason||'비교 가능한 자료 없음')));
   card.append(element('p','가격 확인 상태 '+p.verificationStatus+(p.stale?' · 오래된 가격':'')+' · 수집 '+koreaTime(p.checkedAt)),element('p','검토 사유: '+(p.verificationReason||'분석 결과 또는 가격 조건 확인 필요')),element('p',p.conditions),element('p','배송비·쿠폰·최종 가격은 판매처 확인 · 아직 선택한 상품이 아닙니다.'));
   const link=element('a','판매처에서 상품 확인');link.href=p.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';card.append(link);
   const button=element('button','이 상품명으로 조회·선택');button.type='button';button.addEventListener('click',()=>{const input=$('product-search-query');if(input){input.value=p.name.slice(0,100);input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();}const provider=$('product-search-provider');if(provider)provider.value=p.provider;$('product-search-button')?.click();});card.append(button);root.append(card);
  }
  if(!(result.market||[]).length)root.append(element('p','이 재료의 정기 판매자료가 없습니다. 위 조사 근거 또는 판매처 직접 검색을 확인하세요.'));

 }catch(e){if(token===epoch)$('price-reference-status').textContent='판매상품 자료를 확인하지 못했습니다. '+e.message;}
}
for(const id of ['purchase-name','purchase-needed','purchase-unit'])$(id)?.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(refreshReference,300);});
window.addEventListener('smartnf:shopping-item-ready',refreshReference);
if(new URLSearchParams(location.search).get('view')==='compare')refreshReference();

async function collectionStatus(){
 const panel=$('product-search-panel');if(!panel?.prepend)return;
 const details=element('details',undefined,'price-evidence');
 details.append(element('summary','판매처별 자료 수집 상태'));
 const p=element('p','정기 수집 · 10:00 소매 조사 / 10:10 참가격 / 10:20 판매가격');
 details.append(p);panel.prepend(details);
 try{
  const s=await api('/api/me/price-reference/status'),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date()),jobs=(s.jobs||[]).filter(j=>j.day===today);
  const done=jobs.filter(j=>j.state==='DONE'&&!['KAMIS','CHAMPRICE','GEMINI'].includes(j.provider)).reduce((n,j)=>n+j.count,0),failed=jobs.filter(j=>j.state==='FAILED').reduce((n,j)=>n+j.count,0);
  const immediate=(s.runTotals||[]).filter(r=>r.day===today&&r.mode==='IMMEDIATE'),immediateDone=immediate.filter(r=>r.state==='DONE').reduce((n,r)=>n+r.count,0),immediateFailed=immediate.filter(r=>r.state==='FAILED').reduce((n,r)=>n+r.count,0);
  p.textContent+=' · 오늘 정기 판매작업 완료 '+done+'건 · 정기 작업 실패(분류·조사 포함) '+failed+'건 · 오늘 즉시 수집 성공 '+immediateDone+'회 / 실패 '+immediateFailed+'회 · 저장 상품 '+(s.offers||[]).reduce((n,x)=>n+x.count,0)+'개 · 기록 갱신 '+koreaTime(s.updatedAt)+' · 분석 상태 '+(s.analysis||[]).map(a=>a.state+':'+a.count).join(', ');
  if((s.runTotals||[]).some(r=>r.mode==='UNKNOWN'))p.textContent+=' · 이전 실행은 유형 미기록';
  const providers=new Map();
  for(const job of jobs){
   if(!providers.has(job.provider))providers.set(job.provider,{done:0,failed:0,other:0});
   const group=providers.get(job.provider);
   if(job.state==='DONE')group.done+=job.count;
   else if(job.state==='FAILED')group.failed+=job.count;
   else group.other+=job.count;
  }
  if(!providers.size)details.append(element('p','오늘 정기 수집 이력이 없습니다.'));
  for(const [provider,counts] of providers)details.append(element('p',
    provider+' · 완료 '+counts.done+' / 실패 '+counts.failed+' / 기타 '+counts.other));
  for(const f of (s.failures||[]).slice(0,12))details.append(element('p',f.day+' · '+f.provider+' · '+(f.query||'분류/조사')+' · '+f.message));
  for(const r of (s.recentRuns||[]).slice(0,7))details.append(element('p',({SCHEDULED:'정기',IMMEDIATE:'즉시',UNKNOWN:'이전 실행·유형 미기록'}[r.mode]||'이전 실행·유형 미기록')+' · '+r.provider+' · '+r.query+' · '+r.state+' · 반환 '+r.fetched+' / 저장 처리 '+r.saved+' · '+koreaTime(r.finished)+(r.message?' · '+r.message:'')));
 }catch{p.textContent+=' · 실행 기록 조회 실패';}
}
if($('auto-collection-start'))collectionStatus();
