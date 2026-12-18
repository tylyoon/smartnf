'use strict';
(()=>{
 const definitions={sodium:['나트륨','mg',2000],carbohydrate:['탄수화물','g',324],sugars:['당류','g',100],fiber:['식이섬유','g',25],protein:['단백질','g',55],fat:['지방','g',54],saturated_fat:['포화지방','g',15],trans_fat:['트랜스지방','g',null],energy:['열량','kcal',2000]};
 const keys={bp:['sodium','potassium'],diabetes:['carbohydrate','sugars','fiber'],lipid:['saturated_fat','trans_fat','fiber'],weight:['energy','protein','fat','carbohydrate']};
 const titles={bp:'혈압 관리',diabetes:'혈당 관리',lipid:'혈중 지질 관리',weight:'체중 관리'};
 const sources={general:['식약처 · 1일 영양성분 기준치','https://www.law.go.kr/법령/식품등의표시ㆍ광고에관한법률시행규칙'],bp:['질병관리청 · 고혈압 환자의 식이요법','https://health.kdca.go.kr/healthinfo/biz/health/gnrlzHealthInfo/gnrlzHealthInfo/gnrlzHealthInfoView.do?cntnts_sn=6855'],lipid:['질병관리청 · 이상지질혈증 식사요법','https://health.kdca.go.kr/healthinfo/biz/health/gnrlzHealthInfo/gnrlzHealthInfo/gnrlzHealthInfoView.do?cntnts_sn=6714'],diabetes:['대한당뇨병학회 · 식사요법','https://www.diabetes.or.kr/general/dietary/dietary_06.php?con=5']};
 definitions.potassium=['칼륨','mg',3500];
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 function reference(key,conditions){
  const active=conditions.filter(c=>keys[c]?.includes(key));
  if(key==='sodium'&&active.includes('bp'))return {value:2000,text:'하루 제한 기준 2,000mg 이하',source:'bp',limit:true};
  if(key==='fiber'&&active.includes('lipid'))return {value:25,text:'하루 섭취 권고 25g 이상',source:'lipid'};
  if(key==='saturated_fat'&&active.includes('lipid'))return {energyPercent:7,text:'하루 총열량의 7% 미만 · 고정 g 기준으로 환산하지 않음',source:'lipid'};
  if(key==='trans_fat')return {text:'가능한 한 섭취하지 않기 · 수치 비율 없음',source:'lipid'};
  if(key==='potassium')return {text:'식품 함량 확인 · 콩팥 기능·복약에 따라 제한이 달라질 수 있음',source:'bp'};
  if(active.includes('diabetes'))return {text:'탄수화물의 양·가당 여부·식이섬유를 함께 확인 · 일률적인 하루 g 기준 없음',source:'diabetes'};
  return {text:'체중 관리 시 실제 식사량·조리 방법과 함께 확인 · 일률적인 하루 기준 없음'};
 }
 const relevant=conditions=>[...new Set(conditions.flatMap(c=>keys[c]||[]))];
 function baseLabel(r){const b=String(r.basis||r.basis_raw||'');return /100\s*ml/i.test(b)?'100mL 기준':/100\s*g/i.test(b)?(r.kind==='ingredient'?'가식부 100g 기준':'100g 기준'):null;}
 function number(r,key){const n=r.nutrients?.[key];return n&&['numeric','quoted_or_calculated'].includes(n.status)&&Number.isFinite(n.value)&&n.value>=0&&n.unit===definitions[key]?.[1]?n.value:null;}
 function appendReferenceSources(host,conditions){
  host.append(el('p','일반 기준은 식품 표시용 공통 비교 기준이며, 연령·성별 권장섭취량이나 개인 치료 목표가 아닙니다. 열량 2,000kcal는 공통 비교용 참고값입니다. 당류 100g은 권장 목표·첨가당 허용량이 아닙니다. 기준 확인일: 2026-11-04.'));
  for(const key of ['general',...new Set(conditions)].filter(x=>sources[x])){const a=el('a',sources[key][0]+' ↗');a.href=sources[key][1];a.target='_blank';a.rel='noopener noreferrer';host.append(a);}
 }
 function sourceLinks(host,conditions){
  const details=el('details');details.append(el('summary','기준 출처·적용 범위'));
  appendReferenceSources(details,conditions);host.append(details);
 }
 const format=n=>n.toLocaleString('ko-KR',{maximumFractionDigits:4});
 function positions(general,managed,food=null){
  const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0,points=[];
  if(valid(general)&&valid(managed)&&general===managed)points.push({kind:'combined',label:'일반·질환별 관리 기준',value:general});
  else{if(valid(general))points.push({kind:'general',label:'일반 기준',value:general});if(valid(managed))points.push({kind:'managed',label:'질환별 관리 기준',value:managed});}
  if(valid(food))points.push({kind:'food',label:'이 식품',value:food});
  const largest=Math.max(0,...points.map(p=>p.value)),step=largest>0?Math.pow(10,Math.floor(Math.log10(largest)))/5:1,max=largest>0?Math.ceil(largest*1.12/step)*step:1;
  return {max,points:points.map(p=>({...p,percent:p.value/max*100}))};
 }
 function positionChart(host,general,managed,unit,food=null){
  const model=positions(general,managed,food);if(!model.points.some(p=>p.kind!=='food'))return;
  const chart=el('div',undefined,'ng-position-chart'),plot=el('div',undefined,'ng-position-plot'),rail=el('div',undefined,'ng-position-rail');chart.dataset.unit=unit;plot.append(rail);plot.setAttribute('role','img');plot.setAttribute('aria-label','눈금 0~'+format(model.max)+' '+unit+' · '+model.points.map(p=>p.label+' '+format(p.value)+' '+unit).join(' · '));
  const legend=el('div',undefined,'ng-position-legend');
  for(const point of model.points){const mark=el('span',undefined,'ng-position-mark ng-point-'+point.kind);mark.style.left=point.percent+'%';mark.dataset.kind=point.kind;mark.dataset.value=String(point.value);mark.setAttribute('aria-hidden','true');plot.append(mark);const line=el('div',undefined,'ng-position-key ng-key-'+point.kind);line.append(el('span',undefined,'ng-position-symbol'),el('span',point.label),el('strong',format(point.value)+' '+unit));legend.append(line);}
  const axis=el('div',undefined,'ng-position-axis');axis.append(el('span','0'),el('span',format(model.max)+' '+unit));chart.append(plot,axis,legend);host.append(chart);
 }
 function standardNotes(row,key,value,ref){
  row.append(el('p','일반 기준: '+(value===null?'수치 기준 없음':format(value)+' '+definitions[key][1]+(key==='energy'?' · 비교용 참고 열량':' · 영양표시 기준치')),'fn-muted'),el('p','질환별 관리 기준: '+ref.text,'fn-muted'));
  if(value!==null&&ref.value===value)row.append(el('p','일반 기준과 관리 기준은 수치가 같아 하나로 표시합니다. 기준의 의미는 서로 다를 수 있습니다.','ng-same'));
 }
 const directions={
  bp:{sodium:'양념·가공식품의 나트륨 확인',potassium:'콩팥 기능·복약 조건 확인'},
  diabetes:{carbohydrate:'한 끼의 탄수화물 양 확인',sugars:'가당 여부와 분량 확인',fiber:'식이섬유가 있는 식품 확인'},
  lipid:{saturated_fat:'포화지방 섭취 줄이기',trans_fat:'가능한 한 섭취 줄이기',fiber:'식이섬유가 있는 식품 확인'},
  weight:{energy:'실제 식사량과 조리법 확인',protein:'한 끼 구성과 분량 확인',fat:'조리유와 분량 확인',carbohydrate:'식품 종류와 분량 확인'}
 };
 const topicSources={
  diabetes:['대한당뇨병학회 2025 당뇨병 진료지침 제9판 · 의학영양요법','https://diabetes.or.kr/bbs/?code=guide&mode=view&number=2078'],
  weight:['대한비만학회 2022 비만 진료지침 제8판 · 식사치료','https://general.kosso.or.kr/html/user/core/view/reaction/main/kosso/inc/data/guideline2022_vol8.pdf#page=6'],
  bp:['질병관리청 · 대한고혈압학회 2026 식사요법 · 소금 적게 먹기',sources.bp[1]],
  lipid:['질병관리청 · 한국지질동맥경화학회 2022 지침 · 식이섬유',sources.lipid[1]],
  kidney:['KDIGO 2024 만성콩팥병 진료지침 · 3.11.5 칼륨 개별화','https://kdigo.org/guidelines/ckd-evaluation-and-management/']
 };
 function adultFiberReference(age,sex,context,medication,restriction){
  if(!/^\d{2,3}$/.test(String(age))||Number(age)<19||Number(age)>120||context!=='일반 성인 참고'||
    medication!=='해당 없음'||restriction)return null;
  if(sex==='남성')return 30;
  if(sex==='여성')return Number(age)<50?20:25;
  return null;
 }
 const adult='성인 일반 참고 · 1일';
 const ratio='성인 일반 참고 · 하루 총에너지 비율';
 const fiber=['fiber','식이섬유',[20,30],'g/일',adult,'연령·성별 충분섭취량 범위'];
 const carbs=['carbohydrate','탄수화물',[50,65],'% 에너지',ratio,'당뇨 식사 비율은 개별 조정'];
 const saturated=['saturated_fat','포화지방',7,'% 에너지',ratio,'7% 미만'];
 const topicCriteria={
  bp:[
   ['sodium','나트륨',2000,'mg/일','고혈압 식사요법 · 제한','2,000 mg/일 이하'],
   ['potassium','칼륨',3510,'mg/일','WHO 성인 조건부 권고','배설 저하나 관련 약물 복용 시 적용 제외'],
   ['calcium','칼슘',[650,800],'mg/일',adult,'연령·성별 권장섭취량 범위'],
   ['magnesium','마그네슘',[280,380],'mg/일',adult,'연령·성별 권장섭취량 범위'],fiber,saturated
  ],
  diabetes:[carbs,['sugars','유리당',10,'% 에너지','WHO 일반 권고 · 하루 총에너지','10% 미만 · 식품의 총당류와 구분'],fiber],
  lipid:[saturated,['trans_fat','트랜스지방',1,'% 에너지',ratio,'1% 미만'],
   ['unsaturated','불포화지방',null,'','선택 방향','포화지방 급원을 불포화지방 급원으로 대체'],
   ['fiber','식이섬유',25,'g/일','이상지질혈증 일반 권고','25 g/일 이상']],
  weight:[['energy','열량',[1500,2600],'kcal/일',adult,'연령·성별 필요추정량 표의 범위'],
   ['protein','단백질',[10,20],'% 에너지',ratio,'일반 성인 에너지적정비율'],
   ['fat','지방',[15,30],'% 에너지',ratio,'일반 성인 에너지적정비율'],carbs,fiber],
  kidney:[['protein','단백질',0.8,'g/kg/일','KDIGO 조건부 권고 · 성인 G3–G5','투석·영양 상태에 따라 개별 확인'],
   ['sodium','나트륨',2000,'mg/일','KDIGO 조건부 권고','2,000 mg/일 미만 · 나트륨 소실 신질환 제외'],
   ['potassium','칼륨',null,'','개별 확인','혈중 칼륨, 신기능과 약물 확인'],
   ['phosphorus','인',null,'','개별 확인','혈중 인과 식품 첨가물 확인']],
  other:[['individual','식사 제한',null,'','의료진 확인','질환명과 의료진의 식사 제한을 확인하세요.']]
 };
 function renderTopic(host,condition,options={}){
  const grid=el('div',undefined,'ng-topic-grid');
  for(const [key,label,amount,unit,type,direction] of topicCriteria[condition]||[]){
   const held=condition==='bp'&&key==='potassium'&&options.holdPotassium;
   if(held||amount===null)continue;
   const value=amount;
   const card=el('section',undefined,'ng-topic-nutrient');
   card.dataset.standardNutrient=key;
   card.append(el('h4',label));
   const range=Array.isArray(value),qualifier=direction.includes('미만')?'< ':direction.includes('이하')?'≤ ':
    direction.includes('이상')||key==='potassium'?'≥ ':'';
   const readout=range?value.map(format).join('–'):qualifier+format(value);
   const displayUnit=unit==='% 에너지'?'% · 하루 총열량':unit;
   const gauge=window.SmartNFFoodCatalogUI.gauge(key,range?value[1]:value,displayUnit,label+' '+readout+' '+displayUnit+' · '+type);
   gauge.querySelector('.food-gauge-label strong').textContent=readout;
   card.append(gauge,el('p',unit==='% 에너지'?'하루 참고 기준':type,'ng-topic-reference'));
   if(key==='fiber'&&Number.isFinite(options.fiber))
    card.append(el('p',options.fiber+' g/일 · 연령·성별 일반 참고','ng-topic-reference'));
   grid.append(card);
  }
  if(grid.children.length){grid.dataset.count=grid.children.length;host.append(grid);}
  if(condition==='bp'&&options.holdPotassium)host.append(el('p','칼륨 기준은 신장 기능·복약·개인 제한 확인이 필요해 적용하지 않습니다.','fc-warn'));
  if(condition==='kidney')host.append(el('p','단백질은 성인 G3–G5의 참고 기준입니다. 투석·영양 상태, 칼륨·인 검사와 복약을 확인하세요. 나트륨 소실 신질환은 표시된 나트륨 기준에서 제외합니다.','fc-warn'));
 }
 function appendTopicReferences(host,condition){
  const source=topicSources[condition];
  if(source){const link=el('a',source[0]);link.href=source[1];link.target='_blank';link.rel='noopener noreferrer';host.append(link);}
  for(const [,label,,,,direction] of topicCriteria[condition]||[])host.append(el('p',label+' · '+direction));
  for(const key of keys[condition]||[])host.append(el('p',definitions[key][0]+' · '+reference(key,[condition]).text));
  if(condition==='diabetes')host.append(el('p','총당류 수치만으로 첨가당·유리당을 확인할 수 없습니다. 탄수화물은 치료 목표와 식사 내용에 맞춰 개별화합니다.'));
  if(['bp','diabetes','lipid','weight'].includes(condition)){
   const link=el('a','보건복지부·한국영양학회 2025 한국인 영양소 섭취기준 · 요약표, 식이섬유');
   link.href='https://www.kns.or.kr/fileroom/FileRoom_view.asp?BoardID=Kdr&idx=167';link.target='_blank';link.rel='noopener noreferrer';host.append(link);
  }
  if(condition==='bp'||condition==='diabetes'){
   const link=el('a',condition==='bp'?'WHO 2012 칼륨 지침 · 권고와 적용 제외':'WHO 건강한 식사 · 유리당');
   link.href=condition==='bp'?'https://iris.who.int/bitstream/handle/10665/77986/9789241504829_eng.pdf#page=24':'https://www.who.int/news-room/fact-sheets/detail/healthy-diet';
   link.target='_blank';link.rel='noopener noreferrer';host.append(link);
  }
 }
 function renderStandards(host,conditions){host.replaceChildren(el('h3','일반 기준 · 질환별 관리 기준'),el('p',conditions.map(c=>titles[c]).join(' · '),'fn-muted'),el('p','하나의 눈금에 하루 기준 위치를 표시합니다. 식품 함량은 아래 식품 상세에서 확인하세요.','fn-muted'));
  for(const key of relevant(conditions)){const [label,unit,value]=definitions[key],ref=reference(key,conditions),row=el('section',undefined,'ng-standard');row.dataset.standardNutrient=key;row.append(el('strong',label));positionChart(row,value,ref.value,unit);standardNotes(row,key,value,ref);host.append(row);}
  sourceLinks(host,conditions);
 }
 function renderFood(host,r,conditions,showPositionChart=true){host.replaceChildren(el('h3',r.name));const basis=baseLabel(r);host.append(el('p',basis||'영양 기준량 미확인','ng-basis'));
  if(r.scope==='ingredient_linked_recipe_not_therapeutic'||!basis){host.append(el('p','참고 레시피는 음식 전체의 영양 기준량이 확인되지 않아 비율 그래프를 표시하지 않습니다. 원문 재료와 조리법을 확인하세요.'));return;}
  host.append(el('p','식품 기준량 비교이며 실제 하루 섭취량이 아닙니다.'+(showPositionChart?' 막대가 높을수록 좋은 의미는 아닙니다.':''),'fn-muted'));
  for(const key of relevant(conditions)){const [label,unit,target]=definitions[key],value=number(r,key),ref=reference(key,conditions),row=el('section',undefined,'ng-nutrient');row.append(el('strong',label+' · '+(value===null?({trace:'미량 · 정확한 수치 없음',unmeasured:'미측정'}[r.nutrients?.[key]?.status]||'정보 없음'):value.toLocaleString()+' '+unit+(r.nutrients?.[key]?.status==='quoted_or_calculated'?' (인용·계산값)':''))));
   row.dataset.foodNutrient=key;if(showPositionChart)positionChart(row,target,ref.value,unit,value);
   if(target===null&&!ref.value)row.append(el('p','수치 기준이 없어 함량만 표시합니다.','fn-muted'));
   if(value===null)row.append(el('p','식품의 정확한 함량 정보가 없어 식품 위치는 표시하지 않습니다.','fn-muted'));
   if(value!==null&&target!==null)row.append(el('p','일반 기준 대비 '+(value/target*100).toFixed(1)+'%','fn-muted'));
   if(value!==null&&ref.value&&ref.value!==target)row.append(el('p','질환별 관리 기준 대비 '+(value/ref.value*100).toFixed(1)+'%','fn-muted'));
   if(value!==null&&ref.limit&&ref.value&&value>ref.value)row.append(el('p','이 식품 기준량의 함량이 하루 관리 제한 기준을 초과합니다.','fc-warn'));
   standardNotes(row,key,target,ref);host.append(row);
  }sourceLinks(host,conditions);
 }
 function generalReference(key){
  const value=definitions[key]?.[2];
  return Number.isFinite(value)?{value,label:key==='energy'?'참고 열량':'일반 영양표시 기준치'}:null;
 }
 window.SmartNFNutrientGuide={renderStandards,renderFood,renderTopic,appendTopicReferences,adultFiberReference,generalReference,reference,number,baseLabel,relevant,positions};
})();
