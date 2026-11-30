'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const root=path.resolve(__dirname,'../..'),ctx={window:{}};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(root,'src/main/resources/static/js/recommendation-engine.js'),'utf8'),ctx);const R=ctx.window.SmartNFRecommendation,data=R.validate(JSON.parse(fs.readFileSync(path.join(root,'src/main/resources/static/js/data/recommendation-guide-v1.json'))));
const r=data.foods.find(x=>x.id==='mfds_recipes:32');assert.deepEqual(Array.from(R.explain(data,r,['diabetes'])[0].terms),['오이']);assert.deepEqual(Array.from(R.explain(data,r,['lipid'])[0].terms),['두부','오이']);assert.equal(R.explain(data,r,['kidney']).length,0);
assert(data.foods.every(f=>Object.keys(f.condition_links).length===Object.keys(f.evidence).length));
const veg=data.foods.find(x=>x.kind==='ingredient'&&x.group==='채소류'&&x.evidence.lipid);assert.equal(veg.condition_links.lipid.mode,'food_group_application');assert.equal(veg.condition_links.lipid.sources.find(x=>x.source_id==='kdca-bp-shopping').role,'name_reference');
for(const name of ['현미밥','잡곡밥'])assert.deepEqual(data.foods.find(x=>x.id.startsWith('mfds_dishes:')&&x.name===name).evidence.diabetes,['kdca-carb']);
function tamper(edit){const d=JSON.parse(JSON.stringify(data));edit(d);assert.throws(()=>R.validate(d));}
tamper(d=>d.foods.find(x=>x.id===r.id).condition_links.diabetes.terms.push('두부'));
tamper(d=>d.foods.find(x=>x.id===r.id).condition_links.diabetes.ingredient_ids.push('rda_10_4:fake'));
tamper(d=>d.foods[0].condition_links[Object.keys(d.foods[0].condition_links)[0]].prescription=true);
tamper(d=>d.foods.find(x=>x.id===veg.id).condition_links.lipid.sources.find(x=>x.source_id==='kdca-bp-shopping').role='condition_guidance');
console.log('PASS: all215 condition links; active-condition ingredients only; source roles; dish carbohydrate source; unrelated ingredient/source-role/prescription tamper rejected.');
