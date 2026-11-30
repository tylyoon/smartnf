import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
    constructor(tag='div',text='',value) {
        this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.events={};this.name='';
        this._text=text;this._value=value;this.hidden=false;this.disabled=false;this.open=false;
        this.classList={toggle(){}};
    }
    append(...items){for(const item of items){if(item instanceof Node)this.children.push(item);else this._text+=String(item);}}
    replaceChildren(...items){this.children=[];this._text='';this._value=undefined;this.append(...items);}
    add(item){this.append(item);}
    get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
    set textContent(value){this._text=String(value);this.children=[];}
    get options(){return this.querySelectorAll('option');}
    get selectedOptions(){return this.options.filter(o=>o.value===this.value);}
    get value(){
        if(this.tagName==='SELECT'){
            if(this._value!==undefined)return this.options.some(o=>o.value===this._value)?this._value:'';
            return this.options[0]?.value||'';
        }
        return this._value??'';
    }
    set value(value){this._value=String(value);}
    get elements(){return {namedItem:name=>this.querySelector('[name='+name+']')};}
    setAttribute(key,value){this[key]=value;}
    addEventListener(type,fn){this.events[type]=fn;}
    scrollIntoView(){}
    matches(selector){
        const tag=selector.match(/^[a-z]+/i)?.[0];
        if(tag&&tag.toUpperCase()!==this.tagName)return false;
        const attribute=selector.match(/\[([^\]=]+)(?:=['"]?([^\]'"]+)['"]?)?\]/);
        if(attribute){
            const [,key,expected]=attribute;
            const actual=key.startsWith('data-')?this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]:this[key];
            if(expected!==undefined)return String(actual)===expected;
            return actual!==undefined&&actual!==false&&actual!=='';
        }
        return true;
    }
    querySelectorAll(selector){
        return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);
    }
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
const code=readFileSync(new URL('../src/main/resources/static/js/business-trade.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const formatting=readFileSync(new URL('../src/main/resources/static/js/business-format.js',import.meta.url),'utf8').replace(/^export /gm,'');
const settle=()=>new Promise(resolve=>setImmediate(resolve));

async function boot({empty=false,search='',role='ADMIN'}={}) {
    const nodes={},timers=new Map(),sent=[];
    const get=(id,tag='div')=>nodes[id]??=new Node(tag);
    get('org','select');get('perspective','select').add(new Node('option','전체','ALL'));
    get('action','select');get('trade-form','form').append(get('fields'),get('execute','button'));
    const report=get('report-form','form');
    for(const key of ['start','end','side','partner','sku']){
        const n=new Node(['side','partner','sku'].includes(key)?'select':'input');n.name=key;
        if(n.tagName==='SELECT')n.add(new Node('option','전체',key==='side'?'ALL':''));
        report.append(n);
    }
    const organizations=empty?[]:[{id:'SELLER',name:'농장',role}];
    const state={organizations,dashboard:{
        업체:[{id:'SELLER',name:'농장'},{id:'BUYER',name:'급식소'}],
        상품:[{id:'SKU1',name:'양송이',seller:'SELLER',sellerName:'농장',unit:'g',pack:1000,price:9000,active:1,min_packs:1,shipping:0,tax_note:'세금 포함',origin:'국내',allergens:'미확인',protein:3,sodium:5}],
        거래:[],변경요청:[],견적요청:[],견적:[],notifications:[],unread:0
    },fail:false};
    let seq=0;
    const ctx={
        console,Date,Intl,JSON,Map,Set,URL,URLSearchParams,Blob,accountKey:()=> 'fixture',sessionStorage:{getItem(){return null;},setItem(){}},
        location:{pathname:'/preview/business',search},crypto:{randomUUID:()=>String(++seq)},
        Option:class extends Node{constructor(title,value){super('option',title,String(value));}},
        FormData:class {constructor(form){this.items=form.querySelectorAll('[name]').filter(n=>!n.disabled).map(n=>[n.name,n.value]);} [Symbol.iterator](){return this.items[Symbol.iterator]();}values(){return this.items.map(i=>i[1]).values();}},
        document:{hidden:false,getElementById:get,createElement:tag=>new Node(tag),addEventListener(){}},
        window:{confirm:()=>true,addEventListener(){}},
        setTimeout:fn=>{timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id),
        api:async(url,payload)=>{
            sent.push({url,payload});
            const op=url.split('/').pop();
            if(op==='organizations')return structuredClone(state.organizations);
            if(op==='dashboard')return structuredClone(state.dashboard);
            if(op==='list')return {documents:[]};
            if(state.fail){state.fail=false;throw Error('연결 실패');}
            if(op==='warehouse'){
                const item={id:'WH-NEW',org:payload.org,name:payload.name,zone:payload.zone};
                state.dashboard.창고=[...(state.dashboard.창고||[]),item];return {id:item.id};
            }
            return {처리:'완료'};
        }
    };
    vm.createContext(ctx);vm.runInContext(formatting+'\n'+code,ctx);
    for(let i=0;i<8;i++)await settle();
    return {
        nodes,state,sent,
        run:code=>vm.runInContext(code,ctx),
        select:op=>{nodes.action.value=op;nodes.action.onchange();},
        poll:async()=>{const entry=[...timers][0];assert.ok(entry);timers.delete(entry[0]);await entry[1]();},
        input:(name,value)=>{const n=nodes.fields.querySelector('[name='+name+']');assert.ok(n,name);n.value=value;nodes.fields.events.input({target:n});return n;}
    };
}
test('new account shows registration without accessing an organization',async()=>{
    const h=await boot({empty:true});
    assert.equal(h.nodes.action.value,'register');
    assert.equal(h.nodes.fields.querySelector('[name=name]').required,true);
    assert.equal(h.sent.some(s=>s.url.endsWith('/dashboard')),false);
});
test('polling discovers a buyer order while supplier input remains intact',async()=>{
    const h=await boot();
    h.select('catalog');h.input('name','입력 중');
    h.state.dashboard.거래=[{id:'ORD1',name:'양송이',buyer:'BUYER',seller:'SELLER',buyerName:'급식소',sellerName:'농장',qty:2000,pack:1000,unit:'g',price:9000,shipping:0,state:'REQUESTED'}];
    h.state.dashboard.notifications=[{id:1,ref:'ORD1',message:'새 발주',isRead:0}];h.state.dashboard.unread=1;
    await h.poll();
    assert.equal(h.nodes.fields.querySelector('[name=name]').value,'입력 중');
    assert.match(h.nodes.tasks.textContent,/판매자 발주 승인/);
    assert.equal(h.nodes.unread.textContent,'1');
});
test('catalog changes update SKU choices without clearing typed pack quantity',async()=>{
    const h=await boot();
    h.select('order');h.input('packs','4');
    h.state.dashboard.상품.push({id:'SKU2',name:'급식소 상품',seller:'BUYER',active:1});
    await h.poll();
    const sku=h.nodes.fields.querySelector('[name=sku]');
    assert.ok(sku.options.some(o=>o.value==='SKU2'));
    assert.ok(!sku.options.some(o=>o.value==='SKU1'));
    assert.equal(h.nodes.fields.querySelector('[name=packs]').value,'4');
});
test('unknown mutation response retries with the same request ID',async()=>{
    const h=await boot();
    h.select('warehouse');h.input('name','냉장고');h.input('zone','냉장');
    h.state.fail=true;
    await h.nodes['trade-form'].onsubmit({preventDefault(){},currentTarget:h.nodes['trade-form']});
    await h.nodes['trade-form'].onsubmit({preventDefault(){},currentTarget:h.nodes['trade-form']});
    const requests=h.sent.filter(s=>s.url.endsWith('/warehouse'));
    assert.equal(requests.length,2);assert.equal(requests[0].payload.requestId,requests[1].payload.requestId);
});
test('renamed consumption date and Korean quantity and state formatting are used',async()=>{
    const h=await boot();
    h.select('stock');
    assert.match(h.nodes.fields.textContent,/소비기한/);
    assert.equal(h.run("packaging({qty:2000,pack:1000,unit:'g'})"),'2,000 g · 2포장 × 1,000 g');
    assert.equal(h.run("value('state','SHIPPED')"),'출고 완료');
    assert.equal(h.run("value('shipping',0)"),'0원');
});

test('stock shortcut opens the form without submitting and hides purchase prices',async()=>{
    const h=await boot({search:'?action=stock'});
    assert.equal(h.nodes.action.value,'stock');h.input('sku','SKU1');h.input('qty','2000');
    assert.equal(h.nodes['price-panel'].hidden,true);
    assert.doesNotMatch(h.nodes['action-help'].textContent,/원|배송비|견적가/);
    assert.match(h.nodes['action-help'].textContent,/1포장 = 1,000 g/);
    assert.match(h.nodes.fields.textContent,/입고 수량 2,000 g · 2포장 분량/);
    assert.match(h.nodes.fields.textContent,/등록된 창고가 없습니다/);
    assert.equal(h.nodes.execute.disabled,true);
    assert.equal(h.sent.some(r=>r.url.endsWith('/stock')||r.url.endsWith('/warehouse')),false);
});

test('creating a warehouse resumes the same stock draft and polling preserves it',async()=>{
    const h=await boot();h.select('stock');h.input('sku','SKU1');h.input('producerLot','TEST-LOT');h.input('expires','2090-12-31');h.input('qty','2000');
    h.nodes.fields.querySelector('[data-stock-guide]').querySelector('button').onclick();
    assert.equal(h.nodes.action.value,'warehouse');assert.equal(h.nodes.execute.disabled,false);
    h.input('name','새 창고');h.input('zone','냉장');
    await h.nodes['trade-form'].onsubmit({preventDefault(){},currentTarget:h.nodes['trade-form']});
    assert.equal(h.nodes.action.value,'stock');
    for(const [key,value]of Object.entries({sku:'SKU1',producerLot:'TEST-LOT',expires:'2090-12-31',qty:'2000',place:'WH-NEW'}))assert.equal(h.nodes.fields.querySelector('[name='+key+']').value,value);
    assert.equal(h.nodes.execute.disabled,false);assert.match(h.nodes.message.textContent,/창고를 등록했습니다/);
    await h.poll();assert.equal(h.nodes.fields.querySelector('[name=qty]').value,'2000');assert.equal(h.nodes.fields.querySelector('[name=place]').value,'WH-NEW');
    assert.equal(h.sent.filter(r=>r.url.endsWith('/warehouse')).length,1);assert.equal(h.sent.filter(r=>r.url.endsWith('/stock')).length,0);
});

test('warehouse failure preserves both drafts and reuses its request ID on retry',async()=>{
    const h=await boot();h.select('stock');h.input('producerLot','KEEP');h.input('qty','1500');
    h.nodes.fields.querySelector('[data-stock-guide]').querySelector('button').onclick();h.input('name','냉장고');h.input('zone','냉장');h.state.fail=true;
    const event={preventDefault(){},currentTarget:h.nodes['trade-form']};await h.nodes['trade-form'].onsubmit(event);
    assert.equal(h.nodes.action.value,'warehouse');assert.equal(h.nodes.fields.querySelector('[name=name]').value,'냉장고');
    await h.nodes['trade-form'].onsubmit(event);assert.equal(h.nodes.action.value,'stock');assert.equal(h.nodes.fields.querySelector('[name=producerLot]').value,'KEEP');
    const writes=h.sent.filter(r=>r.url.endsWith('/warehouse'));assert.equal(writes[0].payload.requestId,writes[1].payload.requestId);assert.equal(h.state.dashboard.창고.length,1);
});

test('cancelling warehouse setup restores the stock draft without a write',async()=>{
    const h=await boot();h.select('stock');h.input('producerLot','KEEP');h.input('qty','300');
    h.nodes.fields.querySelector('[data-stock-guide]').querySelector('button').onclick();h.input('name','취소할 이름');
    h.run('busy=true');h.nodes.fields.querySelector('button').onclick();assert.equal(h.nodes.action.value,'warehouse');h.run('busy=false');
    h.nodes.fields.querySelector('button').onclick();assert.equal(h.nodes.action.value,'stock');assert.equal(h.nodes.fields.querySelector('[name=qty]').value,'300');
    assert.equal(h.nodes.execute.disabled,true);assert.equal(h.sent.some(r=>r.url.endsWith('/warehouse')),false);
});

test('changing organization clears the suspended stock draft',async()=>{
    const h=await boot();h.state.organizations.push({id:'OTHER',name:'다른 업체',role:'ADMIN'});await h.poll();
    h.select('stock');h.input('producerLot','PRIVATE-LOT');h.nodes.fields.querySelector('[data-stock-guide]').querySelector('button').onclick();
    h.nodes.org.value='OTHER';await h.nodes.org.onchange();assert.equal(h.run('stockDraft'),null);
    h.select('stock');assert.equal(h.nodes.fields.querySelector('[name=producerLot]').value,'');
});

test('stock shortcut respects roles and a URL cannot execute another action',async()=>{
    const finance=await boot({role:'FINANCE',search:'?action=stock'});assert.notEqual(finance.nodes.action.value,'stock');
    const other=await boot({search:'?action=deleteOrg'});assert.notEqual(other.nodes.action.value,'deleteOrg');
    assert.equal(other.sent.some(r=>r.url.endsWith('/deleteOrg')),false);
});

test('mock-paid and received orders do not offer a new PG checkout',async()=>{
    const h=await boot();
    h.state.dashboard.거래=['PAID','PARTIAL','RECEIVED'].map((state,i)=>({id:'MOCK'+i,name:'모의 결제 상품',buyer:'SELLER',seller:'BUYER',buyerName:'농장',sellerName:'공급자',qty:2000,received:state==='PAID'?0:1000,pack:1000,unit:'g',price:9000,shipping:0,state,pg_state:null}));
    await h.poll();
    assert.equal(h.nodes.tasks.querySelectorAll('a').length,0);
    assert.match(h.nodes.tasks.textContent,/결제 방식 · 모의 결제/);
    assert.match(h.nodes.tasks.textContent,/승인 명세서 대조/);
});

test('approved unpaid checkout and existing PG management remain available',async()=>{
    const h=await boot();
    const base={name:'테스트 주문',buyer:'SELLER',seller:'BUYER',buyerName:'농장',sellerName:'공급자',qty:1000,received:0,pack:1000,unit:'g',price:9000,shipping:0};
    h.state.dashboard.거래=[{...base,id:'UNPAID',state:'APPROVED',pg_state:null},{...base,id:'PENDING',state:'PAYMENT_PENDING',pg_state:'PREPARED'},{...base,id:'PGPAID',state:'PAID',pg_state:'PAID'},{...base,id:'TRANSIT',state:'SHIPPED',pg_state:'PAID'}];
    await h.poll();
    const links=h.nodes.tasks.querySelectorAll('a');
    assert.equal(links.filter(a=>a.textContent==='PG 테스트 결제').length,1);
    assert.equal(links.filter(a=>a.textContent==='PG 결제·환불 관리').length,3);
    assert.ok(links.find(a=>a.href.includes('order=UNPAID')));
    h.state.organizations[0].role='FINANCE';await h.poll();
    assert.equal(h.nodes.tasks.querySelectorAll('a').length,4);
    h.state.organizations[0].role='STORE';await h.poll();
    assert.equal(h.nodes.tasks.querySelectorAll('a').length,0);
});

test('released PG attempts allow retry or mock payment without a PG label',async()=>{
    const h=await boot();
    const base={name:'준비 해제 상품',buyer:'SELLER',seller:'BUYER',buyerName:'농장',sellerName:'공급자',qty:1000,received:0,pack:1000,unit:'g',price:9000,shipping:0};
    h.state.dashboard.거래=[{...base,id:'RETRY',state:'APPROVED',pg_state:'RELEASED'},{...base,id:'MOCK',state:'PAID',pg_state:'FAILED'}];
    await h.poll();
    assert.equal(h.nodes.tasks.querySelectorAll('a').length,1);
    assert.equal(h.nodes.tasks.querySelector('a').textContent,'PG 테스트 결제');
    assert.match(h.nodes.tasks.textContent,/발주 취소·예약 해제/);
    assert.ok(!h.nodes.tasks.textContent.includes('PG 테스트 · 결제 완료'));
    h.state.dashboard.변경요청=[{id:'C1',ord:'RETRY',state:'OPEN'}];await h.poll();
    assert.equal(h.nodes.tasks.querySelectorAll('a').length,0);
});

test('released grouped checkout keeps its grouped route and removes the mock-payment bypass',async()=>{
    const h=await boot();
    h.run(`data['거래']=[{id:'GROUPED',name:'감자',buyer:'SELLER',seller:'BUYER',state:'APPROVED',qty:1000,pack:1000,unit:'g',price:9000,shipping:0,checkout_funding:{captured:0,pending:false}}];renderTasks();`);
    assert.doesNotMatch(h.nodes.tasks.textContent,/모의 결제·재고 예약/);
    const link=h.nodes.tasks.querySelector('a');assert.match(link.href,/mode=combined/);
    assert.equal(h.run(`eligibleOrders('pay').length`),0);
});

test('quote price and total are prominent and replaced quotes cannot be selected',async()=>{
    const h=await boot();
    h.state.dashboard.상품.push({id:'PEPPER',name:'후추 100g 병',seller:'BUYER',active:1,pack:100,unit:'g',price:3000,shipping:0,min_packs:1});
    h.state.dashboard.견적=[
        {id:'Q1',name:'후추',buyer:'SELLER',seller:'BUYER',sku:'PEPPER',price:3000,quoteState:'SUPERSEDED',until_day:'2090-01-01'},
        {id:'Q2',name:'후추',buyer:'SELLER',seller:'BUYER',sku:'PEPPER',price:2800,quoteState:'ACTIVE',version:2,until_day:'2090-01-01'}
    ];
    await h.poll();h.select('order');
    const sku=h.input('sku','PEPPER');
    h.nodes.fields.events.change({target:sku});
    h.input('quote','Q2');h.input('packs','2');
    assert.match(h.nodes['price-panel'].textContent,/포장당 견적가2,800원/);
    assert.match(h.nodes['price-panel'].textContent,/총 결제금액5,600원/);
    assert.equal(h.nodes.fields.querySelector('[name=quote]').options.some(o=>o.value==='Q1'),false);
    h.select('rfq');assert.match(h.nodes.fields.textContent,/식재료명/);
});

test('shipment selection displays product quantity and order number together',async()=>{
    const h=await boot();
    h.state.dashboard.출고=[{id:'OUT1',ord:'ORD1',name:'후추 100g 병',unit:'g',qty:200,received:0}];
    await h.poll();h.select('receive');
    assert.match(h.nodes.fields.textContent,/출고 내역 선택/);
    assert.match(h.nodes.fields.querySelector('[name=shipment]').textContent,/후추 100g 병 · 200 g · 미검수 200 g · OUT1 · 주문 ORD1/);
});

test('revised quote preview uses the entered price and requested pack quantity',async()=>{
    const h=await boot();
    h.state.dashboard.견적요청=[{id:'RFQ1',name:'양송이',buyer:'BUYER',seller:'SELLER',qty:2000,state:'OPEN'}];
    h.state.dashboard.견적=[{id:'Q1',buyer:'BUYER',seller:'SELLER',sku:'SKU1',price:3000,quoteState:'ACTIVE',version:1,until_day:'2090-01-01',rfq:'RFQ1'}];
    await h.poll();h.select('reviseQuote');
    h.input('quote','Q1');h.input('price','2800');
    assert.match(h.nodes['price-panel'].textContent,/포장당 견적가2,800원/);
    assert.match(h.nodes['price-panel'].textContent,/총 결제금액5,600원/);
});

const paymentCode=readFileSync(new URL('../src/main/resources/static/js/business-payment.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
async function paymentBoot({configured=true,search='?order=ORD1&org=BUYER'}={}) {
    const nodes={},calls=[],events={},sdkRequests=[],amounts=[],histories=[];
    const get=id=>nodes[id]??=new Node(id==='back'?'a':'button');
    for(const id of ['pg-pay','pg-sync','pg-release','pg-cancel','pg-refund'])get(id).disabled=true;
    const payment={order:'ORD1',orderId:'PAY1',org:'BUYER',customerKey:'random-customer',name:'후추 100g 병',
        price:3000,qty:200,pack:100,unit:'g',amount:6000,shipping:0,refunded:0,state:'PREPARED',orderState:'PAYMENT_PENDING',captured:false};
    const ctx={
        URLSearchParams,Intl,Date,console,
        location:{search,pathname:'/preview/business/payment',origin:'http://localhost:8080'},
        history:{replaceState:(...args)=>histories.push(args)},
        document:{getElementById:get,createElement:tag=>new Node(tag)},
        window:{confirm:()=>true,TossPayments:client=>({widgets:customer=>({
            setAmount:async amount=>amounts.push(amount),
            renderPaymentWindow:async()=>({on:(event,fn)=>events[event]=fn,destroy(){}}),
            requestPayment:async body=>sdkRequests.push(body)
        })})},
        api:async(url,body)=>{
            calls.push({url,body});
            if(url.endsWith('/config'))return {configured,clientKey:'test_gck_fixture',message:'PG 테스트 키 설정 필요'};
            if(url.endsWith('/status'))return {error:'준비 기록 없음'};
            if(url.endsWith('/confirm'))return {...payment,state:'PAID',captured:true,orderState:'PAID'};
            return payment;
        }
    };
    vm.createContext(ctx);vm.runInContext(formatting+'\n'+paymentCode,ctx);
    for(let i=0;i<8;i++)await settle();
    return {nodes,calls,events,sdkRequests,amounts,histories};
}
test('PG checkout uses server amount and supported SDK redirect methods',async()=>{
    const h=await paymentBoot();
    assert.equal(h.nodes['pg-pay'].disabled,false);
    await h.nodes['pg-pay'].onclick();
    assert.equal(h.amounts[0].value,6000);
    await h.events.paymentRequest({paymentMethod:{method:'CARD'}});
    assert.equal(h.sdkRequests[0].orderId,'PAY1');
    assert.match(h.sdkRequests[0].successUrl,/result=success/);
    assert.equal(h.nodes['pg-pay'].disabled,true);
    h.events.cancel();
    assert.equal(h.nodes['pg-pay'].disabled,false);
});
test('PG callback calls server confirmation and removes query payment identifier',async()=>{
    const h=await paymentBoot({search:'?order=ORD1&org=BUYER&orderId=PAY1&paymentKey=test-key&amount=6000'});
    const confirmation=h.calls.find(c=>c.url.endsWith('/confirm'));
    assert.equal(confirmation.body.amount,'6000');
    assert.equal(confirmation.body.paymentKey,'test-key');
    assert.ok(!h.histories[0][2].includes('paymentKey'));
    assert.match(h.nodes['pg-status'].textContent,/PG 테스트 결제 완료/);
});
test('missing PG configuration is visible and creates no reservation',async()=>{
    const h=await paymentBoot({configured:false});
    assert.match(h.nodes['pg-status'].textContent,/키 설정 필요/);
    assert.equal(h.calls.some(c=>c.url.endsWith('/prepare')),false);
    assert.equal(h.nodes['pg-pay'].disabled,true);
});

test('catalog starts with core fields while unknown disclosures stay optional under additional information',async()=>{
 const h=await boot();h.select('catalog');const extra=h.nodes.fields.querySelector('details');assert.ok(extra);assert.equal(extra.open,false);
 for(const key of ['name','unit','pack','price','shipping'])assert.equal(h.nodes.fields.querySelector('[name='+key+']').required,true,key);
 for(const key of ['origin','allergens','protein','sodium']){assert.equal(extra.querySelector('[name='+key+']').required,false,key);assert.equal(extra.querySelector('[name='+key+']').value,'');}
 assert.match(h.nodes['action-help'].textContent,/미확인/);
});
test('switching from a known product to unknown nutrients clears old values rather than carrying them across',async()=>{
 const h=await boot();h.state.dashboard.상품.push({...h.state.dashboard.상품[0],id:'SKU2',name:'두부 300g',protein:null,sodium:null});await h.run('refresh(true)');h.select('catalogEdit');const select=h.nodes.fields.querySelector('[name=sku]');
 select.value='SKU1';h.nodes.fields.events.change({target:select});assert.equal(h.nodes.fields.querySelector('[name=protein]').value,'3');select.value='SKU2';h.nodes.fields.events.change({target:select});assert.equal(h.nodes.fields.querySelector('[name=protein]').value,'');assert.equal(h.nodes.fields.querySelector('[name=sodium]').value,'');
});
