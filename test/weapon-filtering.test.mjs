import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const shader = readFileSync(new URL('../src/shaders/gun.frag', import.meta.url), 'utf8');

test('weapon surface details filter subpixel patterns and preserve their mean', () => {
  assert.match(shader, /float detailVisibility\(float footprint\)\s*\{\s*return 1\.-smoothstep\(\.3,1\.,footprint\);/);
  const visibility = x => {
    const t = Math.max(0, Math.min(1, (x - .3) / .7));
    return 1 - t * t * (3 - 2 * t);
  };
  assert.equal(visibility(.3), 1);
  assert.ok(Math.abs(visibility(.65) - .5) < 1e-12);
  assert.equal(visibility(1), 0);

  const seam = shader.indexOf('float seamFootprint=fwidth(seamCoord);');
  const grip = shader.indexOf('float gripFootprint=fwidth(gripCoord);');
  const braid = shader.indexOf('float braidFootprint=fwidth(braidCoord);');
  const materialBranch = shader.indexOf('if(M==1.){');
  assert.ok(seam >= 0 && seam < materialBranch, 'seam derivatives precede material branches');
  assert.ok(grip >= 0 && grip < materialBranch, 'grip derivatives precede material branches');
  assert.ok(braid >= 0 && braid < materialBranch, 'braid derivatives precede material branches');
  assert.match(shader, /mix\(\.012,seamInner,seamVisibility\)/);
  assert.match(shader, /mix\(\.0015,\.15\*\(seamOuter-seamInner\),seamVisibility\)/);
  assert.match(shader, /mix\(\.5,gripLine,detailVisibility\(gripFootprint\)\)/);
  assert.match(shader, /mix\(\.88,braidPattern,detailVisibility\(braidFootprint\)\)/);
  assert.doesNotMatch(shader, /\b(?:noise|hash|rand)\w*\(/i);
});
