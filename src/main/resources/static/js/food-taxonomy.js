'use strict';
(function(scope){
 const normalize=value=>String(value??'').normalize('NFKC').toLowerCase().trim();
 const key=value=>normalize(value).replace(/\s+/g,'');
 const aliases=new Map(Object.entries({쇠고기:'소고기',우육:'소고기',한우:'소고기',돈육:'돼지고기',계란:'달걀',칼치:'갈치',쌀보리:'보리',쌀귀리:'귀리',짜장면:'자장면'}));
 const riceNames=new Set(['쌀','멥쌀','찹쌀','현미','백미','흑미']);
 const cuts=[
  ['채끝',/채끝/],['안심',/안심/],['등심',/등심/],['갈비',/갈비|늑간/],['목심',/목심|목살/],
  ['양지',/양지|차돌박이/],['사태',/사태/],['우둔',/우둔/],['설도',/설도/],
  ['삼겹살',/삼겹살/],['앞다리',/앞다리|전지/],['뒷다리',/뒷다리|후지/],['가슴살',/가슴살/],
  ['날개',/날개/],['다리',/다리|넓적다리|북채/]
 ];
 const fishParts=['관자','알','내장','껍질','살','머리','뼈'];
 const dishTypes=/^(?:차돌박이|삼선|굴|해물|해산물|돼지고기|소고기|닭고기|참치|김치|치즈)$/;
 const dishForms=/^(?:간편조리세트|즉석조리식품|냉동|저지방|무지방|무가당)$/;
 const state=/^(?:생것|삶은것|데친것|구운것|찐것|말린것|냉동|볶은것|튀긴것|조리한것)$/;
 const split=name=>String(name||'').split(/\s*,\s*/).filter(Boolean);
 const cache=new WeakMap();
 function classify(row){
  if(cache.has(row))return cache.get(row);
  const name=String(row.name||'').trim(),source=row.id.split(':')[0];
  const originalGroup=row.group||row.category||'';
  const ingredient=source==='rda_10_4';
  const parts=ingredient?split(name):name.split('_').map(x=>x.trim()).filter(Boolean);
  const [head=name,...tail]=parts;
  const categoryApi=scope.SmartNFFoodCategories;
  const service=scope.SmartNFFoodIdentity?.kind(row)||(ingredient?'ingredient':'dish');
  const category=categoryApi?.rowCategory(service==='ingredient'?'rda_10_4':'mfds_dishes',row)||'review';
  const [base,parenthetical]=head.match(/^(.+?)\(([^()]+)\)$/)?.slice(1)||[head,''];
  let representative=aliases.get(base)||base,main=tail.find(part=>!state.test(part))||tail[0]||'';
  let attributes=tail;
  if(ingredient&&riceNames.has(head)){
   representative='쌀';
   main=tail.find(x=>/^(?:백미|현미|흑미|칠분도미|오분도미|쌀눈)$/.test(x))||head;
   if(head==='찹쌀')main=main===head?head:head+' · '+main;
   attributes=[head,...tail];
  }else if(ingredient&&['보리','귀리'].includes(representative)){
   attributes=[head,...tail];
  }else if(ingredient&&category==='meat'){
   main=cuts.find(([,pattern])=>tail.some(part=>pattern.test(part)))?.[0]||'부위 확인';
  }else if(ingredient&&category==='seafood'){
   const suffix=fishParts.find(part=>head.endsWith(' '+part));
   if(suffix)representative=head.slice(0,-suffix.length-1);
   if(representative==='국자가리비')representative='가리비';
   main=suffix||tail.find(part=>fishParts.includes(part))||tail.find(part=>state.test(part))||'부위·상태 확인';
   attributes=[head===representative?'':head,...tail].filter(Boolean);
  }else if(!ingredient){
   // The MFDS first field is the complete dish name; later fields preserve provenance.
   const first=tail[0]||'';
   const suffix=dishTypes.test(first)?first:'';
   const namedForm=dishForms.test(first)&&tail[1]?.endsWith(head)&&tail[1]!==head?tail[1]:'';
   main=first.startsWith('백')&&first.slice(1)===head?first:
    suffix&&!head.startsWith(suffix)?suffix+representative:namedForm||representative;
   attributes=[...tail,row.dishDetail].filter(Boolean);
  }
  const distinct=[...new Set([...attributes,parenthetical].filter(part=>part&&part!==representative))];
  const result={key:JSON.stringify([service,category,key(representative),category==='review'?originalGroup:'']),name:representative,main,
   category,attributes:distinct,review:!representative||category==='review'||!originalGroup};
  cache.set(row,result);
  return result;
 }
 function scores(row,input){
  const classification=classify(row),query=key(input);
  if(!query)return 1;
  const terms=normalize(input).split(/\s+/).map(term=>term==='한우'?term:aliases.get(term)||term);
  if(key(classification.name)===query)return 4;
  if(aliases.has(normalize(input))&&classification.name===aliases.get(normalize(input)))return 3;
  if(classification.name==='쌀'&&riceNames.has(query)&&query!=='쌀'&&classification.attributes.includes(query))return 3;
  const fields=[classification.main,...classification.attributes].filter(Boolean).map(key);
  if(row.id.startsWith('mfds_dishes:')&&classification.main!==classification.name&&key(classification.main)===query)return 2;
  if(key(row.name)===query||fields.includes(query)&&!row.id.startsWith('mfds_dishes:'))return 2;
  const family=key(classification.name);
  const productFields=[family,...fields];
  if(terms.length>1&&terms.every(term=>productFields.some(field=>field===key(term)||
      (!row.id.startsWith('mfds_dishes:')&&field.includes(key(term))&&key(term).length>=2))))return 1;
  // Accept a concatenated representative and attribute only at the representative boundary.
  if(query.startsWith(family)&&family&&fields.includes(query.slice(family.length)))return 1;
  return 0;
 }
 function search(rows,input){
  if(!String(input).trim())return rows;
  let best=0,result=[];
  for(const row of rows){
   const score=scores(row,input);
   if(!score||score<best)continue;
   if(score>best){best=score;result=[];}
   result.push(row);
  }
  return result;
 }
 function display(row,withName=true){
  const item=classify(row);
  const parts=[withName?item.name:'',...item.attributes].filter(Boolean);
  return parts.join(' · ')||item.name;
 }
 function basis(value){
  return String(value||'기준량 미확인').replace(/(\d+(?:\.\d+)?)\s*g\s+edible portion/gi,'가식부 $1g')
   .replace(/\bper\s+serving\b/gi,'1회 제공량당').replace(/(\d)\s*ml\b/gi,'$1mL');
 }
 const preparation=/생것|삶은것|삶아서|데친것|구운것|찐것|말린것|냉동|볶은것|튀긴것|끓인것|조린것|조리한것|염장|통조림|훈제|도정|가루|건조|젓갈|절임|조미|캔/;
 // The index explicitly names these cuts without a grade. This is a Hanwoo
 // reference, not a claim about the composition of all beef.
 const beefReferenceCuts=new Set(['갈비','등심','양지','채끝']);
 const coreUnits={energy:'kcal',protein:'g',fat:'g',carbohydrate:'g',sugars:'g',fiber:'g',sodium:'mg'};
 let evidence,evidencePromise;
 function nutrientScore(record){
  let major=0,total=0;
  for(const [id,nutrient] of Object.entries(record.nutrients||{})){
   if(!['numeric','quoted_or_calculated'].includes(nutrient?.status)||!Number.isFinite(nutrient.value)||nutrient.value<0||!nutrient.unit)continue;
   if(coreUnits[id]&&coreUnits[id]!==nutrient.unit)continue;
   total++;
   if(coreUnits[id])major++;
  }
  return major*1000+total;
 }
 function useEvidence(data,version){
  if(data.version!==version||!data.scores||Array.isArray(data.scores))throw Error('REPRESENTATIVE_INDEX_VERSION');
  evidence=data.scores;
 }
 function ready(version){
  if(!evidencePromise)evidencePromise=fetch('/js/data/food-representative-evidence.json',{credentials:'same-origin'})
   .then(response=>{if(!response.ok)throw Error('REPRESENTATIVE_INDEX_UNAVAILABLE');return response.json();})
   .then(data=>useEvidence(data,version)).catch(error=>{evidencePromise=null;throw error;});
  return evidencePromise;
 }
 function type(row){
  const item=classify(row),rda=row.id.startsWith('rda_10_4:');
  const conditions=rda?item.attributes.filter(attribute=>preparation.test(attribute)):[];
  const basisLabel=basis(row.basis_raw||row.basis);
  const family=item.name;
  const explicitType=!rda||item.category==='meat'||item.category==='seafood'||family==='쌀'||
   /^(?:저지방|무지방|가공유|치즈|분유)$/.test(item.main);
  const main=explicitType?item.main:item.category==='grain'&&item.attributes.some(attribute=>preparation.test(attribute))?
   item.attributes.find(attribute=>/^(?:소면|중면|대면|세면)$/.test(attribute)):'';
  const label=[...new Set([main,...conditions].filter(Boolean))].join(' · ');
  return {label,basisLabel,key:JSON.stringify([label,basisLabel])};
 }
 function choiceKey(row){
  return row.id.startsWith('mfds_dishes:')?type(row).label:type(row).key;
 }
 function general(row){
   const item=classify(row);
   if(row.id.startsWith('mfds_dishes:')){
    return row.name===item.name||row.name===item.main||
      row.name.split('_').length===2&&(dishTypes.test(row.name.split('_')[1])||row.name.split('_')[1]==='일반');
   }
   return item.attributes.every(value=>value===item.name||
    value==='멥쌀'||value==='찹쌀'||type(row).label.split(' · ').includes(value));
 }
 function representativeResult(rows){
  if(!rows.length)return {unavailable:'empty'};
  const first=rows[0],family=classify(first);
  if(rows.some(row=>classify(row).key!==family.key||choiceKey(row)!==choiceKey(first)))return {unavailable:'different-type'};
  if(rows.length===1&&first.id.startsWith('mfds_recipes:'))return {row:first,reason:'연결된 참고 레시피 원문'};
  let eligible=rows;
  if(first.id.startsWith('mfds_dishes:')){
   const form=row=>row.name.split('_').find(part=>dishForms.test(part))||'';
   const ordinary=rows.filter(row=>!form(row));
   if(ordinary.length)eligible=ordinary;
   else if(new Set(rows.map(form)).size!==1)return {unavailable:'different-state'};
  }
  const candidates=[];
  let knownBasis=false;
  for(const row of eligible){
   const originalBasis=row.basis_raw||row.basis;
   if(!/\d+(?:\.\d+)?\s*(?:g|ml)\b/i.test(originalBasis||''))continue;
   knownBasis=true;
   const score=evidence?.[row.id]??nutrientScore(row);
   if(!score)continue;
   const ordinary=general(row);
   const reviewed=family.name==='소고기'&&beefReferenceCuts.has(family.main)&&row.name==='소고기, 한우, '+family.main+', 생것';
   const liquid=family.category==='drink'||/^(?:우유|유음료|두유)$/.test(family.name);
   const preferred=(liquid?/^100\s*ml\b/i:/^100\s*g\b/i).test(originalBasis.trim());
   candidates.push({row,priority:ordinary?2:reviewed?1:0,preferred,score});
  }
  candidates.sort((a,b)=>b.priority-a.priority||Number(b.preferred)-Number(a.preferred)||b.score-a.score||
   (a.row.id<b.row.id?-1:a.row.id>b.row.id?1:0));
  const selected=candidates[0];
  if(!selected)return {unavailable:knownBasis?'no-nutrients':'no-basis'};
  const description=['업체·품종 등 원본 속성을 포함한 실제 참고값','등급 미표기 한우 생것의 실제 참고값','추가 수식이 없는 일반 원본'][selected.priority];
  return {row:selected.row,reason:description+' · 일반성, 실제 기준량, 유효 영양성분 수, 원본 ID 순으로 선정했으며 전체 평균이 아닙니다.'};
 }
 function representative(rows){
  const result=representativeResult(rows);
  return result.row?result:null;
 }
 function concise(row){
  const name=classify(row).name,label=type(row).label;
  return row.id.startsWith('mfds_dishes:')?label||name:label&&label!==name?name+' · '+label:name;
 }
 scope.SmartNFFoodTaxonomy={version:5,classify,search,display,basis,type,choiceKey,representative,representativeResult,nutrientScore,ready,useEvidence,concise};
})(typeof window==='undefined'?globalThis:window);
