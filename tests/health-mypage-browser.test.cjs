// Chromium tests use Spring-rendered pages and an isolated, in-memory account.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(process.env.SMARTNF_TEST_PLAYWRIGHT || 'playwright');

const project = path.resolve(__dirname, '..');
const fixture = path.join(project, 'build/verification-health-mypage');
const assets = path.join(project, 'src/main/resources/static');
const records = [];
const fields = {conditions:{kind:'checkbox'}, height:{kind:'number',label:'키 (cm)',min:50,max:260,scale:1},
    weight:{kind:'number',label:'현재 체중 (kg)',min:1,max:400,scale:1}};
let browser, server, origin;
let consent, profile, care;
const reset = () => {
    consent = {agreed:true,eventId:5,version:'fixture'};
    profile = null;care = null;records.length=0;
};

function management() {
    const current = fs.readFileSync(path.join(fixture,'management.html'),'utf8');
    if (!profile) return consent.agreed?current.replace('data-agreed="false"', 'data-agreed="true" data-consent-event="5"'):current;
    const inputs = Object.entries(profile.fields).flatMap(([name,values]) => values.map(value =>
        '<input type="hidden" name="'+name+'" value="'+value+'" data-db-field data-kind="'+fields[name].kind+'">')).join('');
    return current.replace(/<section id="health-db-bootstrap"[^>]*>/, '<section id="health-db-bootstrap" hidden data-profile-id="'+
        profile.id+'" data-agreed="true" data-consent-event="5">'+inputs);
}

