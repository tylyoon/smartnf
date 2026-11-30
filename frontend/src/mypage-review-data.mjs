export const NUTRIENTS={energy:['열량','kcal'],protein:['단백질','g'],carbohydrate:['탄수화물','g'],fat:['지방','g'],sodium:['나트륨','mg'],sugars:['당류','g'],fiber:['식이섬유','g'],saturated_fat:['포화지방','g']};
export const MEALS={breakfast:'아침',lunch:'점심',dinner:'저녁',snack:'간식'};
export function summary(rows,foods){
 return Object.fromEntries(Object.keys(NUTRIENTS).map(key=>{let value=0,known=0;for(const row of rows){const food=foods.find(f=>f.id===row.foodId),n=food?.nutrients[key];if(n?.status==='numeric'&&Number.isFinite(n.value)){value+=n.value*row.grams/100;known++;}}return [key,{value:known?value:null,known,total:rows.length}];}));
}
export function validPortion(value){const grams=Number(value);return String(value).trim()!==''&&Number.isFinite(grams)&&grams>0&&grams<=2000&&Math.round(grams*10)===grams*10;}
export function isoDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;}
