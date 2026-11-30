import test from 'node:test';
import assert from 'node:assert/strict';
import {START,END,shift,validDate,validRange,rowsFor,filterRows,segments} from '../src/example-history.mjs';
test('strict dates, reverse ranges and fixture bounds',()=>{
 assert.equal(validDate('2026-02-30'),false);assert.equal(validDate('2024-02-29'),true);
 assert.equal(validDate(''),false);assert.equal(validRange(END,START),false);
 assert.equal(validRange(shift(START,-1),END),false);assert.equal(validRange(START,END),true);
});
test('120 fixture dates with inclusive 7/30/90 ranges and original last week',()=>{
 const sample={bp:['134/84',null,null,null,null,null,'132/82'],weight:[72,null,null,null,null,null,0],practice:['record',null,null,null,null,null,'restart']};
 const rows=rowsFor(sample);assert.equal(rows.length,120);assert.equal(rows[0].date,START);assert.equal(rows.at(-1).date,END);
 assert.equal(rows.at(-7).sys,134);assert.equal(rows.at(-1).weight,0);
 for(const n of [7,30,90])assert.equal(filterRows(rows,shift(END,-n+1),END).length,n);
 assert.equal(filterRows(rows,END,END).length,1);
});
test('missing observations break lines while numeric zero stays a point',()=>{
 const rows=[{date:'a',weight:1},{date:'b',weight:null},{date:'c',weight:0},{date:'d',weight:2}];
 const runs=segments(rows,'weight');assert.equal(runs.length,2);assert.equal(runs[0].length,1);assert.deepEqual(runs[1].map(p=>p.value),[0,2]);
 assert.deepEqual(segments([{weight:null}],'weight'),[]);
});
