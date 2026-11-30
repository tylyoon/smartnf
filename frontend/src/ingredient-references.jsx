import {basisLabel} from './food-reference-catalog.mjs';
import React from 'react';
import {referenceValue,preparation} from './ingredient-reference-data.mjs';
import {NUTRIENTS} from './mypage-review-data.mjs';
export const asReference=f=>({foodId:f.id,name:f.name,kind:'CONFIRMED',version:f.version,source:f.source,nutrients:f.nutrients,basis:f.basis||'100g edible portion'});
export default function IngredientReferences({items=[]}){
 return <section className="nr-card"><h3>재료·식품별 원자료 기준 성분</h3><p>실제 섭취량·음식 전체의 성분이 아닙니다. 서로 더하거나 권장량과 비교하지 않습니다. 생것·삶은것 등 원자료 식품명과 조리 상태를 확인하세요.</p>
 {!items.some(i=>i.ingredients?.length)&&<p>아직 확인한 재료를 연결하지 않았습니다. 음식명으로 재료를 자동 추정하지 않습니다. 이 음식의 수정 화면에서 재료를 선택·확인하면 준비된 기준 성분을 볼 수 있습니다. 목록에 없는 재료는 표시할 수 없습니다.</p>}
 {items.map((item,n)=><section key={n} className="ingredient-dish"><h4>{item.name}</h4>{!item.ingredients?.length?<p>확인한 재료 연결 전 · 음식 기록은 저장되어 있습니다.</p>:item.ingredients.map((ref,j)=><div key={j} className="ingredient-reference"><h5>{ref.name}</h5><p>{ref.kind==='LEGACY_FOOD'?'기존 선택 식품의 참고 자료 · 이 음식의 재료로 확인된 것은 아닙니다.':'사용자가 확인해 연결한 재료·식품 기준 자료 · 전체 재료 목록을 의미하지 않습니다.'}</p><div className="ingredient-table-scroll"><table><caption>{ref.name} · {basisLabel(ref.basis||'100g edible portion')} 기준 성분</caption><thead><tr>{Object.entries(NUTRIENTS).map(([k,[name,unit]])=><th key={k}>{name} ({unit})</th>)}</tr></thead><tbody><tr>{Object.keys(NUTRIENTS).map(k=><td key={k}>{referenceValue(ref.nutrients,k)!==null?referenceValue(ref.nutrients,k).toLocaleString('ko-KR',{maximumFractionDigits:5}):'정보 없음'}</td>)}</tr></tbody></table></div><p className="nr-muted">원자료 식품명: {ref.name} · 기준량: {basisLabel(ref.basis||'100g edible portion')} · 조리 상태: {preparation(ref.name)} · 출처: {ref.source} · 버전: {ref.version}</p><a href={'/preview/health/foods?food='+encodeURIComponent(ref.foodId)}>원자료 상세</a></div>)}</section>)}
 </section>;
}
