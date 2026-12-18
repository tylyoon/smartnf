const amounts = new Map([
 ['반',0.5], ['한',1], ['하나',1], ['두',2], ['둘',2], ['세',3], ['셋',3], ['네',4], ['넷',4],
 ['다섯',5], ['여섯',6], ['일곱',7], ['여덟',8], ['아홉',9], ['열',10]
]);
const units = new Map([
 ['g',['g',1]], ['그램',['g',1]], ['kg',['g',1000]], ['킬로그램',['g',1000]], ['킬로',['g',1000]],
 ['ml',['ml',1]], ['밀리리터',['ml',1]], ['l',['ml',1000]], ['리터',['ml',1000]],
 ['개',['ea',1]], ['팩',['pack',1]], ['봉',['bag',1]], ['봉지',['bag',1]], ['병',['bottle',1]]
]);
const amountPattern = String.raw`(?:\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|${[...amounts.keys()].join('|')})`;
const unitPattern = [...units.keys(),'근'].join('|');
const quantityPattern = new RegExp(`^(.+?)\\s+(${amountPattern})\\s*(${unitPattern})$`,'i');
const meat = /삼겹살|목살|돼지고기|소고기|쇠고기|한우|닭고기|양고기|오리고기|갈비|안심살|등심살/;
const unitLabels = {g:'g',ml:'mL',ea:'개',pack:'팩',bag:'봉',bottle:'병'};

export function parseGroceryInput(raw){
 const input = String(raw??'').normalize('NFKC').trim().replace(/\s+/g,' ');
 const match = input.match(quantityPattern);
 if(!match)throw Error('재료명 뒤에 수량과 단위를 적어 주세요. 예: 양파 300g, 양파 한 봉지');
 const [, name, token, rawUnit] = match;
 if(name.length>200 || /[,;·+]|\d\s*$/.test(name))throw Error('재료는 한 가지씩 적어 주세요.');
 const pieces=token.split('/').map(Number);
 let amount=amounts.get(token)??(pieces.length===2?pieces[0]/pieces[1]:pieces[0]);
 const unitName=rawUnit.toLowerCase();
 if(unitName==='근'&&!meat.test(name))throw Error('육류 외에는 1근의 무게가 다를 수 있어요. 확인한 그램 수를 써 주세요.');
 const [unit, multiplier]=unitName==='근'?['g',600]:units.get(unitName);
 amount*=multiplier;
 if(!Number.isFinite(amount)||amount<0.001||amount>10000000||Math.abs(amount*1000-Math.round(amount*1000))>1e-5)
  throw Error('0보다 큰 수량을 소수점 셋째 자리까지 입력해 주세요.');
 return {name,amount:Number(amount.toFixed(3)),unit,note:unitName==='근'?'육류 1근을 600g으로 환산했습니다.':''};
}

function mount(helper){
 const form=document.querySelector('[data-manual-grocery]');
 const input=helper.querySelector('[data-grocery-helper-input]');
 const preview=helper.querySelector('[data-grocery-helper-preview]');
 const apply=helper.querySelector('[data-grocery-helper-apply]');
 const status=helper.querySelector('[data-grocery-helper-status]');
 let prepared=null;
 function clear(){
  prepared=null;preview.hidden=true;apply.hidden=true;apply.disabled=true;status.textContent='';
 }
 input.addEventListener('input',clear);
 helper.querySelector('[data-grocery-helper-prepare]').addEventListener('click',()=>{
  clear();
  try{
   prepared=parseGroceryInput(input.value);
   preview.textContent=`재료명 ${prepared.name} · 필요량 ${prepared.amount} · 단위 ${unitLabels[prepared.unit]}`;
   status.textContent=prepared.note;
   preview.hidden=false;apply.hidden=false;apply.disabled=false;
  }catch(error){status.textContent=error.message;}
 });
 apply.addEventListener('click',()=>{
  if(!prepared)return;
  form.elements.ingredientName.value=prepared.name;
  form.elements.amount.value=prepared.amount;
  form.elements.unit.value=prepared.unit;
  status.textContent='입력란에 적용했습니다. 확인한 뒤 새 재료 추가를 눌러 주세요.';
  form.elements.ingredientName.focus();
 });
 form.addEventListener('reset',()=>{input.value='';clear();});
}

if(typeof document!=='undefined'){
 const helper=document.querySelector('[data-grocery-input-helper]');
 if(helper)mount(helper);
}
