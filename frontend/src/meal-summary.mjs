import {NUTRIENTS} from './mypage-review-data.mjs';
export function mealTotals(items){return Object.fromEntries(Object.keys(NUTRIENTS).map(key=>{let value=0,known=0;for(const i of items){const n=i.nutrients?.[key];if(typeof n==='number'&&Number.isFinite(n)){value+=n*Number(i.grams)/100;known++;}}return [key,{value:known?value:null,known,total:items.length}];}));}
