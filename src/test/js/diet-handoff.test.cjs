const {test} = require('node:test');
const assert = require('node:assert/strict');
const handoff = import('../../main/resources/static/js/diet-handoff.mjs');
const uuid = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

test('only confirmed codes for the current owner and destination survive validation', async () => {
    const {issue, readEnvelope} = await handoff;
    const envelope = issue('member:1', ['vegetables', 'lunch'], ['recipe', 'meal'], 100, uuid);
    assert.deepEqual(readEnvelope(envelope, 'member:1', 'meal', 200).codes, ['vegetables', 'lunch']);
    assert.equal(readEnvelope(envelope, 'member:2', 'meal', 200), null);
    assert.equal(readEnvelope(envelope, 'member:1', 'meal', envelope.expires), null);
    assert.equal(readEnvelope({...envelope, version: 2}, 'member:1', 'recipe', 200), null);
    assert.equal(readEnvelope({...envelope, codes: ['medical override']}, 'member:1', 'recipe', 200), null);
    assert.throws(() => issue('member:1', ['lunch', 'dinner'], ['meal'], 100, uuid));
    assert.equal(readEnvelope(issue('anonymous', ['lunch'], ['meal'], 100, uuid), 'anonymous', 'recipe', 100), null);
});

test('saving scopes remain distinct while recipe input deduplicates without guessing amounts', async () => {
    const {choiceRows, mergeIngredients} = await handoff;
    const item = {foodId: 'rda_10_4:food-1', name: '두부', kind: 'ingredient', basis: '100g'};
    const list = choiceRows({plans: [
        {type: 'CHOICE', scope: 'GENERAL', items: [item, item]},
        {type: 'CHOICE', scope: 'HEALTH', items: [item]},
        {type: 'CHOICE', scope: '', items: [item]},
        {type: 'SHOPPING', scope: 'GENERAL', items: [item]}
    ]});
    assert.equal(list.GENERAL.length, 1);
    assert.equal(list.HEALTH.length, 1);
    assert.equal(list.GENERAL[0].basis, undefined);
    assert.equal(mergeIngredients('당근, 두부', ['두부'], 50), '당근, 두부');
    assert.equal(mergeIngredients('당근', ['두부'], 3), null);
});
