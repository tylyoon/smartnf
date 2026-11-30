import React,{useEffect,useState} from 'react';
import {loadCatalog,searchCatalog,basisLabel,relatedFoodGroups} from './food-reference-catalog.mjs';
export default function IngredientSelector({ids,onChange,foodName=''}){
 const [foods,setFoods]=useState([]),[query,setQuery]=useState(''),[source,setSource]=useState('all'),[limit,setLimit]=useState(40),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[manual,setManual]=useState(false),[expanded,setExpanded]=useState({});
 useEffect(()=>{let alive=true;setError('');loadCatalog().then(v=>{if(alive)setFoods(v);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[attempt]);
 useEffect(()=>{setExpanded({});},[foodName]);
 const groups=relatedFoodGroups(foods,foodName),results=manual&&query.trim()?searchCatalog(foods,query,source):[],byId=new Map(foods.map(f=>[f.id,f]));
 function toggle(id){if(!ids.includes(id)&&ids.length>=20)return;onChange(ids.includes(id)?ids.filter(v=>v!==id):[...ids,id]);}
 function options(rows){return <div className="ingredient-options">{rows.map(f=><label key={f.id}><input type="checkbox" checked={ids.includes(f.id)} disabled={!ids.includes(f.id)&&ids.length>=20} onChange={()=>toggle(f.id)}/><span>{f.name}<br/><small>{f.source} · {f.group} · {basisLabel(f.basis)} · {f.id}</small></span></label>)}</div>;}
 return <div className="ingredient-search"><p>음식명과 이름이 일치하거나 포함된 기준 자료입니다. 조리 상태·출처·기준량을 확인해 직접 선택하세요. 샌드위치 등 음식의 구성 재료를 추정한 목록은 아닙니다.</p>
 {error?<p role="alert">{error} <button type="button" onClick={()=>setAttempt(v=>v+1)}>다시 시도</button></p>:!foods.length?<p role="status">기준 자료를 불러옵니다.</p>:<>
 <p>선택 {ids.length}/20개</p>
 {ids.length>0&&<div><strong>선택한 기준 자료</strong><ul>{ids.map(id=><li key={id}>{byId.get(id)?.name||id} · {basisLabel(byId.get(id)?.basis)} <button type="button" onClick={()=>toggle(id)}>선택 해제</button></li>)}</ul></div>}
 <div className="ingredient-related"><h4>음식명으로 찾은 관련 자료</h4>{!groups.length&&<p>위에 음식명을 입력하면 관련 자료가 표시됩니다. 여러 음식은 쉼표로 구분해 주세요.</p>}
 {groups.map(group=><section key={group.term} className="ingredient-related-group" aria-label={group.term+' 관련 자료'}><h5>{group.term} · {group.foods.length.toLocaleString('ko-KR')}건</h5>{group.foods.length?options(group.foods.slice(0,expanded[group.term]||6)):<p>이 이름으로 찾은 자료가 없습니다. ‘다른 재료 찾기’에서 더 짧은 이름이나 다른 명칭으로 찾아보세요.</p>}{group.foods.length>(expanded[group.term]||6)&&<button type="button" onClick={()=>setExpanded(v=>({...v,[group.term]:(v[group.term]||6)+20}))}>{group.term} 관련 자료 더 보기</button>}</section>)}
 </div>
 <button type="button" aria-expanded={manual} onClick={()=>setManual(v=>!v)}>{manual?'다른 재료 찾기 닫기':'다른 재료 찾기'}</button>
 {manual&&<section className="ingredient-manual" aria-label="다른 재료 찾기"><label>재료·식품 검색<input type="search" placeholder="예: 갈치, 우유, 샌드위치" value={query} onChange={e=>{setQuery(e.target.value);setLimit(40);}}/></label>
 <label>자료 출처<select aria-label="자료 출처" value={source} onChange={e=>{setSource(e.target.value);setLimit(40);}}><option value="all">전체 자료</option><option value="rda_10_4">농촌진흥청 · 식재료·가공식품</option><option value="mfds_dishes">식품의약품안전처 · 음식</option></select></label>
 {query.trim()?<><p>검색 결과 {results.length.toLocaleString('ko-KR')}개 / 전체 {foods.length.toLocaleString('ko-KR')}개</p>{options(results.slice(0,limit))}{!results.length&&<p>검색 결과가 없습니다. 다른 명칭으로 검색하거나 출처를 전체로 바꿔 보세요.</p>}{results.length>limit&&<button type="button" onClick={()=>setLimit(v=>v+40)}>검색 결과 더 보기</button>}</>:<p>찾을 재료·식품명을 입력해 주세요.</p>}
 </section>}
 </>}
 </div>;
}
