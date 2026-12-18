const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require(process.env.SMARTNF_TEST_JSDOM || 'jsdom');
const js = path.resolve(__dirname, '../src/main/resources/static/js');
const source = name => fs.readFileSync(path.join(js,name), 'utf8');
const fixture = name => fs.readFileSync(path.join(__dirname,'../build/verification307',name),'utf8');
const dom = (html,url) => new JSDOM(html,{url:'https://smartnf.example.test'+url, runScripts:'outside-only',pretendToBeVisual:true});
async function awaitNode(get, message) {
    for (let i=0; i<60;i++) {
        const node=get();
        if (node) return node;
        await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail(message);
}
const button = (document,name) => [...document.querySelectorAll('button')].find(node=>node.textContent.trim()===name);

test('real personal MyPage renders historical criteria separately from the planned meal amounts', async () => {
    const window=dom('<div id="personal-mypage-root"></div>','/mypage/plans?date=2026-11-22&meal=lunch').window;
    try {
        const input={meal:'lunch',dishes:[],criteria:{
            version:'SmartNF-period-20261111-v3',energy:2000,sodium:1800,targetSource:'personal',
            excluded:['땅콩'],personal:{protein:95},general:true,sex:'female',ageBand:'30-49'
        }};
        const plan={type:'CHOICE',scope:'GENERAL',items:[],note:'달걀찜',simulation:{input,
            dishes:[{name:'달걀찜',servings:2.5,ingredients:[]}],nutrients:{energy:900},coverage:{energy:1},aiCoverage:{energy:0},total:1,
            criteriaEvidence:[{id:'KDRI2025',name:'2025 한국인 영양소 섭취기준',checkedOn:'2026-11-11'}]}};
        window.SmartNFHealthAPI={request:async url=>{
            if (url==='/layout') return {revision:1,widgets:['plans']};
            if (url==='/plans/consent') return {agreed:true,eventId:2};
            if (url==='/consent') return {agreed:false,eventId:null};
            if (url.startsWith('/plans/day')) return {date:'2026-11-22',revision:1,plans:[plan]};
            return [];
        }};
        window.SmartNFActionConfirm=Object.assign(async()=>true,{cancel(){}});
        window.eval(source('personal-mypage.js').replaceAll(
            'import("/js/shopping-calendar.js?v=storage220")',
            'Promise.resolve({mergeShoppingCounts: async rows => rows})'));
        const panel=await awaitNode(()=>window.document.querySelector('.plan-saved-criteria'),'Saved criteria did not render');
        assert.match(panel.textContent,/열량 2000kcal/);
        assert.match(panel.textContent,/땅콩/);
        assert.match(panel.textContent,/원문 확인일 2026-11-11/);
        assert.match(panel.closest('.plan-simulation').textContent,/달걀찜 · 2.5인분/);
    } finally { window.close(); }
});

test('layout suggestion explicitly sends only the new request and saves after review', async () => {
    const window=dom('<div id="personal-mypage-root"></div>','/mypage').window;
    const calls=[];
    try {
        window.SmartNFHealthAPI={request:async (url,body)=>{
            if (body) calls.push({url,body:JSON.parse(JSON.stringify(body))});
            if (url==='/layout/suggest') return {mode:'GEMINI',explanation:'구성 제안입니다.',widgets:['plans','weight']};
            if (url==='/layout' && body) return {revision:5,widgets:body.widgets};
            if (url==='/layout') return {revision:4,widgets:['privacy']};
            if (url==='/consent') return {agreed:false,eventId:null};
            return [];
        }};
        window.eval(source('personal-mypage.js'));
        const open=await awaitNode(()=>{
            const control=button(window.document,'내 화면 구성하기');
            return control && !control.disabled && control;
        },'Layout editor not available');
        open.click();
        const prompt=await awaitNode(()=>window.document.querySelector('#mypage-request'),'Layout prompt not available');
        const change=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
        change.call(prompt,'식단 계획과 체중 카드');
        prompt.dispatchEvent(new window.Event('input',{bubbles:true}));
        const checkbox=await awaitNode(()=>window.document.querySelector('.pm-external-option input'),'External option not available');
        assert.equal(checkbox.checked,false);
        assert.equal(checkbox.labels[0].textContent.trim(),'이번 구성 제안에 Gemini 사용');
        assert.match(window.document.getElementById(checkbox.getAttribute('aria-describedby')).textContent,/카드 목록을 Gemini에 보냅니다/);
        assert([...window.document.querySelectorAll('.pm-options input')].every(node=>node.labels.length===1 && node.nextElementSibling?.tagName==='SPAN'));
        checkbox.labels[0].click();
        const send=await awaitNode(()=>{
            const control=button(window.document,'Gemini 구성 제안받기');
            return control && !control.disabled && control;
        },'Gemini request button did not enable');
        send.click();
        const save=await awaitNode(()=>{
            const control=button(window.document,'확인한 구성 저장');
            return control && !control.disabled && control;
        },'Preview did not enable explicit saving');
        assert.deepEqual(calls,[{url:'/layout/suggest',body:{text:'식단 계획과 체중 카드',allowExternal:true}}]);
        assert.deepEqual([...window.document.querySelectorAll('.pm-options input:checked')].map(node=>node.labels[0].textContent.trim()),
            ['체중·목표','장보기·외식 계획']);
        assert.match(window.document.querySelector('.pm-status').textContent,/제안한 카드.*장보기·외식 계획/);
        save.click();
        await awaitNode(()=>calls.length===2,'Save was not requested');
        assert.deepEqual(calls[1],{url:'/layout',body:{expectedRevision:4,widgets:['plans','weight']}});
    } finally { window.close(); }
});

test('real account and period views expose labelled controls and keep selected date on service links',()=>{
    const feedback=dom(fixture('feedback.html'),'/mypage/feedback').window;
    try {
        assert.equal(feedback.document.querySelector('input[name=from]').labels[0].textContent.trim(),'시작일');
        assert.equal(feedback.document.querySelector('input[name=to]').value,'2026-11-22');
        assert.equal(feedback.document.querySelector('a[href^="/mypage/daily?date"]').getAttribute('href'),'/mypage/daily?date=2026-11-22');
        assert.equal(feedback.document.querySelector('a.feedback-link[href^="/mypage/plans?date"]').textContent.trim(),'2026-11-22 식단 계획 보기 →');
        assert.equal(feedback.document.querySelector('meta[name=viewport]').content,'width=device-width, initial-scale=1');
    } finally { feedback.close(); }
    const account=dom(fixture('account.html'),'/mypage/account').window;
    try {
        const code=account.document.querySelector('input[name=code]');
        assert.equal(code.getAttribute('autocomplete'),'one-time-code');
        assert.equal(code.labels.length,1);
        assert.equal(button(account.document,'이메일 확인').form.method,'post');
    } finally { account.close(); }
});

test('sale comparisons explain missing prices and survey evidence stays separate',async()=>{
    const window=dom(`<input id="purchase-name" value="감자"><input id="purchase-needed" value="500">
      <input id="purchase-unit" value="g"><div id="purchase-seller-links"></div>
      <p id="price-reference-status"></p><div id="price-reference-results"></div>`,'/preview/recipes/offers').window;
    try {
        window.setReference=()=>{};
        window.element=(tag,text,cls)=>{const n=window.document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
        window.api=async()=>({searchName:'감자',market:[],sourceErrors:['CHAMPRICE'],references:[{
            provider:'KAMIS',name:'감자',surveyDate:'2026-11-20',surveyAmount:100,unit:'g',
            estimated:null,sourceUrl:'https://example.test/data'
        }]});
        window.eval(source('seller-directory.js'));
        window.eval(source('price-reference.js').replace(/^import .*;\n/gm,'').replace(/^export /gm,'')+
            '\nwindow.refreshReference307=refreshReference;');
        await window.refreshReference307();
        const root=window.document.getElementById('price-reference-results');
        assert.match(root.textContent,/조사일 2026-11-20/);
        assert.match(root.textContent,/필요량 비용 자료 없음/);
        assert.match(root.textContent,/참가격 판매점 조사 · 자료 읽기 실패/);
        assert.match(root.textContent,/정기 판매자료가 없습니다/);
        assert.doesNotMatch(root.textContent,/0원/);
    } finally { window.close(); }
});

test('photo state labels distinguish pending review, rate limit, and unknown data',()=>{
    const window=dom('', '/mypage/recipes').window;
    try {
        window.eval(source('photo-status.js'));
        const status=state=>window.SmartNFPhotoStatus({headers:{get:()=>state}});
        assert.equal(status('REVIEW'),'후보 사진 검토 대기');
        assert.equal(status('DAILY_LIMIT'),'사진 검색 한도 · 재시도 대기');
        assert.equal(status('constructor'),'승인된 참고 사진 없음');
    } finally { window.close(); }
});

test('save verification detects a changed goal even when portion and food are unchanged',async()=>{
    const {verifySavedDay}=await import(pathToFileURL(path.join(js,'period-operations.js')));
    const input={meal:'lunch',dishes:[],criteria:{version:'v',saveNotice:'n',general:false,special:false,
        lowerSodium:false,fiber:false,energy:2000,sodium:null,ageBand:'',sex:'',targetSource:'personal',excluded:[],personal:{}}};
    const request={date:'2026-11-22',plans:[{simulation:input}]};
    const match={date:request.date,plans:[{simulation:{input:structuredClone(input)}}]};
    assert.doesNotThrow(()=>verifySavedDay(match,request));
    match.plans[0].simulation.input.criteria.energy=1800;
    assert.throws(()=>verifySavedDay(match,request),/기준을 확인하지/);
});
