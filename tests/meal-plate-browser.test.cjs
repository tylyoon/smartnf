// Run on Chromium against the real simulator scripts and a local fixture API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.SMARTNF_TEST_PLAYWRIGHT || 'playwright');

const resources = path.resolve(__dirname, '../src/main/resources');
const view = fs.readFileSync(path.join(resources, 'templates/preview/recipes/simulator.html'), 'utf8')
    .replace(/<header th:replace="[^"]+"><\/header>/, '<header data-account-key="member:15">SmartNF</header>')
    .replace('name="_csrf" th:content="${_csrf.token}"', 'name="_csrf" content="fixture"')
    .replace('name="_csrf_header" th:content="${_csrf.headerName}"', 'name="_csrf_header" content="X-CSRF-TOKEN"');
const foods = [
    ['rda_10_4:A013000A039a', '멥쌀, 백미, 밥'],
    ['rda_10_4:J0030000009b', '달걀, 삶은것']
];
const rice = foods[0][0], egg = foods[1][0];
const menu = (name, foodId, servings) => ({
    name, servings, minutes: 25, ingredients: [name + ' 100g'], steps: ['익힌다.'],
    portions: [{ name: foods.find(food => food[0] === foodId)[1], text: name + ' 100g', foodId, grams: 100, matchStatus: 'confirmed' }]
});

test('mobile meal card retains servings and save receipt opens the exact breakfast', async () => {
    const errors = [];
    const requests = [];
    const staticRoot = path.join(resources, 'static');
    const tsv = foods.map(([id, name]) => [id, name, 'fixture', '자료', '100g', '기타', 110, 8, 15, 4, 3, 1, 2, 1].join('\t')).join('\n');
    const savedDays = new Map();
    let refusal = true;
    const server = http.createServer(async (request, response) => {
        const url = new URL(request.url, 'http://127.0.0.1');
        if (url.pathname === '/preview/recipes/simulator' || url.pathname === '/mypage/plans') {
            response.setHeader('content-type', 'text/html; charset=utf-8');
            return response.end(url.pathname === '/mypage/plans' ? '<h1>MyPage</h1>' : view);
        }
        if (url.pathname.endsWith('meal-references.tsv')) {
            response.setHeader('content-type', 'text/tab-separated-values; charset=utf-8');
            return response.end(tsv);
        }
        if (url.pathname === '/api/recipes/commons-photo') return response.writeHead(204).end();
        if (url.pathname.startsWith('/api/')) {
            response.setHeader('content-type', 'application/json; charset=utf-8');
            if (url.pathname.endsWith('/plans/consent')) return response.end(JSON.stringify({ agreed: true, eventId: 1 }));
            if (url.pathname.endsWith('/plans/day')) {
                const date = url.searchParams.get('date');
                return response.end(JSON.stringify(savedDays.get(date) || { date, plans: [], revision: 0 }));
            }
            if (url.pathname === '/api/me/health/plans' && request.method === 'POST') {
                const chunks = [];
                for await (const chunk of request) chunks.push(chunk);
                const body = JSON.parse(Buffer.concat(chunks));
                requests.push(body);
                if (refusal) {
                    refusal = false;
                    return response.writeHead(400).end(JSON.stringify({ message: '테스트 저장 거절' }));
                }
                const day = { date: body.date, revision: 1,
                    plans: body.plans.map(plan => ({ ...plan, simulation: { input: plan.simulation } })) };
                savedDays.set(body.date, day);
                return response.end(JSON.stringify(day));
            }
            return response.end('[]');
        }
        const name = path.join(staticRoot, url.pathname);
        const type = { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(name)];
        if (!type || !name.startsWith(staticRoot + path.sep) || !fs.existsSync(name)) return response.writeHead(404).end();
        response.setHeader('content-type', type + '; charset=utf-8');
        fs.createReadStream(name).pipe(response);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
            headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({ recipes }) => {
            if (localStorage.getItem('smartnf.studio-draft.v1:member:15')) return;
            localStorage.setItem('smartnf.studio-draft.v1:member:15', JSON.stringify({
                account: 'member:15', updated: Date.now(), state: { recipes, active: [] }
            }));
        }, { recipes: [menu('버섯 소고기 죽', rice, 2), menu('달걀찜', egg, 1)] });
        const origin = 'http://127.0.0.1:' + server.address().port;
        await page.goto(origin + '/preview/recipes/simulator');
        const card = name => page.locator('.fs-mini-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
        const riceCard = card('버섯 소고기 죽');
        const eggCard = card('달걀찜');
        const stools = page.locator('#fs-plate .fs-plate-item');
        await riceCard.getByRole('button', { name: '한 끼에 담기', exact: true }).click();
        await page.locator('#fs-library-plate-status').getByText('버섯 소고기 죽을(를) 한 끼에 담았습니다.').waitFor();
        await stools.first().getByRole('spinbutton', { name: '먹을 인분' }).fill('3');
        await riceCard.getByRole('button', { name: '✓ 한 끼에 담김 · 구성 보기' }).click();
        assert.equal(await stools.first().evaluate(element => document.activeElement === element), true);
        assert.equal(await stools.first().locator('input').inputValue(), '3');
        await eggCard.getByRole('button', { name: '한 끼에 담기', exact: true }).click();
        assert.equal(await stools.count(), 2);
        await stools.last().getByRole('button', { name: '구성에서 빼기' }).click();
        await eggCard.getByRole('button', { name: '한 끼에 담기', exact: true }).click();
        assert.equal(await stools.count(), 2);
        await page.reload();
        await riceCard.getByRole('button', { name: '✓ 한 끼에 담김 · 구성 보기' }).waitFor();
        assert.equal(await stools.first().locator('input').inputValue(), '3');

        await page.locator('#fs-meal-date').fill('2026-12-04');
        await page.locator('#fs-meal-time').selectOption('breakfast');
        await page.locator('#fs-save-meal').click();
        await page.getByRole('button', { name: '다시 저장', exact: true }).waitFor();
        assert.equal(await page.locator('#fs-saved-meal-link').isVisible(), false);
        await page.locator('#fs-save-meal').click();
        const receipt = page.locator('#fs-saved-meal-link');
        await receipt.waitFor();
        assert.equal(await receipt.getAttribute('href'), '/mypage/plans?date=2026-12-04&meal=breakfast');
        assert.deepEqual(requests.at(-1).plans[0].simulation.dishes.map(dish => [dish.name, dish.servings]),
            [['버섯 소고기 죽', 3], ['달걀찜', 1]]);
        assert.ok(await receipt.evaluate(element => {
            const box = element.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth + 1;
        }));
        await receipt.click();
        await page.waitForURL('**/mypage/plans?date=2026-12-04&meal=breakfast');
        assert.deepEqual(errors, []);
    } finally {
        await browser?.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});
