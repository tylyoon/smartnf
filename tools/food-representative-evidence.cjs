'use strict';
const fs=require('node:fs');
const path=require('node:path');
const scripts=path.resolve(__dirname,'../src/main/resources/static/js');
const datasets=path.join(scripts,'data/food-nutrition');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
require(path.join(scripts,'food-taxonomy.js'));
const {nutrientScore}=globalThis.SmartNFFoodTaxonomy;
const manifest=read(path.join(datasets,'manifest.json'));
const version=manifest.version;
const chunks=new Map();
const scores=Object.create(null);
for(const source of Object.values(manifest.sources)){
 const rows=read(path.join(datasets,version,source.index));
 if(rows.length!==source.count)throw Error('Unexpected index count');
 for(const row of rows){
  if(!chunks.has(row.chunk))chunks.set(row.chunk,read(path.join(datasets,version,row.chunk)));
  const record=chunks.get(row.chunk)[row.id];
  if(record?.id!==row.id||record.name!==row.name||record.basis_raw!==row.basis||Object.hasOwn(scores,row.id)){
   throw Error('Index and source row differ: '+row.id);
  }
  scores[row.id]=nutrientScore(record);
 }
}
const output=path.join(scripts,'data/food-representative-evidence.json');
const json=JSON.stringify({version,scores})+'\n';
if(process.argv.includes('--check')){
 if(fs.readFileSync(output,'utf8')!==json)throw Error('Representative evidence needs regeneration');
}else fs.writeFileSync(output,json);
console.log('Representative evidence rows: '+Object.keys(scores).length);
