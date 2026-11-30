import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {parseCatalog,searchCatalog,basisLabel} from '../src/food-reference-catalog.mjs';
const catalog=parseCatalog(fs.readFileSync(new URL('../../src/main/resources/static/js/data/food-nutrition/meal-references.tsv',import.meta.url),'utf8'));
test('complete public sources have unique IDs and all original reference bases',()=>{
 assert.equal(catalog.length,22983);assert.equal(new Set(catalog.map(f=>f.id)).size,22983);
 assert.equal(catalog.filter(f=>f.id.startsWith('rda_10_4:')).length,3366);
 assert.equal(catalog.filter(f=>f.basis==='100ml').length,5740);
 assert.equal(basisLabel('100ml'),'100ml');assert.equal(basisLabel('100g edible portion'),'100g 가식부');
});
test('hairtail alias, cooked food and source filters search beyond demo subset',()=>{
 assert.ok(searchCatalog(catalog,'갈치').length>0);assert.deepEqual(searchCatalog(catalog,'칼치'),searchCatalog(catalog,'갈치'));
 assert.ok(searchCatalog(catalog,'샌드위치','mfds_dishes').length>0);
 assert.ok(searchCatalog(catalog,'갈치','rda_10_4').every(f=>f.id.startsWith('rda_10_4:')));
 assert.equal(searchCatalog(catalog,'존재하지않는검색어').length,0);
});
test('missing source measurements stay absent rather than zero',()=>{
 const row=catalog.find(f=>Object.keys(f.nutrients).length<8);assert.ok(row);
 assert.ok(Object.values(row.nutrients).every(Number.isFinite));
 assert.throws(()=>parseCatalog('invalid row'));
});

test('generated catalog stays aligned with the public manifest version and counts',()=>{
 const m=JSON.parse(fs.readFileSync(new URL('../../src/main/resources/static/js/data/food-nutrition/manifest.json',import.meta.url)));
 assert.ok(catalog.every(f=>f.version===m.version));
 for(const [source,meta] of Object.entries(m.sources))assert.equal(catalog.filter(f=>f.id.startsWith(source+':')).length,meta.count);
});

test('food-name candidates split names, rank exact matches and preserve ingredient uncertainty',async()=>{
 const {relatedFoodGroups}=await import('../src/food-reference-catalog.mjs');
 const groups=relatedFoodGroups(catalog,'우유, 샌드위치·계란');
 assert.deepEqual(groups.map(g=>g.term),['우유','샌드위치','계란']);
 assert.equal(groups[0].foods[0].name,'우유');
 assert.ok(groups[1].foods.length>0);assert.ok(groups[1].foods.every(f=>f.name.includes('샌드위치')));
 assert.ok(groups[2].foods.some(f=>f.name.includes('달걀')));assert.ok(groups[2].foods[0].name.startsWith('달걀,'));
 assert.deepEqual(relatedFoodGroups(catalog,''),[]);
 assert.equal(relatedFoodGroups(catalog,'우유, 우유，계란,달걀').length,2);
 assert.equal(relatedFoodGroups(catalog,'자료없는음식')[0].foods.length,0);
 assert.deepEqual(relatedFoodGroups(catalog,'칼치')[0].foods,relatedFoodGroups(catalog,'갈치')[0].foods);
});
