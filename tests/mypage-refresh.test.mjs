import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('../frontend/src/mypage-plans.jsx',import.meta.url),'utf8');
const focus=source.match(/const focus=\(\)=>.*?;(?=window\.addEventListener\('focus',focus\))/)?.[0];
assert(focus,'focus handler must exist');
function harness({dirty=false,pending=false}={}){
 const calls=[],ctx={state:{current:{date:'2027-04-01',dirty,consent:{eventId:1}}},retry:{current:pending},sequence:{current:0},lock:{current:false},alive:{current:true},api:async()=>({eventId:1,agreed:true}),load:d=>calls.push(d),setMessage:m=>calls.push(m),setDay:()=>{},setDraft:()=>{},setCounts:()=>{},setConsent:()=>{},setBlocked:()=>{}};
 vm.createContext(ctx);vm.runInContext(focus+';globalThis.focus=focus',ctx);return {ctx,calls,run:async()=>{ctx.focus();await new Promise(setImmediate);}};
}
test('returning to clean MyPage fetches the currently selected saved date',async()=>{const h=harness();await h.run();assert.deepEqual(h.calls,['2027-04-01']);});
test('unsaved edits survive focus',async()=>{const h=harness({dirty:true});await h.run();assert.equal(h.calls.length,1);assert.match(h.calls[0],/갱신을 보류/);});
test('uncertain save survives focus',async()=>{const h=harness({pending:true});await h.run();assert.match(h.calls[0],/갱신을 보류/);});
test('late focus response cannot overwrite another load',async()=>{const h=harness();let resolve;h.ctx.api=()=>new Promise(r=>resolve=r);h.ctx.focus();h.ctx.sequence.current++;resolve({eventId:1,agreed:true});await new Promise(setImmediate);assert.deepEqual(h.calls,[]);});
test('edits made while consent check is pending survive',async()=>{const h=harness();let resolve;h.ctx.api=()=>new Promise(r=>resolve=r);h.ctx.focus();h.ctx.state.current.dirty=true;resolve({eventId:1,agreed:true});await new Promise(setImmediate);assert.match(h.calls[0],/갱신을 보류/);});
test('same-date lookup reloads only clean draft',()=>{
 const code=source.split('\n').find(line=>line.startsWith(' function change('));
 assert(code,'date selection handler must exist');
 for(const dirty of [false,true]){const calls=[];const ctx={iso:()=>true,busy:false,date:'2027-04-01',state:{current:{dirty}},retry:{current:null},scrollDate:{current:null},setDetailVisit:()=>{},setFilter:()=>{},setPick:()=>{},load:d=>calls.push(d),setMessage:()=>{}};vm.createContext(ctx);vm.runInContext(code+';change("2027-04-01")',ctx);assert.equal(calls.length,dirty?0:1);}
});

test('saved meal link focuses the card for the selected date and meal', () => {
 const start = source.indexOf('  if(busy||!day||scrollDate.current!==date)return;');
 const end = source.indexOf(' },[busy,day,date,filter,detailVisit,linkedDate,linkedMeal,validLinkedMeal]);', start);
 assert(start >= 0 && end > start);
 const calls = [];
 const card = {
  scrollIntoView: () => calls.push('meal scroll'),
  focus: () => calls.push('meal focus')
 };
 const heading = {
  closest: () => ({querySelector: selector => selector === '[data-plan-meal="lunch"]:not([hidden])' ? card : null}),
  scrollIntoView: () => calls.push('heading scroll'),
  focus: () => calls.push('heading focus')
 };
 const date = '2026-12-04';
 const context = {busy:false,day:{},scrollDate:{current:date},date,detailHeading:{current:heading},linkedDate:date,linkedMeal:'lunch',validLinkedMeal:true};
 vm.createContext(context);
 const focusMeal = new vm.Script('(function(){\n' + source.slice(start, end) + '\n})()');
 focusMeal.runInContext(context);
 focusMeal.runInContext(context);
 assert.deepEqual(calls, ['meal scroll','meal focus']);
 context.scrollDate.current = date;
 context.linkedMeal = 'dinner';
 focusMeal.runInContext(context);
 assert.deepEqual(calls.slice(2), ['heading scroll','heading focus']);
});
