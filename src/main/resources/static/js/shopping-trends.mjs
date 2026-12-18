import {element,button,loadCatalog,normalizeName} from './food-studio-core.js';

const categories=[
 ['produce','채소·과일','#37795d'],
 ['meat','육류·달걀','#a94b43'],
 ['seafood','생선·해산물','#356c96'],
 ['grain','곡류·감자','#9b641b'],
 ['other','기타','#6e657c']
];
const officialGroups=new Map([
 ['채소류','produce'],['버섯류','produce'],['과일류','produce'],
 ['육류 및 그 제품','meat'],['난류','meat'],
 ['어패류 및 그 제품','seafood'],['해조류','seafood'],
 ['곡류 및 그 제품','grain'],['감자류 및 전분류','grain']
]);
const manualGroups=[
 ['produce',/^(?:무|대파|양파|마늘|배추|양배추|양상추|상추|양송이|버섯|당근|고추|오이|호박|감귤|사과|배|바나나|딸기|토마토|깻잎|브로콜리|콩나물|시금치)$/],
 ['meat',/^(?:돼지고기|소고기|쇠고기|닭고기|오리고기|삼겹살|계란|달걀)$/],
 ['seafood',/^(?:고등어|연어|새우|오징어|조개|바지락|굴|미역|다시마|멸치|명태|갈치)$/],
 ['grain',/^(?:쌀|현미|백미|찹쌀|보리|귀리|밀가루|감자|고구마|옥수수)$/]
];
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const dayMs=86400000;
const money=value=>Number(value).toLocaleString('ko-KR')+'원';

function groupFor(item,catalog,byName){
 const name=normalizeName(item.name);
 let food=catalog.get(item.foodId)||byName.get(name);
 if(food?.referenceFoodId)food=catalog.get(food.referenceFoodId)||food;
 if(food?.group&&food.group!=='AI_ESTIMATE')return officialGroups.get(food.group)||'other';
 const base=name.split(/[,，]/)[0];
 return manualGroups.find(([,pattern])=>pattern.test(base))?.[0]||'other';
}
function addIngredient(groups,key,name,category){
 if(!groups.has(key))groups.set(key,new Map());
 const names=groups.get(key);
 const known=names.get(name.key);
 if(!known||known.category==='other'&&category!=='other')names.set(name.key,{name:name.label,category});
}
function cartTotals(lists,catalog){
 const daily=new Map(),monthly=new Map();
 const byName=new Map([...catalog.values()].filter(food=>food.name&&!food.ai).map(food=>[normalizeName(food.name),food]));
 for(const list of lists){
  if(!datePattern.test(list.shoppingDate))continue;
  for(const item of list.items){
   const key=normalizeName(item.name);
   if(!key||/^(물|조리용물|수돗물|정수된물|정수물|물\(조리용\))$/.test(key))continue;
   const category=groupFor(item,catalog,byName),name={key,label:item.name};
   addIngredient(daily,list.shoppingDate,name,category);
   addIngredient(monthly,list.shoppingDate.slice(0,7),name,category);
  }
 }
 return {daily,monthly};
}
function addPurchase(groups,key,record){
 if(!groups.has(key))groups.set(key,[]);
 groups.get(key).push(record);
}
function purchaseTotals(records){
 const daily=new Map(),monthly=new Map();
 for(const record of records){
  if(!datePattern.test(record.purchaseDate||'')||record.totalWon==null||!Number.isFinite(Number(record.totalWon)))continue;
  addPurchase(daily,record.purchaseDate,record);
  addPurchase(monthly,record.purchaseDate.slice(0,7),record);
 }
 return {daily,monthly};
}
const sum=records=>(records||[]).reduce((total,row)=>total+Number(row.totalWon),0);
const sorted=groups=>[...groups.entries()].sort(([a],[b])=>a.localeCompare(b));
const matching=(values,category)=>[...values.values()].filter(item=>item.category===category);

function datedRows(from,to){
 const start=Date.parse(from+'T00:00:00Z'),end=Date.parse(to+'T00:00:00Z');
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>62*dayMs)return [];
 return Array.from({length:1+(end-start)/dayMs},(_,i)=>new Date(start+i*dayMs).toISOString().slice(0,10));
}

