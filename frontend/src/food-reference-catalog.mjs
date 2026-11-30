export const KEYS=['energy','protein','carbohydrate','fat','sodium','sugars','fiber','saturated_fat'];
export function parseCatalog(text){
 const seen=new Set();return text.trimEnd().split('\n').map(line=>{
  const v=line.split('\t');if(v.length!==14||seen.has(v[0]))throw Error('기준 자료 형식을 확인할 수 없습니다.');seen.add(v[0]);
  const nutrients={};KEYS.forEach((k,i)=>{if(v[i+6]!==''){const n=Number(v[i+6]);if(!Number.isFinite(n))throw Error('성분 자료 오류');nutrients[k]=n;}});
  return {id:v[0],name:v[1],version:v[2],source:v[3],basis:v[4],group:v[5],nutrients};
 });
}
let pending;
export function loadCatalog(){
 if(!pending)pending=fetch('/js/data/food-nutrition/meal-references.tsv',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('기준 자료를 불러오지 못했습니다. 다시 시도해 주세요.');return r.text();}).then(parseCatalog).catch(e=>{pending=null;throw e;});return pending;
}
export const basisLabel=b=>b==='100g edible portion'?'100g 가식부':b||'기준량 미확인';
export function searchCatalog(foods,query,source='all'){
 const words=query.normalize('NFKC').toLocaleLowerCase().replaceAll('칼치','갈치').trim().split(/\s+/).filter(Boolean);
 return foods.filter(f=>(source==='all'||f.id.startsWith(source+':'))&&words.every(w=>(f.name+' '+f.group).toLocaleLowerCase().includes(w)));
}
// Name matching only: never infer a recipe or automatically select references.
export const normalizeFoodName=value=>String(value).normalize('NFKC').toLocaleLowerCase().replaceAll('칼치','갈치').replaceAll('계란','달걀').replace(/\s+/g,'');
export function relatedFoodGroups(foods,name){
 const terms=String(name||'').split(/[,，、·;；\n]+/).map(t=>t.trim()).filter(Boolean);
 const seen=new Set();return terms.filter(t=>{const k=normalizeFoodName(t);if(seen.has(k))return false;seen.add(k);return true;}).map(term=>{
  const key=normalizeFoodName(term);
  const matches=foods.filter(f=>normalizeFoodName(f.name).includes(key));
  matches.sort((a,b)=>{
   const rank=f=>normalizeFoodName(f.name)===key?0:normalizeFoodName(f.name.split(',')[0])===key?1:normalizeFoodName(f.name).startsWith(key)?2:3;
   return rank(a)-rank(b)||a.name.localeCompare(b.name,'ko')||a.id.localeCompare(b.id);
  });
  return {term,foods:matches};
 });
}
