import {api,element} from './food-studio-core.js';
const get=id=>document.getElementById(id);
const fields={supplier:'원문 공급업체명',mappedSupplier:'연결 공급업체명',item:'품목명',sku:'상품 SKU',qty:'수량(포장 수)',quantityUnit:'수량 단위 확인',unitPrice:'포장 단가(원)',tax:'별도 세금(원)',total:'합계(원)',line:'원문 근거 행'};
const states={EXTRACTING:'추출 작업 중',REVIEW:'검수 필요',FAILED_EXTRACTION:'추출 실패 · 원문 보관',APPROVED:'승인 완료',SENT:'모의 입력 대조 완료'};
const phases={QUEUED:'처리 대기',RUNNING:'처리 중',FAILED:'실패',DONE:'완료',PARTIAL:'일부 실패 · 성공 행 유지',VERIFIED:'재조회 일치',PENDING:'대기'};
let doc,dirty=false,busy=false,checking=false,timer,opening=0,lastPoll='',closed=false,probeUntil=0;
let draftRevision=0,editCounter=0,savePromise=null,saveTimer,proposalTimer,proposalTicket=0,previewTicket=0,previewPage=1,previewPages=1,previewUrl='';
let catalog=[],catalogOrg='',catalogReady=false,catalogError='',catalogRevision=0;
const moneyFields={subtotal:'공급가액 합계',tax:'별도 세금 합계',shipping:'배송비',grandTotal:'총 청구액',currency:'확인 통화',adjustment:'기타 조정액',reason:'원본 확인·수정 근거'};
const normalizeName=value=>String(value||'').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
function requiredIssues(){
 return [...get('lines').children].flatMap((box,index)=>{
  const missing=['supplier','item','sku'].filter(key=>!String(box.querySelector('[data-key='+key+']')?.value||'').trim());
  return missing.length?[{box,index:index+1,name:box.querySelector('[data-key=item]')?.value||'',missing}]:[];
 });
}
function issueTitle(issue){return '품목 '+issue.index+(issue.name?' ('+issue.name+')':'')+' · '+issue.missing.map(key=>fields[key]).join(', ')+' 입력 필요';}
function focusIssue(issue){
 const key=issue.missing[0];issue.box.hidden=false;
 if(['supplier','sku'].includes(key))issue.box.querySelector('details').open=true;
 issue.box.scrollIntoView({block:'center',behavior:'smooth'});
 issue.box.querySelector('[data-key='+key+']').focus();
}
function renderRequiredIssues(issues){
 const panel=get('review-issues');panel.replaceChildren();panel.hidden=doc?.state!=='REVIEW'||!issues.length;
 if(panel.hidden)return;
 panel.append(element('p','승인 전 입력이 필요한 품목입니다. 항목을 누르면 해당 입력칸으로 이동합니다.','business-note'));
 for(const issue of issues){const button=element('button',issueTitle(issue),'secondary');button.type='button';button.onclick=()=>focusIssue(issue);panel.append(button);}
}
async function loadCatalog(force=false){
 const org=get('alert-org').value;
 if(!org){catalog=[];catalogOrg='';catalogReady=false;catalogError='작업 업체를 선택해 등록 상품을 확인하세요.';return;}
 if(!force&&catalogOrg===org&&catalogReady)return;
 const ticket=++catalogRevision;
 catalogOrg=org;catalog=[];catalogReady=false;
 try{const result=await api('/api/me/business-trade/dashboard',{org},AbortSignal.timeout(15000));if(result.error||!Array.isArray(result['상품']))throw Error('상품 목록을 확인하지 못했습니다.');if(get('alert-org').value!==org||ticket!==catalogRevision)return;catalog=result['상품'];catalogReady=true;catalogError='';}
 catch(e){if(get('alert-org').value===org&&ticket===catalogRevision)catalogError='등록 상품 확인 필요 · '+(e.message||'목록 조회 실패');}
}
function refreshQuality(){
 if(!doc)return;let count=0;const missing=requiredIssues();renderRequiredIssues(missing);
 for(const [position,box]of [...get('lines').children].entries()){
  const index=doc.rows.findIndex(row=>row.rowKey===box.dataset.rowKey),warnings=[...(doc.quality?.[index<0?position:index]?.warnings||[])].filter(w=>!['거래처 확인 필요','품목 확인 필요','SKU 확인 필요'].includes(w)),sku=box.querySelector('[data-key=sku]')?.value,item=box.querySelector('[data-key=item]')?.value;
  const issue=missing.find(value=>value.box===box);if(issue)warnings.unshift('필수 입력 누락 · '+issue.missing.map(key=>fields[key]).join(', '));
  const match=catalog.find(row=>row.id===sku);
  const comparison=doc.analysis?.comparison?.find(r=>Number(r.line)===Number(box.querySelector('[data-key=line]')?.value));
  if(comparison?.state==='DIFFERENCE')warnings.push('원본 AI·로컬 OCR 판독 차이 · '+comparison.differences.map(d=>fields[d.field]||d.field).join(', '));
  else if(comparison?.state==='OCR_ONLY')warnings.push('로컬 OCR 품목 · 원본 AI에서 품목을 확인하지 못했습니다.');
  else if(comparison?.state==='VISION_ONLY')warnings.push('원본 AI 판독값 · 로컬 OCR 구조화 대조가 없어 원본과 확인하세요.');
  if(!catalogReady||catalogOrg!==get('alert-org').value)warnings.push(catalogError||'등록 상품 확인 필요');
  else if(sku&&!match)warnings.push('선택 SKU를 현재 등록 상품에서 찾지 못했습니다.');
  else if(match&&normalizeName(item)!==normalizeName(match.name))warnings.push('등록 상품명 불일치 · '+match.name+' · 원문과 비교한 뒤 상품 매핑 후보에서 등록명 적용을 확인하세요.');
  if(warnings.length)count++;
  box.hidden=get('uncertain-only').checked&&!warnings.length;
  const target=box.querySelector('[data-warnings]');if(target)target.textContent=[...new Set(warnings)].map(w=>w.replace('SKU 확인 필요','상품 선택 필요')).join(' · ')||'원문과 수량·금액을 최종 확인하세요.';
 }
 get('quality-summary').textContent=(dirty?'수정 중 · ':'')+'검토가 필요한 품목 '+count+'/'+get('lines').children.length+'건 · 원본·수량·금액을 확인한 뒤 승인하세요.';
}
async function call(action,data={}){const result=await api('/api/me/business-documents/'+action,data,AbortSignal.timeout(action==='health'?15000:50000));if(!result||typeof result!=='object'||Array.isArray(result))throw Error('문서 서버의 응답 형식을 확인하지 못했습니다.');if(result.error)throw Error(result.error);return result;}
function error(e){get('message').dataset.level='error';get('message').textContent=e.message||String(e);get('review-status').textContent=e.message||String(e);}
function checkError(e){
 if([401,403].includes(e.status)||/로그인/.test(e.message||''))return '로그인 또는 접근 권한을 확인하지 못했습니다. 다시 로그인한 뒤 이 화면을 여세요.';
 if(['TimeoutError','AbortError'].includes(e.name))return '점검 응답 대기 시간이 초과됐습니다. 서버 실행 상태를 확인한 뒤 다시 점검하세요.';
 if(e.status===503)return '문서 처리기를 사용할 수 없습니다. 서버 실행 터미널의 오류를 확인하세요.';
 if(e.name==='SyntaxError')return '문서 서버의 응답 형식을 확인하지 못했습니다. 화면을 다시 열어 주세요.';
 if(e.name==='TypeError')return '서버에 연결하지 못했거나 응답 형식이 맞지 않습니다. 서버 실행 상태를 확인하세요.';
 return e.message||'점검 요청을 완료하지 못했습니다. 서버 상태를 확인하세요.';
}
function download(content,name,type='application/octet-stream'){
 const bytes=Uint8Array.from(atob(content),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type}));const a=element('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function perform(fn){if(busy)return;busy=true;++proposalTicket;permissions();try{await fn();}catch(e){error(e);}finally{busy=false;permissions();}}
function action(id,fn,before){get(id).onclick=()=>{if(busy||before&&!before())return;return perform(fn);};}
function values(){return [...get('lines').children].map(box=>({rowKey:box.dataset.rowKey,...Object.fromEntries([...box.querySelectorAll('[data-key]')].map(input=>[input.dataset.key,input.value]))}));}
function saveStatus(text){get('autosave-status').textContent=text;get('retry-draft').hidden=!text.includes('실패');}
function changed({propose=true}={}){
 dirty=true;editCounter++;get('acknowledged').checked=false;get('review-status').textContent='';saveStatus('수정 내용 저장 대기 중');refreshQuality();permissions();
 clearTimeout(saveTimer);saveTimer=setTimeout(()=>flushDraft().catch(error),700);
 if(propose)scheduleProposals();
}
async function flushDraft(){
 clearTimeout(saveTimer);
 if(savePromise)return savePromise;
 savePromise=(async()=>{
  try{
   while(dirty&&doc?.state==='REVIEW'){
    const id=doc.id,version=doc.version,counter=editCounter,rows=values(),org=get('alert-org').value;
    saveStatus('수정 내용 저장 중…');
    const result=await call('saveDraft',{id,version,rows,org,draftRevision,moneyReview:moneyValues()});
    if(doc?.id!==id||doc.version!==version)throw Error('문서가 변경됐습니다. 입력을 보관하고 다시 확인하세요.');
    draftRevision=result.draftRevision;if(result.quality)doc.quality=result.quality.map((q,i)=>({...q,warnings:[...q.warnings,...(doc.quality?.[i]?.warnings||[]).filter(w=>/OCR|재판독/.test(w))]}));doc.draft={revision:draftRevision,rows,org};doc.rows=rows;if(result.money){doc.money=result.money;renderMoney();}
    if(counter===editCounter){dirty=false;saveStatus('수정 내용 자동 저장됨');refreshQuality();}
   }
  }catch(e){saveStatus('자동 저장 실패 · 입력은 이 화면에 유지됩니다. 자동 저장 다시 시도를 눌러 주세요.');throw e;}
 })();
 try{await savePromise;}finally{savePromise=null;}
}

function moneyValues(){return Object.fromEntries(Object.keys(moneyFields).map(key=>[key,get('money-'+key).value||'']));}
function renderMoney({restore=false}={}){
 const money=doc?.money;get('document-money').hidden=!doc;
 if(!money){get('money-status').textContent='문서 집계 대조 정보가 없습니다.';return;}
 const labels={MATCH:'문서 집계·품목 계산 일치',REVIEW:'문서 금액 확인 필요',PARTIAL:'일부 문서 집계만 확인됨',NOT_PRINTED:'문서 집계 미기재·미인식'};
 get('money-status').textContent=(labels[money.state]||money.state)+(dirty?' · 수정 내용 저장 후 대조를 갱신합니다.':'');
 get('money-issues').textContent=[...(money.issues||[]),...(money.warnings||[]),...(money.notes||[])].map(text=>text.replace(/^(subtotal|tax|shipping|grandTotal) · /,(_,key)=>moneyFields[key]+' · ')).join(' · ');
 get('money-results').replaceChildren();
 for(const kind of ['subtotal','tax','shipping','grandTotal']){
  const line=element('p',moneyFields[kind]+' · 문서 '+(money.declared?.[kind]||'미확인')+' / 품목 계산 '+(money.calculated?.[kind]||'미확인'),'business-note');get('money-results').append(line);
 }
 get('money-evidence').replaceChildren();
 for(const [kind,values]of Object.entries(money.candidates||{}))for(const value of values)get('money-evidence').append(element('p',moneyFields[kind]+' · '+(value.origin==='GEMINI_VISION'?'원본 AI':'로컬 문자')+' · '+value.evidence+' · 통화 표기: '+(value.currencyRaw??value.currency??'미확인')+' / 확인 코드: '+(value.currency||'미확인')+(value.corrections?.length?' · 이미지 재판독 '+value.corrections.map(c=>c.before+' → '+c.after).join(', '):''),'business-note'));
 if(restore)for(const key of Object.keys(moneyFields)){get('money-'+key).value=money.review?.[key]||'';get('money-'+key).placeholder=money.declared?.[key]||'';}
}
function renderAnalysis(){
 const analysis=doc?.analysis,vision=analysis?.vision;
 const message=vision?.state==='DONE'?'원본 이미지·PDF 직접 판독 완료 · 로컬 OCR 결과와 비교':vision?.state==='PARTIAL'?'원본 AI 품목 미확인 · 로컬 품목을 유지했습니다. 누락을 확인하세요.':vision?.state==='FAILED'?'원본 AI 판독 보류 · '+vision.code+' · 현재 로컬 결과를 직접 검수하세요.':vision?.state==='NO_CONSENT'?'원본 AI 전송 동의 없음 · 로컬 OCR만 사용':vision?.mode==='TEXT_ONLY'?'문자 데이터 구조화 · 원본 이미지 판독 대상이 아닙니다.':'이전 문서 · 원본 AI 대조 기록 없음';
 const coverage=analysis?.coverage;let countNote='';
 if(coverage&&coverage.ocrRows!==coverage.visionRows){
  countNote=' · 품목 수: 로컬 '+coverage.ocrRows+' / 원본 AI '+coverage.visionRows;
  countNote+=coverage.ocrRows===0&&coverage.visionRows>0?' · 로컬 OCR 구조화 대조 불가':coverage.ocrRows>coverage.visionRows?' · 누락 확인 필요':' · 판독 차이 확인 필요';
 }
 get('analysis-status').textContent=message+countNote;
}

function scheduleProposals(){clearTimeout(proposalTimer);proposalTimer=setTimeout(()=>proposeProducts().catch(error),900);}
function previewSupported(){return /\.(pdf|png|jpe?g)$/i.test(doc?.name||'');}
async function showPreview(page=1){
 if(!doc||!previewSupported()){get('original-preview').hidden=true;return;}
 const ticket=++previewTicket,id=doc.id;get('preview-highlight').hidden=true;get('preview-image').src='';get('preview-status').textContent='보관 원본을 불러오는 중…';get('original-preview').hidden=false;
 try{
  const result=await call('preview',{id,page});if(ticket!==previewTicket||doc?.id!==id)return;
  if(!['image/png','image/jpeg'].includes(result.mime))throw Error('원본 미리보기 형식을 확인하세요.');
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))],{type:result.mime}));if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=url;
  get('preview-image').src=url;get('preview-image').alt=result.name+' 보관 원본 '+result.page+'페이지';previewPage=result.page;previewPages=result.pages;
  get('preview-status').textContent='보관 원본 · '+previewPage+'/'+previewPages+'페이지';get('preview-previous').disabled=previewPage<=1;get('preview-next').disabled=previewPage>=previewPages;
 }catch(e){if(ticket===previewTicket){get('preview-highlight').hidden=true;get('preview-image').src='';get('preview-status').textContent='원본 미리보기 실패 · '+e.message+' · 보관 원본 다운로드를 이용하세요.';}}
}
function permissions(){
 const review=doc?.state==='REVIEW',approved=['APPROVED','SENT'].includes(doc?.state),active=doc?.extraction&&['QUEUED','RUNNING'].includes(doc.extraction.state);
 for(const id of ['save','approve','add','map-sku','retry-draft'])get(id).disabled=busy||!review;
 get('map-sku').disabled=busy||!review;
 get('map-help').textContent=!review?'승인본은 변경할 수 없습니다.':'상품 후보는 자동으로 표시됩니다. 불확실한 상품만 선택하고 수량·금액을 확인한 뒤 승인하세요.';
 for(const id of ['excel','send'])get(id).disabled=busy||!approved;
 for(const id of ['submit','check-environment','probe-ai','sample'])get(id).disabled=busy;
 get('check-environment').disabled=busy||checking;
 const wait=Math.max(0,Math.ceil((probeUntil-Date.now())/1000));get('probe-ai').disabled=busy||wait>0;get('probe-ai').textContent=wait?'다시 확인 ('+wait+'초)':'AI 연결 확인';
 get('original').disabled=busy||!doc;
 get('show-history').disabled=busy||!doc;
 get('retry-extraction').hidden=!doc||!['REVIEW','FAILED_EXTRACTION','EXTRACTING'].includes(doc.state)||Boolean(active&&doc.extraction.lease>Date.now()/1000);
 get('retry-extraction').disabled=busy;
 get('resume').hidden=!doc||!(active||['QUEUED','RUNNING'].includes(doc.input?.run?.state));get('resume').disabled=busy;
 get('acknowledged').disabled=busy||!review;
 get('documents').disabled=busy;
 get('alert-org').disabled=busy;
 for(const input of get('lines').querySelectorAll('[data-key]')){if(input.tagName==='SELECT')input.disabled=busy||!review;else {input.disabled=busy;input.readOnly=!review;}}
 for(const key of Object.keys(moneyFields))get('money-'+key).disabled=busy||!review;
 for(const button of get('lines').querySelectorAll('button'))button.disabled=busy||button.textContent.includes('판매 중지')||(!review&&button.dataset.edit==='true');
}
function highlight(row,key){
 const number=Number(row.querySelector('[data-key=line]')?.value),value=row.querySelector('[data-key='+key+']')?.value||'';
 for(const line of get('source').children)line.classList.toggle('source-selected',Number(line.dataset.number)===number);
 const page=doc.sourceLines?.find(r=>Number(r.number)===number)?.page;if(page&&page!==previewPage&&previewSupported())showPreview(page);
 const line=[...get('source').children].find(n=>Number(n.dataset.number)===number);
 get('evidence-status').textContent=(fields[key]||'품목')+' · '+(line?'원문 '+number+'행 · '+value:'근거 행을 확인하세요.');
 const comparison=doc.analysis?.comparison?.find(r=>Number(r.line)===number);const raw=doc.sourceLines?.find(r=>Number(r.number)===number);
 const box=comparison?.box?.length?comparison.box:raw?.box&&raw?.imageSize?[raw.box[1]*1000/raw.imageSize[1],raw.box[0]*1000/raw.imageSize[0],(raw.box[1]+raw.box[3])*1000/raw.imageSize[1],(raw.box[0]+raw.box[2])*1000/raw.imageSize[0]]:null;
 const overlay=get('preview-highlight');overlay.hidden=!box;if(box&&overlay.style){overlay.style.top=box[0]/10+'%';overlay.style.left=box[1]/10+'%';overlay.style.height=(box[2]-box[0])/10+'%';overlay.style.width=(box[3]-box[1])/10+'%';}
 if(line&&Number.isFinite(line.offsetTop))get('source').scrollTop=Math.max(0,line.offsetTop-get('source').offsetTop-get('source').clientHeight/3);
}
function renderLine(row={},quality={warnings:[]}){
 const box=element('fieldset');box.dataset.rowKey=row.rowKey||crypto.randomUUID();box.append(element('legend','품목 '+(get('lines').children.length+1)));
 const warnings=element('p',quality.warnings?.length?quality.warnings.join(' · '):'원문과 수량·금액을 최종 확인하세요.','document-warning');warnings.dataset.warnings='true';warnings.setAttribute('role','status');box.append(warnings);
 const advanced=element('details',null,'document-row-advanced');advanced.append(element('summary','업체·상품 코드·근거 행 상세'));
 for(const [key,title]of Object.entries(fields)){
  const label=element('label',title);let input;
  if(key==='quantityUnit'){
   input=element('select');for(const [value,text]of [['','확인 필요'],['pack','포장 수로 확인'],['g','g · 포장 환산 필요'],['kg','kg · 포장 환산 필요'],['ml','mL · 포장 환산 필요'],['l','L · 포장 환산 필요'],['ea','개 · 포장 환산 필요']])input.append(new Option(text,value));
   input.value=row[key]==='포장'?'pack':String(row[key]||'').toLowerCase();
  }else{input=element('input');input.value=row[key]??'';input.maxLength=1000;if(['qty','unitPrice','tax','total','line'].includes(key)){input.type='number';input.min=key==='line'?1:0;input.step=key==='line'?1:'any';}}
  input.dataset.key=key;input.setAttribute('aria-label',title);input.disabled=doc.state!=='REVIEW';input.onfocus=()=>highlight(box,key);input.oninput=()=>{changed();if(key==='line')highlight(box,key);};input.onchange=input.oninput;label.append(input);(['supplier','mappedSupplier','sku','line'].includes(key)?advanced:box).append(label);
 }
 box.append(advanced);
 const jump=element('button','원문 근거 보기','secondary document-evidence-action');jump.type='button';jump.onclick=()=>{highlight(box,'item');get('source').scrollIntoView({block:'center',behavior:'smooth'});};box.append(jump);
 const candidates=element('div',null,'document-candidates');candidates.dataset.candidates='true';box.append(candidates);
 if(doc.state==='REVIEW'){const remove=element('button','이 품목 삭제','secondary');remove.type='button';remove.dataset.edit='true';remove.onclick=()=>{box.remove();changed();};box.append(remove);}
 get('lines').append(box);
}
function renderSource(lines){
 get('source').replaceChildren();
 for(const row of lines){
  const line=element('div',null,'document-source-line');line.dataset.number=String(row.number);
  const text=element('span',row.text||' ','document-source-text');
  if(row.origin==='GEMINI_VISION')text.append(element('small','원본 AI 판독 근거','document-source-origin'));
  line.append(element('span',row.number,'document-line-number'),text);
  line.title=(row.attachment?row.attachment+' · ':'')+'페이지 '+(row.page||1);get('source').append(line);
 }
}

