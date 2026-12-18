// Reproduce the browser's gates against the built-in catalogue consumed by Spring Boot.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = process.argv.slice(2).find(argument => !argument.startsWith('--')) ||
    'build/resources/main/static/js/data/food-nutrition';
const js = 'src/main/resources/static/js';
const window = {addEventListener() {}};
const context = vm.createContext({window, document: {addEventListener() {}}});
for (const script of ['food-identity', 'food-guide-policy', 'food-categories', 'food-taxonomy',
    'food-nutrient-guide', 'food-catalog-ui', 'allergy-profile', 'recommendation-engine']) {
    vm.runInContext(fs.readFileSync(path.join(js, script + '.js'), 'utf8'), context, {filename: script + '.js'});
}
const R = window.SmartNFRecommendation;
const {kind} = window.SmartNFFoodGuidePolicy;
const {group} = window.SmartNFFoodCatalogUI;
const {inspect} = window.SmartNFAllergy;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = read(path.join(root, 'manifest.json'));
const data = R.validate(read(path.join(js, 'data/recommendation-guide-v1.json')));
if (manifest.version !== data.nutrition_version) throw Error('Guide and nutrition version mismatch');
const files = new Map();
const folder = path.join(root, manifest.version);
const index = Object.values(manifest.sources).flatMap(source => read(path.join(folder, source.index)));
const reviewed = new Map(data.foods.map(row => [row.id, row]));
const originals = new Map(index.map(row => [row.id, row]));
const source = row => originals.get(row.id)?.group || row.category || '';
const raw = row => {
    if (!files.has(row.chunk)) files.set(row.chunk, read(path.join(folder, row.chunk)));
    const original = files.get(row.chunk)[row.id];
    if (original?.name !== row.name) throw Error('Original index mismatch');
    return original;
};
const allergies = {
    unset: {mode: 'unset', allergens: []},
    none: {mode: 'none', allergens: []},
    milk: {mode: 'has', allergens: ['milk']},
    soy: {mode: 'has', allergens: ['soy']},
    peach: {mode: 'has', allergens: ['peach']},
    tomato: {mode: 'has', allergens: ['tomato']},
    unknown: {mode: 'review', allergens: [], other: true}
};
const topics = ['bp', 'diabetes', 'lipid', 'weight'];
const combinations = Array.from({length: 15}, (_, i) => topics.filter((_, j) => ((i + 1) >> j) & 1));
const report = {version: manifest.version, sourceRows: {}, population: {}, composition: {}, numeric: {}, matrix: []};
for (const row of index) {
    const origin = row.id.split(':')[0];
    report.sourceRows[origin] = (report.sourceRows[origin] || 0) + 1;
    const type = window.SmartNFFoodIdentity.kind(row);
    report.population[type] = (report.population[type] || 0) + 1;
    const record = raw(row);
    const composition = record.ingredient_composition_available === true ? 'available' : 'unconfirmed';
    report.composition[composition] = (report.composition[composition] || 0) + 1;
    report.numeric[type] ??= {};
    for (const topic of topics) {
        report.numeric[type][topic] ??= 0;
        if (window.SmartNFNutrientGuide.baseLabel(record) &&
            R.metrics[topic].required.every(key => window.SmartNFNutrientGuide.number(record, key) !== null)) {
            report.numeric[type][topic]++;
        }
    }
}
for (const previous of [true, false]) {
    const candidates = index.map(row => reviewed.get(row.id) ||
        (topics.some(topic => R.rawSource(row, topic, previous)) ? R.candidate(raw(row), previous) : row));
    for (const conditions of combinations) for (const [mode, allergy] of Object.entries(allergies)) {
        for (const type of ['ingredient', 'dish']) {
            const rows = candidates.filter(row => (row.evidence ? kind(row) : window.SmartNFFoodIdentity.kind(row)) === type);
            const evaluation = R.evaluate(rows, conditions, allergy, inspect, source, previous);
            const stats = evaluation.stages;
            const accounted = stats.classification + stats.evidence + stats.allergen + stats.composition + stats.missing + stats.passed;
            if (accounted !== rows.length) throw Error('Candidate accounting mismatch');
            const representatives = group(evaluation.foods);
            const categories = {};
            for (const entry of representatives) categories[entry.category] = (categories[entry.category] || 0) + 1;
            report.matrix.push({previous, conditions, mode, type, input: rows.length, ...stats,
                collapsed: stats.passed - representatives.length, final: representatives.length,
                categories, top: representatives.slice(0, 5).map(({rows: [row]}) => ({
                    id: row.id, basis: row.basis, evidence: conditions.map(topic => row.evidence[topic])
                }))});
        }
    }
}
if (!process.argv.includes('--markdown')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
    const output = [
        '# 건강 추천 후보 진단표', '',
        '재현 명령 `node tools/health-guide-audit.cjs --markdown`', '',
        '원본 출처 ' + JSON.stringify(report.sourceRows) + ' · 서비스 분류 ' + JSON.stringify(report.population),
        '명시 원재료 구성 ' + JSON.stringify(report.composition) + ' · ' + report.version, '',
        '100 g/100 mL 기준과 필수 수치가 모두 확인되는 전체 원본 건수. 이 집계에는 추천 근거와 안전 필터를 적용하지 않았다.', '',
        '| 서비스 유형 | 혈압 | 혈당 | 혈중 지질 | 체중 |', '|---|---:|---:|---:|---:|',
        ...Object.entries(report.numeric).map(([type, counts]) => '|' + [type, ...topics.map(topic => counts[topic])].join('|') + '|'),
        '',
        '제외 단계는 근거 → 알레르겐 일치/원재료 미확인 → 기준량·필수 영양 결측 순서로 배타 집계한다. 보조값 확인은 통과 건수의 부분집합이다. 미분류는 각 행의 식재료/음식 집계에서 별도 관리한다.',
        '혈당의 대표 TOP 5 순서는 같은 원본 식품군과 기준량 안의 영양 비교를 포함한다. 서로 다른 군의 순서는 임상적 우열을 뜻하지 않는다.',
        '',
        '| 시점 | 주제 | 알레르기 | 유형 | 원본 | 근거 제외 | 알레르겐 | 조성 미확인 | 필수값·기준량 제외 | 통과 | 보조값 확인 | 중복 제거 | 대표 | TOP 5 (원본 ID · 근거) |',
        '|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|'
    ];
    for (const r of report.matrix) {
        output.push('|' + [
            r.previous ? '이전' : '변경', r.conditions.join('+'), r.mode, r.type, r.input, r.evidence,
            r.allergen, r.composition, r.missing, r.passed, r.secondary, r.collapsed, r.final,
            r.top.map(t => t.id + ' · ' + t.evidence.flat().join('/')).join('<br>')
        ].join('|') + '|');
    }
    process.stdout.write(output.join('\n') + '\n');
}
