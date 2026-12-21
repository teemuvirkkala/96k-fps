import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('AGENTS.md only points to CLAUDE.md, which stays self-contained', () => {
  assert.equal(read('AGENTS.md'), 'Read and follow [CLAUDE.md](./CLAUDE.md) before working on this repository.\n');
  assert.doesNotMatch(read('CLAUDE.md'), /\]\([^)]*AGENTS\.md/);
});
