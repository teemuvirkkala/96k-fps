import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {BUILDS, PAIRS, edited} from '../tools/module-fixtures.mjs';
import {NEEDS} from '../tools/modules.mjs';

// The paired builds of `npm run module-size` (docs/size.md) take about a minute, so this only
// checks that each still fits the sources.
const root = new URL('..', import.meta.url), read = (file) => readFileSync(new URL(file, root), 'utf8');

test('every build of the module sizes still finds what it changes', () => {
  for (const [name, {without, files = {}}] of Object.entries(BUILDS)) {
    const changed = edited(name, read);
    for (const module of without) {
      assert.ok(existsSync(new URL('src/modules/' + module, root)), `${name}: no module ${module}`);
      // Nothing that the page has asks for the folder that goes away.
      for (const [file, text] of Object.entries(changed)) if (file.startsWith('src/')) assert.ok(!text.includes(`../modules/${module}/`), `${name}: ${file} uses ${module}`);
    }
    for (const make of Object.values(files)) assert.ok(make().length);
  }
});

test('each module but the level has a pair of builds of one page', () => {
  assert.deepEqual(PAIRS.map(([module]) => module).filter((module) => Object.hasOwn(NEEDS, module)).sort(), Object.keys(NEEDS).filter((name) => name != 'level').sort());
  for (const [module, more, less] of PAIRS) assert.equal(BUILDS[more].page, BUILDS[less].page, module);
});
