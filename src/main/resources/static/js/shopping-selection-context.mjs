import {api,accountKey,element} from './food-studio-core.js';

const host=document.querySelector('[data-shopping-selection-context]');
if(host)load();
async function load(){
 try{
  const selection=JSON.parse(sessionStorage.getItem('smartnf.shopping-selection.v1'));
  if(!selection||selection.account!==accountKey()||!selection.entries?.length)return;
  const list=await api('/api/me/shopping-lists/'+encodeURIComponent(selection.id));
  if(String(list.revision)!==String(selection.revision)){
   host.hidden=false;host.textContent='장보기 목록이 변경됐습니다. 구매 홈에서 항목을 다시 선택해 주세요.';return;
  }
  const urls=new URLSearchParams(location.search);
  if(host.dataset.shoppingSelectionContext==='compare'&&urls.get('listId')!==list.id)return;
  host.hidden=false;
  host.append(element('h2','장보기에서 선택한 재료'));
  const rows=element('ul');
  for(const index of selection.entries){
   if(!Number.isInteger(index)||!list.items[index])continue;
   const item=list.items[index],row=element('li'),text=item.name+' · '+(item.grams>0?item.grams+'g':(item.quantities||[]).map(q=>q.amount+q.unit).join(' / '));
   const link=element('a',text);
   link.href='/preview/shopping/compare?'+new URLSearchParams({listId:list.id,entryNo:index,listRevision:list.revision});
   if(urls.get('entryNo')===String(index))link.setAttribute('aria-current','page');
   row.append(link);rows.append(row);
  }
  host.append(rows);
 }catch{host.hidden=false;host.textContent='선택한 원본 장보기 목록을 다시 확인해 주세요.';}
}
