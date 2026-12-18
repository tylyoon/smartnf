const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../main/resources/static/js/food-plan-save.js'),'utf8');
function setup(plans=[]){
 const nodes=[],listeners={},writes=[];let items=[{foodId:'mfds_dishes:1',recipeId:'r1',recipeVersion:'v1',ingredientIndices:[0,1]}],management=['bp'],fail=false,scope='all';
 function el(tag,text){const n={tag,textContent:text||'',children:[],handlers:{},append(...v){this.children.push(...v)},addEventListener(k,f){this.handlers[k]=f},setAttribute(){}};nodes.push(n);return n;}
 const root=el('div'),window={addEventListener(k,f){(listeners[k]??=[]).push(f)},SmartNFFoodFlow:{el,scopeItems:rows=>rows.filter(item=>scope==='all'||item.foodId.startsWith(scope)),selection:()=>({items:items.map(i=>({id:i.foodId}))}),record:async()=>({})},SmartNFDishRecipes:{exportItems:()=>structuredClone(items)},SmartNFGuideSelectionContext:()=>management,SmartNFAllergy:{inspect:()=>({allowed:true})},SmartNFHealthAPI:{request:async(url,body)=>{if(url==='/plans/consent')return{agreed:true,eventId:'c'};if(url.startsWith('/plans/day'))return{revision:0,plans};writes.push(structuredClone(body));if(fail)throw Error('network');return{revision:1,date:body.date,plans:body.plans};}}};
 vm.runInNewContext(source,{window,document:{getElementById:()=>root,querySelector:s=>s.startsWith('header')?{dataset:{accountKey:'member:1'}}:{}},Intl,Date,JSON,crypto:{randomUUID:()=> 'request-1'}});
 return{nodes,writes,setScope:value=>scope=value,setItems:v=>items=v,setManagement:v=>{management=v;(listeners['smartnf-guide-purpose']||[]).forEach(f=>f());},fail:()=>fail=true,save:()=>nodes.find(n=>n.tag==='form').handlers.submit({preventDefault(){}}),warn:()=>{let prevented=false;(listeners.beforeunload||[]).forEach(f=>f({preventDefault(){prevented=true},returnValue:undefined}));return prevented;}};
}
test('saved food remains saved while browsing kidney/other cards; ingredient edits still warn',async()=>{const x=setup();assert.equal(x.warn(),true);await x.save();assert.equal(x.writes.length,1);assert.equal(x.warn(),false);x.setManagement([]);assert.equal(x.warn(),false);assert.equal(x.nodes.find(n=>n.id==='food-plan-save-button').textContent,'✓ 오늘의 선택에 저장됨');x.setManagement(['diabetes']);assert.equal(x.warn(),false);await x.save();assert.equal(x.writes.length,1);x.setItems([{foodId:'mfds_dishes:1',recipeId:'r1',recipeVersion:'v1',ingredientIndices:[0]}]);assert.equal(x.warn(),true);});
test('empty new selection is clean, removing saved foods or uncertain write still warns',async()=>{const x=setup();x.setItems([]);assert.equal(x.warn(),false);x.setItems([{foodId:'mfds_dishes:1',recipeId:'',recipeVersion:'',ingredientIndices:[]}]);await x.save();x.setItems([]);assert.equal(x.warn(),true);const y=setup();y.fail();await y.save();assert.equal(y.warn(),true);y.setManagement([]);assert.equal(y.warn(),true);});
test('already saved IDs are skipped without replacing existing choices or submitting duplicate writes',async()=>{
 const existing={type:'CHOICE',scope:'HEALTH',note:'keep',items:[{foodId:'mfds_dishes:1',ingredients:[]}]};
 const x=setup([existing]);
 await x.save();
 assert.equal(x.writes.length,0);
 assert.equal(x.warn(),false);
 x.setItems([{foodId:'mfds_dishes:1',ingredientIndices:[]},{foodId:'rda_10_4:2',ingredientIndices:[]}]);
 await x.save();
 assert.equal(x.writes.length,1);
 assert.equal(x.writes[0].plans[0].note,'keep');
 assert.deepEqual(x.writes[0].plans[1].items.map(item=>item.foodId),['rda_10_4:2']);
});
test('recipe handoff reads today choice only after an explicit click and keeps existing input',async()=>{
 const handoff=fs.readFileSync(path.join(__dirname,'../../main/resources/static/js/choice-recipe-import.js'),'utf8');
 let click,requests=0,updates=0;
 const input={value:'onion',after(){},dispatchEvent(){updates++;}};
 const button={addEventListener:(type,handler)=>{click=handler;}};
 vm.runInNewContext(handoff,{
  location:{search:'?choiceDate=2026-12-02'},URLSearchParams,encodeURIComponent,Event,
  document:{getElementById:()=>input,querySelector:()=>({dataset:{accountKey:'member:1'}}),
   createElement:tag=>tag==='button'?button:{setAttribute(){}}},
  fetch:async url=>{
   requests++;assert.equal(url,'/api/me/health/plans/day?date=2026-12-02');
   return {ok:true,json:async()=>({plans:[
    {type:'CHOICE',items:[{foodId:'rda_10_4:1',name:'apple, raw'},{foodId:'mfds_dishes:4',name:'stew'}]},
    {type:'SHOPPING',items:[{foodId:'rda_10_4:2',name:'carrot'}]}
   ]})};
  }
 });
 assert.equal(requests,0);
 await click();
 assert.equal(requests,1);
 assert.equal(input.value,'onion, apple');
 assert.equal(updates,1);
});
test('the same original ID can be saved for a second purpose',async()=>{
 const existing={type:'CHOICE',scope:'GENERAL',items:[{foodId:'mfds_dishes:1',ingredients:[]}]};
 const x=setup([existing]);
 await x.save();
 assert.equal(x.writes.length,1);
 assert.deepEqual(x.writes[0].plans.map(plan=>plan.scope),['GENERAL','HEALTH']);
 assert.equal(x.writes[0].plans[0].items[0].foodId,x.writes[0].plans[1].items[0].foodId);
});

test('save sends only current tab IDs while retaining previously saved other food plans',async()=>{
 const old={type:'CHOICE',scope:'GENERAL',note:'older food',items:[{foodId:'mfds_dishes:9',ingredients:[]}]};
 const x=setup([old]);
 x.setItems([{foodId:'rda_10_4:2',ingredientIndices:[]},{foodId:'mfds_dishes:1',ingredientIndices:[]}]);
 x.setScope('rda_10_4:');await x.save();
 assert.equal(x.writes.length,1);assert.equal(x.writes[0].plans[0].note,'older food');
 assert.deepEqual(x.writes[0].plans[1].items.map(item=>item.foodId),['rda_10_4:2']);
 assert.equal(x.warn(),true);
});