function purchaseChart(daily,range,onDate){
 const days=datedRows(range.from,range.to);
 const values=days.map(date=>sum(daily.get(date)));
 const maximum=Math.max(...values,1);
 const chart=element('div',undefined,'shopping-spending-chart');
 chart.style.setProperty('--bar-count',String(days.length));
 const grid=element('div',undefined,'shopping-spending-bars');
 days.forEach((date,index)=>{
  const value=values[index];
  const bar=button('',()=>onDate(date,daily.get(date)||[]),'shopping-spending-bar');
  bar.setAttribute('aria-label',date+' · '+money(value));
  bar.title=date+' · '+money(value);
  const fill=element('span');
  fill.style.height=(value/maximum*100)+'%';
  bar.append(fill);grid.append(bar);
 });
 const canvas=element('canvas');
 canvas.setAttribute('aria-hidden','true');
 const average=values.map((_,i)=>i<6?null:values.slice(i-6,i+1).reduce((a,b)=>a+b,0)/7);
 chart.append(grid);
 if(values.length>=8&&values.filter(value=>value>0).length>=2&&average.some(value=>value>0)){
  canvas.width=800;canvas.height=140;
  const ctx=canvas.getContext('2d');
  if(ctx){
   ctx.beginPath();ctx.strokeStyle='#884e13';ctx.lineWidth=2.5;
   average.forEach((value,index)=>{
    if(value==null)return;
    const x=(index+.5)/days.length*canvas.width,y=canvas.height-2-(value/maximum*(canvas.height-4));
    if(index===6)ctx.moveTo(x,y);else ctx.lineTo(x,y);
   });
   ctx.stroke();chart.append(canvas);
  }
 }
 const ticks=element('div',undefined,'shopping-spending-ticks');
 ticks.append(element('span',days[0]||''),element('span',days.at(-1)||''));
 return [element('p',chart.contains(canvas)?'일별 구매금액 · 최근 7일 평균선':'일별 구매금액'),chart,ticks];
}

function trendExamples(kind, today) {
 const end=Date.parse(today+'T00:00:00Z');
 const range={from:new Date(end-40*dayMs).toISOString().slice(0,10),to:today};
 const days=datedRows(range.from,range.to);
 const examples=[
  ['무','대파','돼지고기'],['감자','달걀','당근','쌀'],
  ['양파','고등어','오이'],['마늘','돼지고기','버섯','감자'],
  ['사과','달걀','토마토'],['무','참기름','새우','쌀']
 ];
 const amounts=[3200,7800,4900,11200,5600,9200];
 const rows=days.flatMap((date,index)=>{
  if(index%3===1)return [];
  const names=examples[index%examples.length];
  if(kind==='cart')return [{shoppingDate:date,items:names.map(name=>({name}))}];
  return names.slice(0,index%4===0?2:1).map((name,i)=>({
   purchaseDate:date,ingredientName:name,productName:name,totalWon:amounts[(index+i)%amounts.length],
   purchaseChannel:index%2?'ONLINE':'STORE'
  }));
 });
 return {rows,range};
}

