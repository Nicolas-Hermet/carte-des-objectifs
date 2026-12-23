import test from 'node:test';
import assert from 'node:assert/strict';
import {merge, ahead, clean, keys, seal, unseal, newId, validId} from '../sync.js';
import {schnorr} from '../vendor/secp256k1.js';
const un = s => Uint8Array.from(s.match(/../g), h => parseInt(h, 16));
const rec = (text, t, by = 'a') => ({v: text === null ? null : {t: 'n', text}, t, by});

test('la fusion donne le même résultat dans les deux sens', () => {
  const x = {n1: rec('ancien', 1), n2: rec('x', 5), n3: rec(null, 9)}, y = {n1: rec('neuf', 2), n2: rec('y', 5, 'b'), n3: rec('revient', 3)};
  const a = new Map(Object.entries(x)), b = new Map(Object.entries(y));
  assert.equal(ahead(a, y), true);
  merge(a, y); merge(b, x);
  assert.deepEqual(Object.fromEntries(a), Object.fromEntries(b));
  assert.equal(a.get('n1').v.text, 'neuf'); assert.equal(a.get('n2').v.text, 'y'); assert.equal(a.get('n3').v, null);
  assert.equal(ahead(a, Object.fromEntries(b)), false);
});
test('les enregistrements malformés sont ignorés', () => {
  assert.deepEqual(clean({ok: rec('a', 1), '<b>': rec('a', 1), t: {v: {t: 'x'}, t: 1, by: 'a'}, futur: rec('a', 9e15)}), {ok: rec('a', 1)});
});
test('chiffré, signé, lisible seulement avec le bon lien', async () => {
  const id = newId(), k = await keys(id), recs = {n1: rec('Projet secret', 1)}, e = await seal(k, recs, 1700000000);
  assert.ok(validId(id)); assert.ok(!JSON.stringify(e).includes('secret')); assert.ok(!JSON.stringify(e).includes(id));
  assert.ok(await schnorr.verifyAsync(un(e.sig), un(e.id), un(e.pubkey)));
  assert.deepEqual(await unseal(k, e), recs);
  await assert.rejects(async () => unseal(await keys(newId()), e));
});
