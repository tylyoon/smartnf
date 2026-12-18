'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const scripts=path.join(__dirname,'../../main/resources/static/js');
global.window=global;
require(path.join(scripts,'food-categories.js'));
require(path.join(scripts,'food-identity.js'));
require(path.join(scripts,'food-taxonomy.js'));
const taxonomy=global.SmartNFFoodTaxonomy;
const base=path.join(scripts,'data/food-nutrition');
const manifest=JSON.parse(fs.readFileSync(path.join(base,'manifest.json')));
const index=source=>JSON.parse(fs.readFileSync(path.join(base,manifest.version,manifest.sources[source].index)));
taxonomy.useEvidence(JSON.parse(fs.readFileSync(path.join(scripts,'data/food-representative-evidence.json'),'utf8')),manifest.version);
const ingredients=index('rda_10_4'),dishes=index('mfds_dishes');
const search=(word,rows=ingredients)=>taxonomy.search(rows,word);
const names=rows=>[...new Set(rows.map(row=>taxonomy.classify(row).name))];

test('every index row has a classification and a stable original ID',()=>{
 for(const rows of [ingredients,dishes]){
  assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
  assert.equal(new Set(rows.flatMap(row=>taxonomy.classify(row).key?[row.id]:[])).size,rows.length);
  assert.ok(rows.every(row=>taxonomy.display(row)&&taxonomy.classify(row).name));
 }
});
test('rice and cereal searches retain separate representative records',()=>{
 for(const [term,family] of [['쌀','쌀'],['현미','쌀'],['보리','보리'],['쌀보리','보리'],['귀리','귀리'],['쌀귀리','귀리'],['쌀겨기름','쌀겨기름']]){
  assert.deepEqual(names(search(term)),[family],term);
 }
 assert.deepEqual(names(search('쌀국수',dishes)),['쌀국수']);
});
test('cut and compound searches use real attributes and direct dish names',()=>{
 assert.deepEqual(search('소고기'),search('쇠고기'));
 assert.deepEqual(names(search('염소고기')),['염소고기']);
 assert.ok(new Set(search('소고기').map(row=>taxonomy.classify(row).main)).size>8);
 for(const term of ['한우 등심','소고기 등심','냉동 가리비 관자','현미 고아미2호','저지방 우유'])assert.ok(search(term).length,term);
 assert.equal(search('짬뽕',dishes).length,11);
 assert.deepEqual(names(search('짬뽕',dishes)),['짬뽕']);
 assert.deepEqual(search('zzzz-no-such-food'),[]);
 assert.equal(taxonomy.basis('100g edible portion'),'가식부 100g');
});
test('representatives are order-independent and selected only from the original candidate set',()=>{
 const sets=new Map();
 for(const row of [...ingredients,...dishes]){
  const key=JSON.stringify([taxonomy.classify(row).key,taxonomy.choiceKey(row)]);
  if(!sets.has(key))sets.set(key,[]);
  sets.get(key).push(row);
 }
 for(const rows of sets.values()){
  const chosen=taxonomy.representative(rows);
  assert.equal(taxonomy.representative(rows.slice().reverse())?.row.id,chosen?.row.id);
  assert.ok(chosen&&rows.includes(chosen.row));
 }
 const beef=search('소고기 등심').filter(row=>taxonomy.type(row).label==='등심 · 생것');
 assert.equal(taxonomy.representative(beef)?.row.name,'소고기, 한우, 등심, 생것');
 const frozen=search('냉동 가리비 관자');
 assert.equal(taxonomy.representative(frozen)?.row.id,frozen[0].id);
 const ambiguous=beef.filter(row=>row.name.includes('등급'));
 assert.ok(ambiguous.includes(taxonomy.representative(ambiguous).row));
 for(const [term,label,name] of [
  ['돼지고기','삼겹살 · 생것','돼지고기, 삼겹살, 생것'],
  ['쌀','백미 · 생것','멥쌀, 백미, 생것'],
  ['현미','현미 · 생것','멥쌀, 현미, 생것'],
  ['시금치','생것','시금치, 생것']
 ]){
  const rows=search(term).filter(row=>taxonomy.type(row).label===label);
  assert.equal(taxonomy.representative(rows)?.row.name,name);
 }
});
test('uses real zero, prioritizes appropriate basis, and cannot select an empty or different food',()=>{
 const n=(value,unit='g')=>({status:'numeric',value,unit});
 const food=(id,name,basis,nutrients)=>({id:'mfds_dishes:test-'+id,name,group:'음료 및 차류',basis,nutrients});
 const mass=food('A','오렌지주스','100g',{sugars:n(10),protein:n(0)});
 const volume=food('B','오렌지주스','100mL',{sugars:n(0)});
 const other=food('C','사과주스','100mL',{sugars:n(10)});
 assert.equal(taxonomy.representative([mass,volume]).row,volume);
 assert.equal(taxonomy.representativeResult([volume,other]).unavailable,'different-type');
 assert.equal(taxonomy.representativeResult([food('D','오렌지주스','100mL',{sugars:n(10,'mg')})]).unavailable,'no-nutrients');
 assert.equal(taxonomy.representativeResult([food('E','오렌지주스','',{sugars:n(10)})]).unavailable,'no-basis');
});
test('complete dish names hide internal categories and preserve original bases',()=>{
 assert.deepEqual(search('짜장면',dishes),search('자장면',dishes));
 assert.equal(search('삼선자장면',dishes)[0].name,'자장면_삼선');
 assert.ok(search('짬뽕',dishes).some(row=>taxonomy.choiceKey(row)==='삼선짬뽕'));
 assert.equal(new Set(search('계란빵',dishes).map(taxonomy.choiceKey)).size,1);
 assert.ok(dishes.every(row=>!/(?:\b100\s*(?:g|mL)\b|간편조리세트|즉석조리식품)/i.test(taxonomy.choiceKey(row))||
  taxonomy.choiceKey(row)===taxonomy.classify(row).name));
 for(const row of dishes){
  const group=taxonomy.type(row);
  assert.equal(group.basisLabel,taxonomy.basis(row.basis_raw||row.basis));
 }
});
test('source group overrides service membership without relabelling original records',()=>{
 const I=SmartNFFoodIdentity;
 assert.equal(I.kind({id:'mfds_dishes:test',name:'가공품',group:'조리된 식 재 료'}),'ingredient');
 assert.equal(I.kind({id:'mfds_dishes:test',name:'식재료 안내',group:'면 및 만두류'}),'dish');
 const all=[...ingredients,...dishes];
 const ingredient=all.filter(row=>I.kind(row)==='ingredient');
 const dish=all.filter(row=>I.kind(row)!=='ingredient');
 assert.equal(ingredient.length,2724);
 assert.equal(dish.length,20259);
 assert.equal(new Set([...ingredient,...dish].map(row=>row.id)).size,22983);
 assert.ok(dish.every(row=>!I.declaredIngredient(row)));
 const noodles=search('국수',ingredient);
 assert.equal(new Set(noodles.map(row=>taxonomy.classify(row).key)).size,1);
 assert.ok(noodles.some(row=>row.name.includes('삶은것')&&row.group==='곡류 및 그 제품'));
 assert.ok(search('국수',dish).every(row=>row.id.startsWith('mfds_dishes:')));
 assert.equal(new Set(search('국수',dish).map(row=>taxonomy.classify(row).key)).size,1);
 assert.notEqual(taxonomy.choiceKey(noodles.find(row=>row.name==='국수, 말린것')),taxonomy.choiceKey(noodles.find(row=>row.name==='국수, 말린것, 삶은것')));
});