export function createShoppingTrends(anchor,kind,initiallyOpen=false){
 const details=element('details',undefined,'shopping-trends');
 const title=kind==='cart'?'식재료 구성 추이':'지출 추이';
 const output=element('div'),report=element('div',undefined,'shopping-trends-report');
 const demoNote=element('p','예시 데이터는 계정에 저장되지 않습니다.');
 demoNote.hidden=true;
 let preview=false;
 const toggle=button('예시 데이터 보기',()=>{
  preview=!preview;
  toggle.textContent=preview?'실제 데이터로 돌아가기':'예시 데이터 보기';
  toggle.setAttribute('aria-pressed',String(preview));
  demoNote.hidden=!preview;
  void render();
 },'ui-button');
 toggle.setAttribute('aria-pressed','false');
 report.setAttribute('aria-live','polite');
 details.open=initiallyOpen;
 details.append(element('summary',title),toggle,demoNote,output);anchor.after(details);
 let snapshot,range,serial=0,catalogPromise;
 const orders=new Intl.Collator('ko');
 function detail(title,items){
  report.replaceChildren(element('h4',title));
  if(!items.length){report.append(element('p','이 날짜에 저장한 구매가 없습니다.'));return;}
  const list=element('ul');
  for(const item of items)list.append(element('li',item));
  report.append(list);
 }
 async function render(){
  if(!details.open)return;
  const ticket=++serial;
  const actual=snapshot?{rows:snapshot,range}:null;
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const current=preview?trendExamples(kind,today):actual;
  if(!current){output.textContent='목록을 조회하면 추이를 확인할 수 있습니다.';return;}
  const {rows,range:displayRange}=current;
  output.textContent='추이를 확인하고 있습니다.';
  report.replaceChildren();
  if(kind==='cart'){
   if(!preview)catalogPromise??=loadCatalog().catch(()=>{catalogPromise=null;return new Map();});
   const catalog=preview?new Map():await catalogPromise;
   if(ticket!==serial)return;
   const {daily,monthly}=cartTotals(rows,catalog);
   if(!daily.size){output.textContent='이 기간에 담은 식재료가 없습니다.';return;}
   const summary=element('div',undefined,'shopping-trends-months');
   for(const [month,names] of sorted(monthly)){
    const counts=categories.map(([id,label])=>[label,matching(names,id).length])
      .filter(([,count])=>count>0).map(([label,count])=>label+' '+count+'종');
    summary.append(element('p',month+' · '+names.size+'종 · '+counts.join(' / ')));
   }
   const chart=element('div',undefined,'shopping-ingredient-chart');
   const max=Math.max(...[...daily.values()].map(names=>names.size));
   for(const [date,names] of sorted(daily)){
    const row=element('div',undefined,'shopping-ingredient-day');
    const bar=element('div',undefined,'shopping-ingredient-bar');
    for(const [id,label,color] of categories){
     const group=matching(names,id);
     if(!group.length)continue;
     const segment=button(label+' '+group.length,()=>detail(date+' · '+label,
       group.map(item=>item.name).sort(orders.compare)),'shopping-ingredient-segment');
     segment.style.setProperty('--segment-color',color);
     segment.style.flexBasis=group.length/max*100+'%';
     segment.setAttribute('aria-label',date+' '+label+' '+group.length+'종');
     bar.append(segment);
    }
    row.append(element('span',date),bar,element('span',names.size+'종'));chart.append(row);
   }
   output.replaceChildren(element('h3','월별 종합'),element('p',displayRange.from+' ~ '+displayRange.to+' 조회 기준'),summary,element('h3','장보기 예정일별 구성'),chart,report);
  }else{
   const {daily,monthly}=purchaseTotals(rows);
   if(!daily.size){output.textContent='조회 기간에 구매일이 기록된 내역이 없습니다.';return;}
   const summary=element('div',undefined,'shopping-trends-months');
   for(const [month,records] of sorted(monthly)){
    const channels=[['ONLINE','온라인'],['STORE','매장'],[null,'방식 미기록']];
    const totals=channels.map(([key,name])=>[name,records.filter(row=>key===null?!row.purchaseChannel:row.purchaseChannel===key)])
     .filter(([,rows])=>rows.length).map(([name,rows])=>name+' '+money(sum(rows)));
    summary.append(element('p',month+' · '+money(sum(records))+' · '+totals.join(' / ')));
   }
   const chart=purchaseChart(daily,displayRange,(date,records)=>detail(date+' · '+money(sum(records)),
    records.map(row=>(row.productName||row.ingredientName)+' · '+money(row.totalWon))));
   output.replaceChildren(element('h3','월별 종합'),element('p',displayRange.from+' ~ '+displayRange.to+' 조회 기준'),summary,...chart,report);
  }
 }
 details.addEventListener('toggle',()=>{if(details.open)void render();else serial++;});
 return {
  update(rows,period){
   if(snapshot===rows&&range?.from===period.from&&range?.to===period.to)return;
   snapshot=rows;range=period;
   if(details.open&&!preview)void render();
  },
  clear(){
   snapshot=null;
   if(!preview){serial++;output.replaceChildren();if(details.open)void render();}
  }
 };
}
