const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=path.join(__dirname,'../../main/resources/static/js');vm.runInThisContext(fs.readFileSync(path.join(dir,'food-search.js'),'utf8'));const S=global.SmartNFFoodSearch;
test('reviewed aliases and whitespace match without rewriting source identity',()=>{
 const row={id:'a',name:'달걀, 삶은것'};assert.ok(S.matches(row,'계란'));assert.ok(S.matches(row,'달 걀'));assert.equal(row.name,'달걀, 삶은것');assert.ok(S.matches({name:'갈치, 생것'},'칼치'));assert.ok(S.matches({name:'닭고기, 가슴, 생것'},'닭 가슴살'));assert.ok(!S.matches({name:'계란덮밥'},'달걀 삶은것'));
});
test('Hangul typo suggestions require user choice and do not force ambiguous matches',()=>{
 assert.ok(S.suggestions([{name:'고등어, 생것'},{name:'갈치, 생것'}],'고등아').includes('고등어'));assert.equal(S.distance('고등아','고등어'),1);assert.deepEqual(S.suggestions([{name:'고등어'}],'우'),[]);assert.deepEqual(S.suggestions([{name:'고등어'}],'완전히없는긴식품명'),[]);
});
test('preparation derives only visible name labels; unspecified remains unknown',()=>{
 assert.equal(S.preparation({name:'달걀, 삶은것'}),'boiled');assert.equal(S.preparation({name:'갈치구이'}),'grilled');assert.equal(S.preparation({name:'우유'}),'unknown');assert.equal(S.preparation({name:'닭고기, 생것'}),'raw');
});
test('beef aliases retain actual meat records and explicit cultivar or cut terms',()=>{
 const beef={id:'rda_10_4:a',name:'소고기, 한우, 등심, 생것',group:'육류 및 그 제품'};
 for(const q of ['소고기','쇠고기','우육','한우','쇠고기 등심'])assert.ok(S.matches(beef,q),q);
 assert.ok(!S.matches({name:'조미료, 쇠고기맛, 가루',group:'조미료류'},'쇠고기'));
 assert.ok(S.matches({name:'조미료, 쇠고기맛, 가루',group:'조미료류'},'쇠고기맛'));
});
test('dish name searches distinguish direct matches from unrelated detail tags',()=>{
 const rows=['짬뽕_해물','짬뽕밥','닭튀김_짬뽕'].map((name,i)=>({name,id:'mfds_dishes:'+i}));
 assert.ok(S.exactDishSearch(rows,'짬뽕'));
 assert.deepEqual(rows.filter(r=>S.matches(r,'짬뽕',true)),[rows[0]]);
 assert.ok(S.matches(rows[0],'짬뽕 해물'));
 assert.ok(!S.matches(rows[2],'짬뽕'));
});
