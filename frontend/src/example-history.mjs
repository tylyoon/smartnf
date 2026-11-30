export const END='2026-11-01';
export function shift(date,days){return new Date(Date.parse(date+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);}
export const START=shift(END,-119);
export function validDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date+'T00:00:00Z'))&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;}
export function validRange(start,end){return validDate(start)&&validDate(end)&&start<=end&&start>=START&&end<=END;}
export function rowsFor(sample){return Array.from({length:120},(_,i)=>{const j=((i-113)%7+7)%7;const bp=sample.bp[j];return {date:shift(START,i),sys:bp==null?null:Number(bp.split('/')[0]),dia:bp==null?null:Number(bp.split('/')[1]),weight:sample.weight[j],practice:sample.practice[j]};});}
export function filterRows(rows,start,end){return rows.filter(r=>r.date>=start&&r.date<=end);}
// Each missing observation ends a segment; never connect across a missing date.
export function segments(rows,key){const runs=[];let run=[];for(let i=0;i<rows.length;i++){const value=rows[i][key];if(value==null||!Number.isFinite(value)){if(run.length)runs.push(run);run=[];}else run.push({index:i,value,date:rows[i].date});}if(run.length)runs.push(run);return runs;}
