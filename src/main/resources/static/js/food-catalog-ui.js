'use strict';
(()=>{
 const nutrients={
  energy:['열량','kcal','#ce527d'],carbohydrate:['탄수화물','g','#597bd5'],protein:['단백질','g','#9365cc'],
  fat:['지방','g','#df7952'],sugars:['당류','g','#e9a02e'],fiber:['식이섬유','g','#289b70'],
  sodium:['나트륨','mg','#328ac1'],potassium:['칼륨','mg','#159a9c'],
  calcium:['칼슘','mg','#7558a3'],magnesium:['마그네슘','mg','#a16429'],
  saturated_fat:['포화지방','g','#af5949'],trans_fat:['트랜스지방','g','#86595d']
 };
 const element=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
 };
 const format=value=>value.toLocaleString('ko-KR',{maximumFractionDigits:6});
 const taxonomy=window.SmartNFFoodTaxonomy;
 function group(rows){
  const groups=new Map();
  for(const row of rows){
   const item=taxonomy.classify(row);
   if(!groups.has(item.key))groups.set(item.key,{...item,rows:[]});
   groups.get(item.key).rows.push(row);
  }
  return [...groups.values()];
 }
 const otherLabels={phosphorus:'인',cholesterol:'콜레스테롤',vitamin_d:'비타민 D',vitamin_b12:'비타민 B12'};
 function allNutrients(record){
  const details=element('details'),grid=element('dl',undefined,'fn-nutrients');
  const statuses={blank:'자료 없음',unmeasured:'미측정',trace:'미량 (Tr)',invalid:'원문 확인 필요'};
  for(const [key,item] of Object.entries(record.nutrients||{})){
   const row=element('div'),status=item?.status||'blank';
   const value=['numeric','quoted_or_calculated'].includes(status)?(item.raw??item.value)+' '+(item.unit||''):statuses[status]||'원문 확인 필요';
   row.append(element('dt',nutrients[key]?.[0]||otherLabels[key]||key),element('dd',value));
   if(status==='quoted_or_calculated')row.append(element('small','인용·산출값'));grid.append(row);
  }
  details.append(element('summary','전체 영양성분 보기'),grid);return details;
 }
 function amount(record,key){
  const item=record.nutrients?.[key];
  const value=item?.value??(/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(item?.raw??'').trim())?Number(item.raw):null);
  return ['numeric','quoted_or_calculated'].includes(item?.status)&&item.unit===nutrients[key]?.[1]&&typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
 }
 const basisKey=r=>String(r.basis_raw||r.basis||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,'');
 function gauge(key,value,unit,description,points=[]){
  const node=element('div',undefined,'food-gauge');
  node.style.setProperty('--food-color',nutrients[key]?.[2]||'#286348');
  node.setAttribute('role','img');node.setAttribute('aria-label',description);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 160 100');svg.setAttribute('aria-hidden','true');
  if(value!==null){
   const arc=document.createElementNS(svg.namespaceURI,'path');
   arc.setAttribute('d','M 14 78 A 66 66 0 0 1 146 78');arc.setAttribute('class','food-gauge-arc');svg.append(arc);
   for(const point of points){
    const a=Math.PI*point.percent/100,marker=document.createElementNS(svg.namespaceURI,'circle');
    marker.setAttribute('cx',String(80-66*Math.cos(a)));marker.setAttribute('cy',String(78-66*Math.sin(a)));
    marker.setAttribute('r','4.5');marker.setAttribute('class','food-gauge-point '+point.kind);svg.append(marker);
   }
  }
  const label=element('span',undefined,'food-gauge-label');
  label.append(element('strong',value===null?'—':format(value)),element('small',value===null?'':unit));node.append(svg,label);return node;
 }
 const photos=new Map();
 const photoHostAllowed=['upload.wikimedia.org','thumb.wikimedia.org','api.openverse.org','www.foodsafetykorea.go.kr','tong.visitkorea.or.kr'];
 const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);entry.target.loadApprovedPhoto();}
 }):null;
 function illustration(category,record,links=true){
  const view=element('span',undefined,'food-illustration');
  const icon=window.SmartNFFoodCategories?.icon(category);
  if(icon)view.append(icon);
  const library=window.SmartNFFoodPhotoLibrary?.photo(category,record);
  if(!library&&(!record||!document.querySelector('header[data-account-key^="member:"]')))return view;
  view.loadApprovedPhoto=async()=>{
   if(!view.isConnected)return;
   let photo=library;
   if(!photo){
    if(photos.size>=160&&!photos.has(record.id))photos.delete(photos.keys().next().value);
    if(!photos.has(record.id))photos.set(record.id,import('/js/food-studio-core.js').then(m=>m.api('/api/foods/photo',{foodId:record.id,discover:false})).catch(()=>null));
    photo=await photos.get(record.id);
   }
   if(!photo||!view.isConnected)return;
   try{
    const url=new URL(photo.image,location.origin),source=new URL(photo.source),license=new URL(photo.licenseUrl);
    if(!library&&!(url.origin===location.origin&&url.pathname.startsWith('/photos/catalog/'))&&!(url.protocol==='https:'&&photoHostAllowed.includes(url.hostname)))return;
    if(source.protocol!=='https:'||license.protocol!=='https:'||!photo.license||!photo.author)return;
    const image=element('img');image.alt=(photo.title||'식품')+' 대표 참고 사진';image.referrerPolicy='no-referrer';
    image.addEventListener('load',()=>{
     const credit=element('span',undefined,'food-photo-credit'),link=element('a','사진 출처');
     link.href=source.href;link.rel='noreferrer';link.target='_blank';credit.append(link,' · '+photo.author+' · ');
     const terms=element('a',photo.license);terms.href=license.href;terms.rel='noreferrer';terms.target='_blank';credit.append(terms);
     if(photo.resized)credit.append(' · 크기 조정');
     if(!links)credit.replaceChildren(photo.author+' · '+photo.license+(photo.resized?' · 크기 조정':''));
     view.replaceChildren(image,credit);
    },{once:true});
    image.src=url.href;
   }catch{/* Keep category icon when an approved image cannot be shown. */}
  };
  if(observer)observer.observe(view);
  else queueMicrotask(view.loadApprovedPhoto);
  return view;
 }
 function variantGroups(rows){
  const result=new Map();
  const identity=window.SmartNFFoodIdentity;
  for(const row of rows){
   const parts=String(row.name).split(/[, _]+/).map(value=>value.split('(')[0]);
   const state=identity?.foodState(row);
   const form=parts.find(value=>/^(생것|삶은것|데친것|구운것|찐것|말린것|볶은것|튀긴것|끓인것|냉동|훈제|통조림|염장|절임)$/.test(value));
   const type=taxonomy.type(row).label;
   const label=state==='raw'?'생것':form||type||(state==='review'?'분류 확인 필요':state==='processed_ingredient'?'가공':'일반');
   if(!result.has(label))result.set(label,[]);
   result.get(label).push(row);
  }
  return result;
 }
 function displayVariants(rows){
  const choices=new Map();
  for(const row of rows){
   const item=taxonomy.classify(row);
   const form=taxonomy.type(row).label.split(' · ').filter(part=>! /^(생것|삶은것|데친것|구운것.*|찐것|말린것|볶은것|튀긴것.*|끓인것|냉동|훈제|통조림|염장|절임)$/.test(part));
   const dish=row.id.startsWith('mfds_dishes:');
   const product=dish&&row.name.split('_').find(value=>/^(간편조리세트|즉석조리식품|냉동|저지방|무지방|무가당)$/.test(value));
   const label=dish?[form.join(' · ')||item.name,product].filter(Boolean).filter((value,index,parts)=>parts.indexOf(value)===index).join(' · ')
     :form.join(' · ')||(item.review?'분류 확인 필요':'일반');
   if(!choices.has(label))choices.set(label,[]);
   choices.get(label).push(row);
  }
  return choices;
 }
 function appendOriginals(materials,panel){
  const original=panel._originalVariantList;
  if(original?.children.length>1){
   materials.append(original);
   if(panel._keepOriginalsOpen){materials.open=true;original.open=true;}
  }
  panel._keepOriginalsOpen=false;
 }
 function accordion(panel,onChoose,onClose){
  let current,cardNumber=0;
  function close(){
   if(!current)return;
   current.toggle.setAttribute('aria-expanded','false');
   for(const b of current.buttons)b.setAttribute('aria-expanded','false');
   current.body.hidden=true;
   panel.remove();current=null;onClose();
  }
  function card(entry,choose=onChoose){
   const node=element('div',undefined,'food-representative');
   const toggle=element('button',undefined,'food-representative-toggle');
   const body=element('div',undefined,'food-representative-body');
   const groupList=element('div',undefined,'food-group-buttons');
   const choices=element('div',undefined,'food-major-types');
   const groups=variantGroups(entry.rows),buttons=[];
   toggle.type='button';body.id=panel.id+'-variants-'+(++cardNumber);
   toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',body.id);
   toggle.append(element('strong',entry.name),element('span',entry.rows[0].group||entry.rows[0].category));
   body.hidden=true;body.append(choices);
   for(const [label,rows] of groups){
    if(entry.rows.length===1)break;
    const button=element('button',label+' ('+displayVariants(rows).size+')','food-group-toggle');button.type='button';
    button.setAttribute('aria-controls',body.id);button.setAttribute('aria-expanded','false');
    button.addEventListener('click',()=>{if(current?.toggle===toggle&&current.label===label)close();else open(label);});
    buttons.push(button);groupList.append(button);
   }
   function open(label,explicit){
    if(current?.toggle!==toggle)close();
    current={toggle,body,buttons,label};toggle.setAttribute('aria-expanded','true');body.hidden=false;
    for(const [i,key] of [...groups.keys()].entries())buttons[i]?.setAttribute('aria-expanded',String(label===key));
    const rows=groups.get(label)||[],variants=displayVariants(rows);
    choices.replaceChildren();choices.hidden=variants.size<2;
    body.append(panel);panel.hidden=true;
    const show=(row,related,reason)=>{
     for(const view of choices.querySelectorAll('button'))view.setAttribute('aria-pressed',String(related.some(item=>item.id===row.id)&&view.dataset.variantId===related[0].id));
     const alternatives=element('details',undefined,'food-variant-source');
     alternatives.append(element('summary','같은 유형의 원본 자료 ('+related.length+')'));
     for(const candidate of related){
      if(candidate.id===row.id)continue;
      const source=element('button',candidate.name+' · '+taxonomy.basis(candidate.basis_raw||candidate.basis));
      source.type='button';source.dataset.variantId=candidate.id;
      source.addEventListener('click',()=>{panel._keepOriginalsOpen=true;show(candidate,related,'직접 선택한 원본');});
      alternatives.append(source);
     }
     panel._originalVariantList=alternatives;
     panel.hidden=false;choose(row,reason);
    };
    const activate=related=>{
     const compatible=new Map();
     for(const row of related){const key=taxonomy.choiceKey(row);if(!compatible.has(key))compatible.set(key,[]);compatible.get(key).push(row);}
     const selected=[...compatible.values()].map(items=>taxonomy.representative(items)).filter(Boolean);
     const choice=selected.find(item=>item.reason.startsWith('추가 수식이 없는 일반 원본'))||selected[0];
     if(choice)show(choice.row,related,choice.reason);
     else show(related[0],related,'일반 대표 기준 확인이 필요한 실제 원본');
    };
    for(const [name,related] of variants){
     const button=element('button',name);button.type='button';
     button.dataset.variantId=related[0].id;button.setAttribute('aria-pressed','false');
     button.addEventListener('click',()=>activate(related));choices.append(button);
    }
    if(explicit)show(explicit,[...variants.values()].find(list=>list.some(row=>row.id===explicit.id))||[explicit],'직접 선택한 원본');
    else if(variants.size===1)activate(variants.values().next().value);
    else onClose();
   }
   toggle.addEventListener('click',()=>{if(current?.toggle===toggle)close();else open(groups.keys().next().value);});
   node.openFood=row=>open([...groups].find(([,rows])=>rows.some(item=>item.id===row.id))?.[0],row);
   node.append(toggle,groupList,body);
   return node;
  }
  return {card,close};
 }
 function photoCategories(grid,creditBox,source,active,countFor,onChoose,disableEmpty=false){
  const C=window.SmartNFFoodCategories,credits=creditBox.querySelector('ul');
  grid.replaceChildren();credits.replaceChildren();
  for(const [id,,title] of [['','🔎','전체',[]],...C.groups(source)]){
   const count=countFor(id);
      const button=element('button',undefined,'fn-category-card');button.type='button';
      button.dataset.category=id;button.setAttribute('aria-pressed',String(id===active));
      const visual=element('span',undefined,'food-category-image'),fallback=C.icon(id);
      visual.append(fallback);
      const photos=id?[window.SmartNFFoodPhotoLibrary.photo(id,null,source)].filter(Boolean)
        :window.SmartNFFoodPhotoLibrary.overview(source);
      if(photos.length>1)visual.classList.add('food-overview-photo');
      for(const photo of photos){
        const image=element('img');
        image.alt='';
        image.addEventListener('load',()=>fallback.remove(),{once:true});
        image.addEventListener('error',()=>image.remove(),{once:true});
        image.src=photo.image;
        visual.append(image);
        const credit=element('li',title+' ('+photo.title+') · '+photo.author);
        if(photo.source&&photo.licenseUrl){
          const source=element('a','원본'),license=element('a',photo.license);
          source.href=photo.source;license.href=photo.licenseUrl;
          credit.append(' · ',source,' · ',license,photo.resized?' · 크기 조정 및 화면 크롭':' · 화면 크롭');
        }
        credits.append(credit);
      }
      button.append(visual,element('strong',title),element('small',count.toLocaleString('ko-KR')+'건'));
   if(disableEmpty&&id&&!count)button.disabled=true;
   button.addEventListener('click',()=>{onChoose(id);grid.querySelector('[data-category="'+id+'"]')?.focus({preventScroll:true});});
   grid.append(button);
  }
  creditBox.hidden=!credits.children.length;
 }
 function pageSlice(rows,index,size){
  const total=Math.max(1,Math.ceil(rows.length/size));
  const current=Math.min(total-1,Math.max(0,index));
  return {items:rows.slice(current*size,(current+1)*size),current,total};
 }
 function comparison(host,records){
  const first=records[0];
  if(!first||!basisKey(first)||records.some(r=>basisKey(r)!==basisKey(first))){
   host.append(element('p','같은 기준량의 자료만 비교할 수 있습니다.'));return;
  }
  host.append(element('p','비교 기준량 · '+taxonomy.basis(first.basis_raw||first.basis)));
  for(const [key,[label,unit,color]] of Object.entries(nutrients).slice(0,8)){
   const reference=window.SmartNFNutrientGuide?.generalReference(key);
   const maxReference=reference?.value??0;
   const values=records.map(row=>amount(row,key)),max=Math.max(maxReference,0,...values.filter(v=>v!==null));
   const set=element('div',undefined,'food-compare-set');set.append(element('strong',label));
   set.append(element('p',baseline(reference,unit)));
   records.forEach((record,i)=>{
    const item=element('div',record.name+' · '+(values[i]===null?'자료 없음':format(values[i])+' '+unit));
    if(values[i]!==null&&max>0){
     const track=element('span',undefined,'food-compare-track'),bar=element('span',undefined,'food-compare-bar');
     bar.style.width=values[i]/max*100+'%';bar.style.background=color;track.setAttribute('aria-hidden','true');track.append(bar);
     if(reference?.value>0){
      const mark=element('span',undefined,'food-compare-reference');
      mark.style.left=reference.value/max*100+'%';track.append(mark);
     }
     item.append(track);
    }
    set.append(item);
   });
   host.append(set);
  }
 }
 function baseline(reference,unit){
  return reference?reference.label+' '+format(reference.value)+' '+unit:'검증된 정량 기준 없음';
 }
 function materials(host){
  const area=element('details',undefined,'food-detail-materials');
  area.append(element('summary','자료 보기'));host.append(area);return area;
 }
 function detailHeading(heading){
  if(heading.parentElement.classList.contains('food-detail-heading'))return heading.parentElement;
  const row=element('div',undefined,'food-detail-heading');
  heading.before(row);row.append(heading);return row;
 }
 function visualizer(){
  const picked=new Map();
  const panels=new Set();
  function refresh(){
   for(const panel of panels){
    if(!panel.host.isConnected){panels.delete(panel);continue;}
    panel.toggle.textContent=picked.has(panel.id)?'비교에서 제외':'비교에 담기';
    panel.list.replaceChildren();
    panel.list.hidden=!picked.size;
    if(picked.size===1)panel.list.append(element('p','다른 식품을 하나 더 담으면 비교할 수 있습니다.'));
    if(picked.size>1)comparison(panel.list,[...picked.values()]);
    if(picked.size){
     const clear=element('button','비교 목록 비우기');clear.type='button';clear.addEventListener('click',()=>{picked.clear();refresh();});panel.list.append(clear);
    }
   }
  }
  const render=(host,record,inspection,conditions=[],extra=host)=>{
   if(record.id.startsWith('mfds_recipes:'))return;
   const view=element('section',undefined,'food-detail-visuals');
   view.append(element('h4','주요 영양성분'));
   const grid=element('div',undefined,'ng-topic-grid');
   const priorities={grain:['carbohydrate','protein','fiber'],meat:['protein','fat','iron'],seafood:['protein','fat','sodium'],
    vegetable:['fiber','potassium','vitamin_c'],fruit:['sugars','fiber','vitamin_c'],dairy:['protein','fat','calcium'],'egg-dairy':['protein','fat','calcium'],cooked:['fat','energy','sodium'],
    'beans-nuts':['protein','fat','fiber'],seasoning:['sodium','sugars','energy'],noodle:['carbohydrate','energy','sodium'],
    soup:['sodium','protein','energy']};
   const category=taxonomy.classify(record).category;
   const preferred=[...new Set([...(window.SmartNFNutrientGuide?.relevant(conditions)||[]),...(priorities[category]||['protein','fat','sodium']),'energy','carbohydrate','fiber'])].filter(key=>nutrients[key]);
   const relevant=window.SmartNFNutrientGuide?.relevant(conditions)||[];
   const ordered=[...preferred.filter(key=>relevant.includes(key)),...preferred.filter(key=>!relevant.includes(key)&&amount(record,key)!==null),...preferred.filter(key=>!relevant.includes(key)&&amount(record,key)===null)];
   for(const key of ordered.slice(0,3)){
    const [title,unit]=nutrients[key],value=amount(record,key),item=element('div',undefined,'ng-topic-nutrient');
    const state=record.nutrients?.[key]?.status;
    const ref=window.SmartNFNutrientGuide?.generalReference(key);
    item.append(element('strong',title),gauge(key,value,unit,title+' '+(value===null?'수치 자료 없음':format(value)+' '+unit)),
      element('p',baseline(ref,unit),'ng-topic-reference'));
    if(value===null)item.append(element('small',{trace:'미량',unmeasured:'미측정'}[state]||'수치 자료 없음'));
    if(state==='quoted_or_calculated')item.append(element('small','인용·산출값'));
    grid.append(item);
   }
   view.append(grid);
   const energy=element('details');energy.append(element('summary','에너지 구성 보기'));extra.append(energy);
   const macroKeys=['carbohydrate','protein','fat'],macros=macroKeys.map(key=>amount(record,key));
   if(macros.every(value=>value!==null)&&macros.some(value=>value>0)&&basisKey(record)){
    const calories=macros.map((value,i)=>value*(i===2?9:4)),total=calories.reduce((a,b)=>a+b,0);
    const split=calories.map(value=>value/total*100);
    const donut=element('span',undefined,'food-energy-donut'),color=macroKeys.map(key=>nutrients[key][2]);
    donut.style.background='conic-gradient('+color[0]+' 0 '+split[0]+'%, '+color[1]+' '+split[0]+'% '+(split[0]+split[1])+'%, '+color[2]+' 0)';
    donut.setAttribute('aria-hidden','true');
    energy.append(element('strong','탄수화물·단백질·지방 에너지 구성'),donut,
     element('p','총 계산 에너지 '+format(total)+' kcal = 100%'),
     element('p',macroKeys.map((key,i)=>nutrients[key][0]+' '+format(macros[i])+' g ('+split[i].toFixed(1)+'%)').join(' · ')),
     element('small','위 식품 기준량에서 탄수화물·단백질 4 kcal/g, 지방 9 kcal/g로 계산한 구성입니다.'));
   }else energy.append(element('p','에너지 구성 · 수치 확인 필요'));
   view.append(element('p','⚠ '+(inspection?.status==='match'?inspection.reason:inspection?.status==='no_listed_match'?inspection.reason:'알레르기 정보 또는 교차 접촉 확인 필요'),'food-allergy-note'));
   const toggle=element('button');toggle.type='button';
   const list=element('div',undefined,'food-compare-list');
   toggle.addEventListener('click',()=>{
    if(picked.has(record.id))picked.delete(record.id);
    else if(picked.size<4)picked.set(record.id,record);
    else{toggle.textContent='비교는 최대 4개입니다';return;}
    refresh();
   });
   const compare=element('details');compare.append(element('summary','영양성분 비교'),toggle,list);extra.append(compare);panels.add({host:view,toggle,list,id:record.id});host.append(view);refresh();
  };
  render.clear=()=>{picked.clear();refresh();};
  return render;
 }
 window.SmartNFFoodCatalogUI={group,accordion,illustration,visualizer,comparison,gauge,amount,allNutrients,variantGroups,materials,detailHeading,photoCategories,pageSlice,displayVariants,appendOriginals};
})();
