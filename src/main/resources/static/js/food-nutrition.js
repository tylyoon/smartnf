"use strict";
(() => {
  const root = document.getElementById('fn-results');
  if (!root) return;
  let previousRows,representatives=[];
  let visualizer;
  const catalog=()=>window.SmartNFFoodCatalogUI;
  const $ = id => document.getElementById(id);
  const C=window.SmartNFFoodCategories,S=window.SmartNFFoodSearch;
  const taxonomy=window.SmartNFFoodTaxonomy;
  let searched=false;
  let semanticRequest=0,searching=false,searchRun=0;
  let automaticClassification=false,manualWholeQuery=null;
  const state = {manifest:null,source:'rda_10_4',index:[],filtered:[],page:0,selected:null,category:'',cuisine:'',subcategory:'',beefGrade:'',riceType:'',ricePart:'',load:0,detail:0};
  let requestedId = new URLSearchParams(location.search).get('food');
  if(requestedId && !/^(rda_10_4|mfds_dishes):[A-Za-z0-9_-]{1,80}$/.test(requestedId))requestedId=null;
  if(requestedId)state.source=requestedId.split(':')[0];
  document.querySelectorAll('[data-source]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===state.source)));
  const cache = new Map();
  const pageSize = 20;
  const norm = text => String(text || '').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
  function el(tag,text,cls) { const node=document.createElement(tag); if(text!==undefined) node.textContent=String(text); if(cls)node.className=cls; return node; }
  const basis=taxonomy.basis;
  async function json(path) { const response=await fetch(path,{credentials:'same-origin'});if(!response.ok)throw new Error('DATA_UNAVAILABLE');return response.json(); }
  function dataUrl(file) {
    if (!/^[a-z0-9_-]+\.json$/.test(file) || !/^v-[a-f0-9]{20}$/.test(state.manifest.version)) throw new Error('INVALID_DATA_PATH');
    return '/js/data/food-nutrition/'+state.manifest.version+'/'+file;
  }
  function status(text) {$('fn-status').textContent=text;}
  function resetDetail() {
    state.detail++;state.selected=null;
  }
  async function loadSource() {
    window.SmartNFFoodFlow?.setScope(state.source==='rda_10_4'?'ingredient':'dish');
    automaticClassification=false;manualWholeQuery=null;searchRun++;finishSearch();
    const token=++state.load;searched=false;semanticRequest++;$('fn-semantic').hidden=true;$('fn-semantic-results').replaceChildren();$('fn-spelling').replaceChildren();state.category='';state.subcategory='';$('fn-classification').hidden=true;state.index=[];state.filtered=[];state.page=0;resetDetail();
    $('fn-retry').hidden=true;status('자료를 불러오고 있습니다.');render();
    try {
      await taxonomy.ready(state.manifest.version);
      const indexes=await Promise.all(['rda_10_4','mfds_dishes'].map(async source=>{const meta=state.manifest.sources[source],key=dataUrl(meta.index);if(!cache.has(key))cache.set(key,json(key).catch(error=>{cache.delete(key);throw error;}));const rows=await cache.get(key);if(!Array.isArray(rows)||rows.length!==meta.count)throw Error('INVALID_INDEX');return rows;}));
      if(token!==state.load)return;
      const I=window.SmartNFFoodIdentity,all=indexes.flat();
      if(requestedId){const requested=all.find(r=>r.id===requestedId);if(requested){state.source=I.kind(requested)==='ingredient'?'rda_10_4':'mfds_dishes';document.querySelectorAll('[data-source]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===state.source)));}}
      window.SmartNFFoodFlow?.setScope(state.source==='rda_10_4'?'ingredient':'dish');
      const rows=all.filter(row=>state.source==='rda_10_4'?I.kind(row)==='ingredient':I.kind(row)!=='ingredient');
      if(state.source==='mfds_dishes'){
        try{const provenance=await json('/js/data/dish-search-details.json');if(token!==state.load)return;if(provenance.nutrition_version===state.manifest.version)for(const row of rows)row.dishDetail=provenance.details[row.id]||'';}catch{/* Original index and code detail remain available. */}
      }
      if(token!==state.load)return;
      state.index=rows;
      $('fn-classification').hidden=false;
      status('');filter();
      if(requestedId){const row=rows.find(r=>r.id===requestedId);searched=!!row;requestedId=null;if(row){state.filtered=[row];render();status('선택한 식품의 성분과 출처를 보여드립니다.');openRecord(row);}else status('선택한 식품 자료를 찾지 못했습니다. 이름으로 다시 검색해 주세요.');}
    } catch(error) {if(token!==state.load)return;status('자료를 불러오지 못했습니다. 화면 데이터 준비와 서버 실행 상태를 확인해 주세요.');$('fn-retry').hidden=false;}
  }
  function chooseCategory(id){automaticClassification=false;state.category=id;manualWholeQuery=id?null:S.norm($('fn-query').value);searched=true;accordion.close();filter();}
  function inferClassification(input,rows){
    if(!C||!input||input===manualWholeQuery||state.category||!rows.length)return;
    const categories=new Set(rows.map(row=>C.rowCategory(state.source,row)));
    if(categories.size!==1)return;
    const [category]=categories;
    state.category=category;
    automaticClassification=true;

  }
  function renderCategories(){
    if(!C||!state.index.length)return;
    const allowed=eligibleRows();
    catalog().photoCategories($('fn-categories'),$('fn-category-credits'),state.source,state.category,
      id=>allowed.filter(row=>!id||C.rowCategory(state.source,row)===id).length,chooseCategory);
  }
  function eligibleRows(){const A=window.SmartNFAllergy,profile=A?.profile();return state.index.filter(row=>!A||A.inspect(row,profile).allowed);}
  function scopedRows(){return eligibleRows().filter(row=>!state.category||C.rowCategory(state.source,row)===state.category);}
  function filter() {
    if(!searching){const button=$('fn-search-form').querySelector('button[type="submit"]');button.textContent='검색';button.classList.remove('search-complete');}
    semanticRequest++;$('fn-semantic-results').replaceChildren();$('fn-semantic-status').textContent='';$('fn-semantic-run').disabled=false;
    const input=$('fn-query').value,query=S.query(input),queryKey=S.norm(input);
    if(manualWholeQuery!==queryKey)manualWholeQuery=null;
    if(automaticClassification){state.category='';state.subcategory='';automaticClassification=false;}
    const scope=scopedRows();
    const matched=searched?taxonomy.search(scope,input):[];
    if(searched)inferClassification(queryKey,matched);
    state.filtered=matched.slice().sort((a,b)=>S.rank(a,input)-S.rank(b,input)||a.name.localeCompare(b.name,'ko')||a.id.localeCompare(b.id));
    $('fn-query-note').textContent=input.trim()&&S.norm(input)!==S.norm(query)?'“'+input.trim()+'” → “'+query+'” 명칭으로 함께 검색합니다.':'';
    const spelling=$('fn-spelling');spelling.replaceChildren();if(searched&&input.trim()&&state.filtered.length<5){for(const name of S.suggestions(scope,input)){const button=el('button','“'+name+'” 검색');button.type='button';button.addEventListener('click',()=>{$('fn-query').value=name;filter();});spelling.append(button);}}
    $('fn-semantic').hidden=!searched||!input.trim()||state.filtered.length>=5;
    state.page=0;if(state.selected&&!state.filtered.some(r=>r.id===state.selected))resetDetail();renderCategories();render();
  }
  $('fn-semantic-run').addEventListener('click',async()=>{
    const token=++semanticRequest,input=$('fn-query').value,rows=scopedRows();$('fn-semantic-run').disabled=true;$('fn-semantic-status').textContent='관련 후보를 찾고 있습니다.';$('fn-semantic-results').replaceChildren();
    try{const candidates=await window.SmartNFFoodSemantic.search(input,rows,state.manifest.version);if(token!==semanticRequest)return;
      $('fn-semantic-status').textContent=candidates.length?'의미가 비슷한 참고 후보입니다. 같은 식품·알레르기 안전성을 뜻하지 않습니다. 이름·조리 상태·출처를 직접 확인하세요.':'현재 조건에서 관련 후보를 찾지 못했습니다. 이름이나 분류를 바꿔 보세요.';
      for(const {row} of candidates){const li=el('li'),button=el('button');button.type='button';button.dataset.semanticFoodId=row.id;button.append(el('strong',row.name),el('span',row.group+' · '+basis(row.basis)));button.addEventListener('click',()=>{if(state.filtered.some(item=>item.id===row.id)){openRecord(row);return;}const related=accordion.card({name:row.name,rows:[row]});li.append(related);button.remove();related.openFood(row);});li.append(button);$('fn-semantic-results').append(li);}
    }catch(e){if(token===semanticRequest)$('fn-semantic-status').textContent='의미 검색 자료를 불러오지 못했습니다. 일반 검색은 계속 이용할 수 있으며 다시 시도할 수 있습니다.';}
    finally{if(token===semanticRequest)$('fn-semantic-run').disabled=false;}
  });
  function groupedResults(){
    if(previousRows!==state.filtered){
      previousRows=state.filtered;
      representatives=catalog().group(previousRows);
    }
    return representatives;
  }
  const detailPanel=$('fn-detail');
  const accordion=catalog().accordion(detailPanel,detail,resetDetail);
  const visibleCards=new Map();
  function openRecord(row){
    const index=groupedResults().findIndex(entry=>entry.rows.some(item=>item.id===row.id));
    if(index<0)return;
    const page=Math.floor(index/pageSize);
    if(page!==state.page){state.page=page;render();}
    visibleCards.get(row.id)?.openFood(row);
  }
  function render() {
    const selected=state.selected;
    accordion.close();visibleCards.clear();root.replaceChildren();
    const groups=groupedResults(),count=groups.length,visible=catalog().pageSlice(groups,state.page,pageSize),pages=count?visible.total:0;
    state.page=visible.current;
    $('fn-result-count').textContent='대표 식품 '+count.toLocaleString('ko-KR')+'건';
    $('fn-empty').hidden=!!count;$('fn-empty').textContent=searched?'검색 조건에 맞는 식품이 없습니다.':'대분류를 선택하거나 식품 이름을 검색하세요.';
    $('fn-page').textContent=pages ? (state.page+1)+' / '+pages : '0 / 0';
    $('fn-prev').disabled=state.page===0;$('fn-next').disabled=(state.page+1)*pageSize>=count;
    for(const entry of visible.items){
      const li=el('li'),card=accordion.card(entry);
      for(const row of entry.rows)visibleCards.set(row.id,card);
      li.append(card);
      root.append(li);
    }
    const row=state.filtered.find(item=>item.id===selected);
    if(row)visibleCards.get(row.id)?.openFood(row);
  }
  async function readRecord(row){
    const key=dataUrl(row.chunk);
    if(!cache.has(key))cache.set(key,json(key).catch(error=>{cache.delete(key);throw error;}));
    const chunk=await cache.get(key),record=chunk[row.id];
    if(!record||record.id!==row.id)throw new Error('DETAIL_NOT_FOUND');
    return record;
  }
  async function detail(row,reason) {
    const token=++state.detail;state.selected=row.id;
    const heading=$('fn-detail-heading'),headingRow=catalog().detailHeading(heading);
    headingRow.querySelector('button')?.remove();
    $('fn-detail-heading').textContent=taxonomy.concise(row);$('fn-detail').querySelector('.fn-muted').textContent='상세정보를 불러오고 있습니다.';$('fn-detail-body').replaceChildren();
    try {
      const record=await readRecord(row);if(token!==state.detail)return;
      const body=$('fn-detail-body');let pickButton;

      $('fn-detail').querySelector('.fn-muted').textContent=record.group+' · '+basis(record.basis_raw);

      if(window.SmartNFFoodFlow){const flow=window.SmartNFFoodFlow;const button=el('button',flow.selection().items.some(x=>x.id===record.id)?'✓ 선택됨 · 해제':'나의 선택에 담기','fc-primary');button.type='button';const registrationBadge=el('small','확정 등록됨 · 임시 연동');registrationBadge.dataset.registrationBadge=record.id;registrationBadge.hidden=!window.SmartNFFoodRegistration?.has(record.id);body.append(registrationBadge);button.dataset.foodSelect=record.id;button.dataset.selected=String(flow.selection().items.some(x=>x.id===record.id));button.setAttribute('aria-pressed',button.dataset.selected);const allergy=window.SmartNFAllergy?.inspect(record);if(allergy&&!allergy.allowed){button.disabled=true;button.textContent='현재 알레르기 조건에서 제외';body.append(el('p',allergy.reason,'fa-filter-note'));}button.addEventListener('click',()=>{try{flow.toggle(record,'manual',[]);flow.message('');}catch(error){flow.message(error.message);}});pickButton=button;}
      const materials=catalog().materials(body);

      const source=el('details');source.append(el('summary','자료 출처 및 대표값 기준'));
      const dl=el('dl',undefined,'fn-provenance');
      const entries=[['식품중량 원문',record.portion_raw||'미제공'],['선정 근거',reason],['원본 식품명',record.name],['제공 자료',state.manifest.sources[record.id.split(':')[0]].publisher],['원본 출처',record.source_attribution||'미기재'],['시트',record.source_sheet],['원본 행',record.excel_row],['표시 기준',basis(record.basis_raw)],['식품코드',record.source_code]];
      const metaLabels={index:'자료 순번',version:'성분표 버전',state_description:'식품 상태 원문'};
      Object.entries(record.source_metadata||{}).forEach(([key,value])=>entries.push([metaLabels[key]||key,String(value)]));
      entries.forEach(([key,value])=>{dl.append(el('dt',key),el('dd',value??'미기재'));});source.append(dl,
        el('p','100g·100mL 등 표시 기준량과 실제 섭취량은 다릅니다. 음식의 분량은 원문 기준이며 개인 권장량이나 섭취 적합성을 판정하지 않습니다.','fn-small-note'),
        el('p','자료 없음·미측정·미량은 실제 0과 다릅니다. 인용·산출값은 직접 측정값과 구분합니다.','fn-small-note'),
        el('p','같은 이름이라도 원재료·제품·조리법에 따라 성분이 달라질 수 있으니 실제 제품 표시도 확인하세요.','fn-small-note'));
      visualizer??=catalog().visualizer();
      visualizer(body,record,window.SmartNFAllergy?.inspect(record),[],materials);
      body.append(materials);materials.append(catalog().allNutrients(record),source);catalog().appendOriginals(materials,detailPanel);
      if(state.source==='mfds_dishes'&&window.SmartNFDishRecipes){
        const recipes=window.SmartNFDishRecipes;
        recipes.ready().then(()=>{
          if(token!==state.detail||!recipes.candidates(record).length)return;
          const recipeActions=el('div');materials.prepend(recipeActions);recipes.mount(record,materials,recipeActions);
        }).catch(()=>{});
      }
      if(pickButton)headingRow.append(pickButton);
    } catch(error) {if(token!==state.detail)return;$('fn-detail').querySelector('.fn-muted').textContent='상세정보를 불러오지 못했습니다. 목록에서 다시 선택해 주세요.';}
  }
  document.querySelectorAll('[data-source]').forEach(button=>button.addEventListener('click',()=>{
    if(button.dataset.source===state.source)return;state.source=button.dataset.source;
    document.querySelectorAll('[data-source]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    $('fn-query').value='';loadSource();
  }));
  $('fn-query').addEventListener('input',()=>{searchRun++;finishSearch();semanticRequest++;});
  function finishSearch(){
    const button=$('fn-search-form').querySelector('button[type="submit"]');
    searching=false;button.disabled=false;button.textContent='검색';button.removeAttribute('aria-busy');
  }
  $('fn-search-form').addEventListener('submit',event=>{
    event.preventDefault();
    if(!state.index.length)return;
    const run=++searchRun,button=$('fn-search-form').querySelector('button[type="submit"]');
    searching=true;button.disabled=true;button.textContent='검색 중…';button.setAttribute('aria-busy','true');
    setTimeout(()=>{
      if(run!==searchRun)return;
      try{searched=true;filter();status('');}
      catch{state.filtered=[];state.page=0;render();status('검색을 완료하지 못했습니다. 다시 검색해 주세요.');}
      finally{finishSearch();}
    },0);
  });
  $('fn-search-reset').addEventListener('click',()=>{
    searchRun++;finishSearch();accordion.close();visualizer?.clear();searched=false;semanticRequest++;requestedId=null;
    $('fn-query').value='';manualWholeQuery=null;automaticClassification=false;state.category=state.subcategory='';
    resetDetail();filter();
  });
  $('fn-prev').addEventListener('click',()=>{if(state.page>0){state.page--;render();}});
  $('fn-next').addEventListener('click',()=>{if((state.page+1)*pageSize<groupedResults().length){state.page++;render();}});
  async function init() {try{state.manifest=await json('/js/data/food-nutrition/manifest.json');await loadSource();}catch(error){status('식품 자료가 아직 준비되지 않았습니다. 화면 데이터 준비 후 다시 불러와 주세요.');$('fn-retry').hidden=false;}}
  window.addEventListener('smartnf-allergy-change',()=>{resetDetail();filter();});
  window.addEventListener('smartnf-food-selection',()=>{const flow=window.SmartNFFoodFlow;if(flow)document.querySelectorAll('[data-food-select]').forEach(button=>{if(button.disabled)return;const selected=flow.selection().items.some(x=>x.id===button.dataset.foodSelect);button.textContent=selected?'✓ 선택됨 · 해제':'나의 선택에 담기';button.dataset.selected=String(selected);button.setAttribute('aria-pressed',String(selected));});});
  window.addEventListener('smartnf-draft-inputs-reset',()=>{manualWholeQuery=null;if(state.index.length)filter();});$('fn-retry').addEventListener('click',init);init();
})();
