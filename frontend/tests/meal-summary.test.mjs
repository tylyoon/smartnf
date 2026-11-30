import test from 'node:test';import assert from 'node:assert/strict';import {mealTotals} from '../src/meal-summary.mjs';
test('saved meal snapshots scale per100g and keep zero versus missing distinct',()=>{
 const s=mealTotals([{grams:150,nutrients:{energy:100,sugars:0}},{grams:50,nutrients:{}},{grams:100,nutrients:{energy:50}}]);
 assert.equal(s.energy.value,200);assert.equal(s.energy.known,2);assert.equal(s.energy.total,3);assert.equal(s.sugars.value,0);assert.equal(s.sugars.known,1);assert.equal(s.sodium.value,null);assert.equal(mealTotals([]).energy.value,null);
});
