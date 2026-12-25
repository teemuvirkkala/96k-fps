import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {picturesOf, plantRows, readPlants} from '../tools/plant-rows.mjs';

const file = JSON.parse(readFileSync(new URL('../assets/plants/plants.json', import.meta.url)));
const changed = (change) => { const copy = structuredClone(file); change(copy.plants, copy); return () => readPlants(copy); };

test('the plants come from the emergent layer down to the floor', () => {
  const plants = readPlants(file), layers = [...new Set(plants.map((p) => p.layer))];
  assert.deepEqual(layers, ['emergent', 'canopy', 'understory', 'floor']);
  assert.deepEqual(plants.filter((p) => p.layer == 'understory').map((p) => p.id), ['huasai-solitary', 'huasai-clump', 'huasai-palmito']);
  const rows = plantRows(plants);
  assert.match(rows, /EMERGENT: usize = 0;/);
  assert.match(rows, /PALMS: usize = 3;/);
  assert.equal(rows.match(/Species \{/g).length, plants.length);
});

test('a new palm gets a picture, up to what the atlas holds', () => {
  const grown = (n) => changed((p) => { for (let i = 0; i < n; i++) p.splice(2, 0, {...p[2], id: `palm-${i}`}); });
  assert.equal(picturesOf(readPlants(file)), 6);
  assert.equal(picturesOf(grown(2)()), 8);
  assert.throws(grown(3), /plants has 8 above the floor, must have at most 7/);
});

test('a layer holds the kinds that the island grows', () => {
  assert.throws(changed((p) => { p.splice(1, 0, {...p[1], id: 'cecropia'}); }), /plants has 2 of the layer canopy, must have 1$/);
  assert.throws(changed((p) => { p.pop(); }), /plants has 1 of the layer floor, must have 2$/);
});

test('a wrong recipe is refused with the place of the mistake', () => {
  assert.throws(changed((_, doc) => { doc.version = 2; }), /plants\.json: version must be 1/);
  assert.throws(changed((p) => { p[1].id = p[0].id; }), /emergent is there twice/);
  assert.throws(changed((p) => { p[0].colour = 1; }), /emergent\.colour is unknown/);
  assert.throws(changed((p) => { delete p[0].load; }), /emergent\.load is missing/);
  assert.throws(changed((p) => { p[0].limbs = 2.5; }), /emergent\.limbs is 2\.5, must be a whole number/);
  assert.throws(changed((p) => { p[0].height = 900; }), /emergent\.height is 900, must be 0\.2 to 60/);
  assert.throws(changed((p) => { p[2].crown = 2; }), /huasai-solitary\.crown is 2, must be 0 to 1/);
  assert.throws(changed((p) => { p[0].range = [1]; }), /emergent\.range must be 2 numbers/);
  assert.throws(changed((p) => { p.reverse(); }), /list them from the top down/);
  assert.throws(changed((p) => { p[0].layer = 'sky'; }), /emergent\.layer is "sky", must be emergent, canopy, understory, floor/);
});