function renderInput(){
 const run=doc.input?.run,lines=doc.input?.lines||[];get('delivery-status').textContent=run?(phases[run.state]||run.state)+' · '+lines.filter(r=>r.state==='VERIFIED').length+'/'+lines.length+'행 재조회 일치'+(run.error?' · '+run.error:''):'승인 후 모의 입력을 요청할 수 있습니다.';
 get('delivery-lines').replaceChildren();for(const row of lines){const item=element('p','품목 '+row.line_no+' · '+(phases[row.state]||row.state)+' · '+row.record+(row.error?' · 오류 코드 '+row.error:''));get('delivery-lines').append(item);}
}
function render(){
 draftRevision=doc.draft?.revision||0;if(doc.draft){doc.rows=doc.draft.rows;doc.quality=doc.draft.quality||doc.quality;}
 get('review').hidden=!doc||['EXTRACTING','FAILED_EXTRACTION'].includes(doc.state);get('delivery').hidden=!['APPROVED','SENT'].includes(doc.state);get('document-history').hidden=false;
 renderSource(doc.sourceLines||doc.source.split(/\r\n|[\r\n\f]/).map((text,i)=>({number:i+1,text,page:1})));
 get('lines').replaceChildren();doc.rows.forEach((row,i)=>renderLine(row,doc.quality?.[i]));if(!doc.rows.length&&doc.state==='REVIEW')renderLine();
 renderAnalysis();renderMoney({restore:true});refreshQuality();saveStatus(doc.draft?'수정 내용 자동 저장됨 · 이어서 검수하세요.':'수정하면 자동 저장됩니다.');get('review-status').textContent='';
 get('message').textContent=doc.name+' · '+states[doc.state]+' · v'+doc.version+' · '+doc.note;
 get('message').dataset.level='info';
 get('document-state').textContent=states[doc.state]+' · v'+doc.version;
 get('document-progress').textContent=['EXTRACTING','FAILED_EXTRACTION'].includes(doc.state)?'다음: 추출 결과 확인':doc.state==='REVIEW'?'불확실한 품목과 원본·수량·금액을 확인한 뒤 승인하세요.':doc.state==='APPROVED'?'다음: 승인본 Excel 또는 내부 모의 입력·재조회 대조':'내부 모의 원장 대조 완료 · 외부 ERP 전송은 연동 관리에서 별도로 요청하세요.';
 get('metrics').textContent=doc.metrics||'';get('job-status').textContent=doc.extraction?('추출 '+(phases[doc.extraction.state]||doc.extraction.state)+' · '+doc.extraction.stage+(doc.extraction.error_code?' · '+doc.extraction.error_code:'')+' · 창을 닫아도 서버 실행 중에는 작업이 이어집니다.') :'';
 if(['APPROVED','SENT'].includes(doc.state))get('job-status').textContent='승인본 보관 완료 · 승인한 내용으로 출력할 수 있습니다.';else if(doc.state==='REVIEW')get('job-status').textContent='추출 완료 · 필요한 항목을 원본과 확인한 뒤 승인하세요.';
 get('history').replaceChildren(...doc.history.map(row=>new Option('v'+row.version+' · '+({INITIAL:'최초 추출',EXTRACTED:'추출 결과',SAVE:'검수본 저장',APPROVE:'승인',LEGACY:'기존 기록',BEFORE_RETRY:'재추출 전 보관'}[row.action]||row.action),String(row.version))));
 get('history').value=String(doc.version);get('acknowledged').checked=false;renderInput();permissions();if(previewSupported())showPreview(1);else get('original-preview').hidden=true;if(doc.state==='REVIEW')scheduleProposals();
}
async function open(id,{poll=false}={}){
 const ticket=++opening,result=await call('get',{id});await loadCatalog();if(ticket!==opening)return;
 const option=[...get('documents').options].find(row=>row.value===result.id);if(option)option.textContent=result.name+' · '+(states[result.state]||result.state)+' · v'+result.version+' · #'+result.id.slice(0,8);
 const signature=JSON.stringify([result.version,result.state,result.draft?.revision,result.extraction,result.input,catalogOrg,catalogReady]);
 if(poll&&(dirty||busy||savePromise)){
  if(doc&&(result.version!==doc.version||result.state!==doc.state))get('job-status').textContent='다른 화면에서 문서 버전이 변경됐습니다. 현재 입력을 별도로 보관하고 문서를 다시 여세요.';
  refreshQuality();permissions();
  return;
 }
 if(poll&&signature===lastPoll)return;
 if(poll&&doc?.state==='REVIEW'&&doc.id===result.id&&doc.version===result.version&&draftRevision===(result.draft?.revision||0)&&doc.state===result.state){lastPoll=signature;refreshQuality();permissions();scheduleProposals();return;}
 doc=result;lastPoll=signature;dirty=false;render();
}
async function list(id){
 const result=await call('list');get('documents').replaceChildren(...result.documents.map(row=>new Option(row.name+' · '+(states[row.state]||row.state)+' · v'+row.version+' · #'+row.id.slice(0,8),row.id)));
 if(result.documents.length){const selected=result.documents.some(r=>r.id===id)?id:result.documents[0].id;get('documents').value=selected;await open(selected);}
}
async function health(){
 if(checking)return;checking=true;permissions();get('environment').textContent='실행 환경을 확인하고 있습니다. · 최대 15초';
 try{
 const result=await call('health');
 if(!result.ocr||!Array.isArray(result.ocr.missing)||!result.pdf||!result.ai)throw Error('문서 서버의 준비 상태 응답이 맞지 않습니다.');
 get('environment').replaceChildren();
 const status=(title,ready,note)=>{const p=element('p');p.append(element('strong',title+' · '+(ready?'준비됨':'확인 필요')),element('span',' — '+note));get('environment').append(p);};
 status('OCR',result.ocr.ready,result.ocr.message+(result.ocr.missing.length?' 누락: '+result.ocr.missing.join(', '):''));
 status('PDF 텍스트',result.pdf.text,'Poppler pdfinfo·pdftotext');status('스캔 PDF',result.pdf.scan&&result.ocr.ready,'PDF 이미지 변환과 OCR 언어팩이 모두 필요합니다.');
 status('AI 설정',result.ai.configured,result.ai.message);status('백그라운드 처리',result.jobsEnabled,result.jobsEnabled?'서버 실행 중 자동 처리·재개':'서버 설정에서 문서 자동 처리가 꺼져 있습니다.');get('environment').append(element('p','입력 대상 · 내부 모의 원장 / 실제 ERP 미연결','business-note'));
 }catch(e){get('environment').textContent='환경 점검 실패 · '+checkError(e);}
 finally{checking=false;permissions();}
}
get('documents').onchange=()=>perform(async()=>{const id=get('documents').value;try{await flushDraft();await open(id);}catch(e){get('documents').value=doc.id;throw e;}});
get('uncertain-only').onchange=refreshQuality;action('retry-draft',flushDraft);
action('check-environment',health);
action('probe-ai',async()=>{
 const started=Date.now(),output=get('ai-connection-status');output.hidden=false;output.dataset.level='info';output.textContent='AI 연결을 확인하고 있습니다. · 예시 문장만 전송합니다.';
 function countdown(){if(closed)return;permissions();if(probeUntil>Date.now())setTimeout(countdown,1000);}
 try{const result=await call('probe');probeUntil=result.retryAfter?Date.now()+result.retryAfter*1000:started+30000;countdown();output.dataset.level=result.ready||result.code==='AI_COOLDOWN'?'info':'error';output.textContent=(result.code==='AI_COOLDOWN'?'재요청 대기':result.ready?'연결 확인 완료':'연결 확인 필요')+' · '+(result.code?result.code+' · ':'')+result.message;}
 catch(e){output.textContent='연결 확인 실패 · '+checkError(e);}
});
action('submit',async()=>{
 await flushDraft();
 const file=get('upload').files[0];if(!file||file.size>5000000)throw Error('5MB 이하 파일을 선택하세요.');
 const content=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('파일을 읽지 못했습니다.'));reader.readAsDataURL(file);});
 const result=await call('upload',{name:file.name,content,ai:get('ai').checked});await list(result.id);if(result.duplicate)get('message').append(' · 기존 접수 문서입니다. 중복 추출하지 않았습니다.');
});
action('add',()=>{renderLine();changed();});
for(const actionName of ['save','approve'])action(actionName,async()=>{
 await flushDraft();const result=await call(actionName,{id:doc.id,version:doc.version,draftRevision,rows:values(),moneyReview:moneyValues(),org:get('alert-org').value,acknowledged:get('acknowledged').checked});dirty=false;await list(result.id);
},actionName==='approve'?()=>{
 const issues=requiredIssues();if(!issues.length)return true;
 refreshQuality();error(Error(issueTitle(issues[0])+' · 표시된 입력칸 또는 상품 후보를 확인하세요.'));focusIssue(issues[0]);return false;
}:undefined);
action('retry-extraction',async()=>{await flushDraft();if(!confirm('현재 검수본은 이력에 보관합니다. 보관 원본에서 다시 추출할까요?'))return;await call('retryExtraction',{id:doc.id,version:doc.version,draftRevision,ai:get('ai').checked,discardDraft:true});dirty=false;await open(doc.id);});
action('resume',async()=>{await call('processPending',{id:doc.id});await open(doc.id);});
action('original',async()=>{const result=await call('original',{id:doc.id});download(result.content,result.name);});
action('send',async()=>{await call('send',{id:doc.id,version:doc.version});await open(doc.id);});
action('excel',async()=>{const result=await call('excel',{id:doc.id,version:doc.version});download(result.content,'SmartNF-'+doc.id+'-v'+doc.version+'.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');});
action('show-history',async()=>{const result=await call('history',{id:doc.id,version:Number(get('history').value)});get('history-rows').hidden=false;get('history-rows').textContent=(result.money?'문서 금액 확인 '+JSON.stringify(result.money)+'\n':'')+'v'+result.version+' · '+result.action+'\n'+result.rows.map((row,i)=>'품목 '+(i+1)+'\n'+Object.entries(fields).map(([key,title])=>title+': '+(row[key]||'미확인')).join(' · ')).join('\n\n');});
async function proposeProducts(){
 if(busy||doc?.state!=='REVIEW'||!get('alert-org').value)return;
 const org=get('alert-org').value,id=doc.id,version=doc.version,counter=editCounter,ticket=++proposalTicket;
 const result=await api('/api/me/business-trade/documentMap',{org,doc:id,version,rows:values()},AbortSignal.timeout(15000));
 if(ticket!==proposalTicket||doc?.id!==id||version!==doc.version||counter!==editCounter||org!==get('alert-org').value||busy)return;
 if(result?.error)throw Error(result.error);if(!Array.isArray(result?.['품목 제안']))throw Error('상품 후보를 확인하지 못했습니다. 후보 다시 찾기를 눌러 주세요.');
 let linked=false;
 for(const proposal of result['품목 제안']){
  const row=get('lines').children[proposal.index-1];if(!row)continue;const candidates=row.querySelector('[data-candidates]');candidates.replaceChildren();
  const sku=row.querySelector('[data-key=sku]'),supplier=row.querySelector('[data-key=mappedSupplier]');
  const automatic=proposal.candidates.find(item=>item.id===proposal.autoLink);
  if(automatic&&!sku.value){sku.value=automatic.id;supplier.value=automatic.supplier;linked=true;}
  candidates.append(element('p',sku.value?'연결 상품 · '+(proposal.candidates.find(item=>item.id===sku.value)?.name||sku.value):proposal.reason,'business-note'));
  for(const item of proposal.candidates){
   const selected=sku.value===item.id;
   const button=element('button',item.name+' · '+item.supplier+' · '+item.pack+' '+item.unit+'/포장'+(item.nameSpecMatches?' · 이름·규격 대조 필요':'')+(item.active===false?' · 판매 중지':selected?' · 연결됨':' · 선택'),'secondary');button.type='button';button.dataset.edit='true';button.disabled=item.active===false;
   button.onclick=()=>{
    if(item.active===false)return;
    if(item.supplierMatches===false&&!confirm('원문 업체명과 다른 등록 업체입니다. 원문·사업자 정보를 대조한 후 연결할까요?'))return;
    const input=row.querySelector('[data-key=item]');
    if(normalizeName(input.value)!==normalizeName(item.name)){
     if(!confirm('검수 품목명 «'+input.value+'»와 등록 상품명 «'+item.name+'»가 다릅니다. 보관 원본을 대조한 뒤 등록명으로 적용할까요?'))return;
     input.value=item.name;
    }
    sku.value=item.id;supplier.value=item.supplier;changed();candidates.append(element('p','선택됨 · '+item.name+' · '+item.pack+' '+item.unit+'/포장 · 수량·단가·세금은 원본과 확인하세요.','business-note'));
   };candidates.append(button);
  }
 }
 if(linked)changed({propose:false});refreshQuality();permissions();
}
get('map-sku').onclick=()=>proposeProducts().catch(error);
action('preview-previous',()=>showPreview(Math.max(1,previewPage-1)));
action('preview-next',()=>showPreview(Math.min(previewPages,previewPage+1)));
get('preview-zoom').onclick=()=>{const image=get('preview-image');image.style.width=image.style.width==='1600px'?'100%':'1600px';get('preview-zoom').textContent=image.style.width==='1600px'?'원본 맞춰 보기':'원본 크게 보기';};
action('sample',async()=>{
 if(!get('alert-org').value)throw Error('작업 업체를 먼저 선택하세요.');
 const result=await call('sample',{org:get('alert-org').value,format:get('sample-format').value||'txt'});download(result.content,result.name,result.mime||'text/plain;charset=utf-8');
});
async function poll(){
 try{if(!closed&&!document.hidden&&doc&&!busy)await open(doc.id,{poll:true});}catch(e){get('job-status').textContent='자동 확인 보류 · '+e.message;}
 if(!closed)timer=setTimeout(poll,2500);
}
window.addEventListener('pagehide',()=>{closed=true;clearTimeout(timer);clearTimeout(saveTimer);clearTimeout(proposalTimer);if(previewUrl)URL.revokeObjectURL(previewUrl);});
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
get('alert-org').addEventListener('change',()=>{catalogOrg='';get('acknowledged').checked=false;for(const row of get('lines').children)row.querySelector('[data-candidates]')?.replaceChildren();if(doc?.state==='REVIEW')changed();return loadCatalog().then(()=>{refreshQuality();permissions();scheduleProposals();});});
window.addEventListener('smartnf-business-changed',()=>{loadCatalog(true).then(()=>{refreshQuality();permissions();scheduleProposals();});});
for(const key of Object.keys(moneyFields))get('money-'+key).oninput=()=>changed({propose:false});
permissions();get('environment').dataset.screenReady='true';
Promise.allSettled([health(),list().catch(error)]).finally(()=>{permissions();poll();});

if(new URLSearchParams(location.search).get('sample')==='eml'){get('sample-format').value='eml';get('sample-options').open=true;}