before(async () => {
    reset();
    server = http.createServer(async (request,response) => {
        const url = new URL(request.url,'http://127.0.0.1');
        const uri = url.pathname;
        if (uri.startsWith('/api/')) {
            const json = (value, code=200) => {response.writeHead(code,{'content-type':'application/json;charset=utf-8'});response.end(JSON.stringify(value));};
            const endpoint = uri.replace('/api/me/health','');
            if (request.method==='POST') {
                const chunks = [];
                for await(const chunk of request) chunks.push(chunk);
                const input = JSON.parse(Buffer.concat(chunks));
                records.push({endpoint,input});
                if (endpoint==='/consent') {
                    consent={...consent,agreed:true,eventId:5};
                    return json(consent);
                }
                if (endpoint==='/profiles') {
                    profile={id:6,savedAt:'2026-12-01T00:15:00Z',fields:input.fields};
                    return json(profile);
                }
                if (endpoint==='/care') {
                    care={id:9,items:input.items,profileId:input.profileId,needsReview:false};
                    return json(care);
                }
            }
            if(endpoint==='/consent') return json(consent);
            if(endpoint==='/profile') return json({profile});
            if(endpoint==='/catalog') return json({fields});
            if(endpoint==='/history') return json(profile?[{id:profile.id,savedAt:profile.savedAt}]:[]);
            if(endpoint==='/profiles/6') return json(profile);
            if(endpoint==='/care') return json({care});
            if(endpoint==='/food-conditions') return json({revision:0,conditions:null});
            if(endpoint==='/layout') return json({revision:0,widgets:[]});
            return json([]);
        }
        if (uri.startsWith('/js/')||uri.startsWith('/css/')||uri.startsWith('/images/')) {
            const file = path.join(assets,uri);
            if (!file.startsWith(assets+path.sep)||!fs.existsSync(file)) return response.writeHead(404).end();
            const mime={'.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'}[path.extname(file)];
            response.setHeader('content-type', (mime||'application/octet-stream')+';charset=utf-8');
            return fs.createReadStream(file).pipe(response);
        }
        if (uri==='/preview/health') {
            response.setHeader('content-type','text/html;charset=utf-8');
            return response.end(fs.readFileSync(path.join(fixture,'home.html')));
        }
        if (uri==='/preview/health/info' && url.searchParams.has('guest')) {
            response.setHeader('content-type','text/html;charset=utf-8');
            return response.end(fs.readFileSync(path.join(fixture,'guest.html')));
        }
        if (uri==='/preview/health/info') {
            return response.writeHead(302,{'location':'/mypage/health/manage'}).end();
        }
        if (uri==='/mypage/health/manage') {
            response.setHeader('content-type','text/html;charset=utf-8');
            return response.end(management());
        }
        if (uri.startsWith('/mypage/health')) {
            response.setHeader('content-type','text/html;charset=utf-8');
            return response.end(fs.readFileSync(path.join(fixture,'editor.html')));
        }
        return response.writeHead(404).end();
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    origin = 'http://127.0.0.1:'+server.address().port;
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
        headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 });

after(async ()=>{
    await browser?.close();
    server?.closeAllConnections();
    if(server)await new Promise(resolve=>server.close(resolve));
});

test('mobile MyPage supports health editing, saved comparison and care selection', async () => {
    reset();
    consent = {...consent,agreed:false,eventId:null};
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.goto(origin+'/preview/health/info');
        await page.waitForURL('**/mypage/health/manage');
        const currentMenu = page.locator('.smart-personal-nav [data-smart-page="health-management"]');
        assert.equal(await currentMenu.getAttribute('aria-current'),'page');
        assert.equal(await page.locator('#health-state-form').count(),0);
        assert.equal(await page.locator('[data-hi-tab="results"]').getAttribute('aria-pressed'),'true');
        await page.getByRole('link',{name:'내 건강정보 입력',exact:true}).click();
        await page.waitForURL('**/mypage/health/edit');
        await page.getByText('안내를 확인하고 건강정보 저장에 동의합니다.',{exact:true}).click();
        await page.getByRole('button',{name:'동의하고 건강정보 열기'}).click();

        const form = page.locator('.mh-edit');
        await form.waitFor();
        await form.locator('[name="weight"]').fill('72');
        await form.locator('[name="height"]').fill('175');
        await form.getByText('고혈압',{exact:true}).click();
        assert.equal(await form.getByRole('checkbox',{name:'고혈압'}).isChecked(),true);
        await form.getByText('입력 내용을 확인했으며 나의 계정에 저장합니다.',{exact:true}).click();
        await form.getByRole('button',{name:'건강정보 저장',exact:true}).click();
        await page.waitForURL('**/mypage/health');
        await page.getByText('✓ 건강정보 저장 완료',{exact:true}).waitFor();
        assert.equal(await page.locator('.mh-snapshot dd').getByText('72',{exact:true}).count(),1);
        assert.equal(await page.getByRole('link',{name:'건강관리 보기',exact:true}).getAttribute('href'),'/mypage/health/manage');
        assert.deepEqual(records.filter(x=>x.endpoint==='/profiles').at(-1).input.fields.weight,['72']);

        await page.getByRole('button',{name:'저장 이력',exact:true}).click();
        await page.getByRole('button',{name:/저장본 #6/}).click();
        await page.getByRole('heading',{name:'과거 저장본',exact:true}).waitFor();
        await page.getByRole('button',{name:'최신 건강정보',exact:true}).click();
        await page.getByRole('link',{name:'건강관리 보기',exact:true}).click();
        await page.waitForURL('**/mypage/health/manage');
        await page.locator('#sl-context').filter({hasText:/MyPage 저장 정보 ·/}).waitFor();
        assert.match(await page.locator('#sl-grid article').first().innerText(),/23\.5/);
        assert.equal(await page.locator('#health-state-form').count(),0);
        const beforeCare = records.length;
        await page.goto(origin+'/preview/health/info#guide');
        await page.waitForURL('**/mypage/health/manage#guide');
        await page.locator('[data-hi-panel="guide"]').waitFor();
        await page.getByRole('button',{name:'실천할 관리 항목',exact:true}).click();
        await page.locator('#hg-options label').first().click();
        await page.getByRole('button',{name:'관리 항목 저장',exact:true}).click();
        await page.getByText('✓ 관리 항목 1개 저장 완료',{exact:true}).waitFor();
        assert.deepEqual(records.slice(beforeCare).map(x=>x.endpoint),['/care']);
        assert.equal(records.at(-1).input.profileId,6);
        assert.deepEqual(errors,[]);
    }finally{await page.close();}
});

test('the public preview still supports example input and browser-only comparison',async()=>{
    const page=await browser.newPage();
    try{
        await page.goto(origin+'/preview/health/info?guest');
        assert.equal(await page.locator('#health-db-bootstrap').count(),0);
        await page.getByRole('button',{name:'가상 예시 채우기'}).click();
        assert.equal(await page.locator('#health-state-form [name="weight"]').inputValue(),'69');
        await page.getByRole('button',{name:/내 상태 비교하기/}).click();
        await page.locator('[data-hi-panel="results"]').waitFor();
    }finally{await page.close();}
});


test('healthcare home presents three working links in a desktop row and mobile column', async () => {
    const routes = ['/preview/health/foods', '/preview/health/recommendations', '/preview/health/diet'];
    for (const width of [1157, 390]) {
        const page = await browser.newPage({viewport:{width,height:839}});
        try {
            for (const route of routes)
                await page.route(origin+route, response => response.fulfill({status:200,body:route}));
            await page.goto(origin+'/preview/health');
            const main = page.locator('main');
            assert.equal(await main.locator('.personal-journey').count(),0);
            const links = main.getByRole('navigation',{name:'건강 식생활 서비스'}).getByRole('link');
            assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href'))),routes);
            const boxes = await Promise.all((await links.all()).map(link=>link.boundingBox()));
            if (width > 800) {
                assert.ok(boxes.every(box=>box.y===boxes[0].y && box.height===boxes[0].height));
                assert.ok(boxes[0].x<boxes[1].x && boxes[1].x<boxes[2].x);
            } else {
                assert.ok(boxes.every(box=>box.x===boxes[0].x && box.width===boxes[0].width));
                assert.ok(boxes[0].y<boxes[1].y && boxes[1].y<boxes[2].y);
            }
            assert.ok(boxes.every(box=>box.x>=0 && box.x+box.width<=width));
            await links.first().focus();
            assert.equal(await links.first().evaluate(node=>getComputedStyle(node).outlineStyle),'solid');
            for (const [index, route] of routes.entries()) {
                await links.nth(index).click();
                await page.waitForURL(origin+route);
                await page.goBack();
            }
        } finally {
            await page.close();
        }
    }
});
