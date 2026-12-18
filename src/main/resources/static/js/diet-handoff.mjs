export const targets = ['recipe', 'meal'];
export const preferences = Object.freeze({
    portions: {label: '먹을 분량 미리 정하기'},
    quickPrep: {label: '준비가 간단한 메뉴 고르기'},
    weightTrend: {label: '체중 변화와 식사 습관을 함께 살펴보기'},
    mealRhythm: {label: '끼니를 거르지 않도록 미리 계획하기'},
    lessSweet: {label: '음료와 간식의 단맛 줄이기'},
    vegetables: {label: '채소 재료 활용', recipes: ['브로콜리', '당근']},
    legumes: {label: '콩 재료 활용', recipes: ['콩', '두부']},
    dinner: {label: '저녁 식단 구성', meal: 'dinner'},
    lunch: {label: '점심 식단 구성', meal: 'lunch'}
});
export const key = 'smartnf.diet-handoff.v1';
const ttl = 15 * 60 * 1000;
const validOwner = owner => owner === 'anonymous' || /^member:\d+$/.test(owner || '');
const known = (values, keys) => Array.isArray(values) && values.length > 0 &&
    values.length <= keys.length && new Set(values).size === values.length && values.every(value => keys.includes(value));

export function issue(owner, codes, destinations, now, id) {
    const envelope = {version: 1, id, owner, codes: [...codes], destinations: [...destinations], expires: now + ttl};
    if (!readEnvelope(envelope, owner, destinations[0], now)) throw Error('Invalid handoff');
    return envelope;
}

export function readEnvelope(value, owner, target, now) {
    if (!value || value.version !== 1 || !validOwner(owner) || value.owner !== owner ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.id || '') ||
        !Number.isFinite(value.expires) || value.expires <= now || value.expires > now + ttl ||
        !known(value.codes, Object.keys(preferences)) || !known(value.destinations, targets) ||
        !value.destinations.includes(target) || (value.codes.includes('dinner') && value.codes.includes('lunch'))) return null;
    return {id: value.id, codes: value.codes};
}

export function choiceRows(day) {
    const byScope = {GENERAL: new Map(), HEALTH: new Map()};
    for (const plan of day.plans || []) {
        if (plan.type !== 'CHOICE' || !Object.hasOwn(byScope, plan.scope)) continue;
        for (const item of plan.items || []) {
            if (!/^(rda_10_4|mfds_dishes|mfds_recipes):[\w-]{1,80}$/.test(item.foodId || '') ||
                typeof item.name !== 'string') continue;
            byScope[plan.scope].set(item.foodId, {id: item.foodId, name: item.name, kind: item.kind});
        }
    }
    return Object.fromEntries(Object.entries(byScope).map(([scope, list]) => [scope, [...list.values()]]));
}

export function mergeIngredients(value, names, limit) {
    const parts = [...value.split(',').map(word => word.trim()).filter(Boolean), ...names];
    const unique = [...new Map(parts.map(name => [name.normalize('NFKC').toLocaleLowerCase('ko'), name])).values()];
    const field = unique.join(', ');
    return field.length <= limit ? field : null;
}
