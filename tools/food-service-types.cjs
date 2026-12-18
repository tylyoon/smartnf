'use strict';
const fs=require('node:fs');
const path=require('node:path');
const resources=path.resolve(__dirname,'../src/main/resources');
const scripts=path.join(resources,'static/js');
const data=path.join(scripts,'data/food-nutrition');
global.window=global;
require(path.join(scripts,'food-identity.js'));
const {foodState}=global.SmartNFFoodIdentity;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const manifest=read(path.join(data,'manifest.json'));
const ids=[];
for(const source of Object.values(manifest.sources)){
 const rows=read(path.join(data,manifest.version,source.index));
 if(rows.length!==source.count)throw Error('Unexpected index count');
 for(const row of rows)if(foodState(row)==='prepared_ingredient')ids.push(row.id);
}
if(new Set(ids).size!==ids.length)throw Error('Duplicate prepared ingredient ID');
const output=path.join(resources,'food-prepared-ingredients.txt');
const content=ids.sort().join('\n')+'\n';
if(process.argv.includes('--check')){
 if(fs.readFileSync(output,'utf8')!==content)throw Error('Prepared ingredient index needs regeneration');
}else fs.writeFileSync(output,content);
console.log('Prepared ingredient IDs: '+ids.length);
