import {strict as assert} from 'node:assert';
import {existsSync, readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import test from 'node:test';
import {shaderSource} from '../tools/glsl.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('the packed room and weapon shaders contain the same lighting functions (ADR-0063)', () => {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url));
  const raw = inflateRawSync(html.subarray(-/slice\(-(\d+)\)/.exec(html.toString('latin1'))[1]));
  const js = raw.toString('utf8', 3, 3 + raw.readUIntLE(0, 3));
  // The build minifies the shaders (ADR-0065). Check the readable ones by name,
  // and that the page holds their minified versions.
  const {plain, small} = JSON.parse(read('target/shaders.json'));
  for (const [file, text] of Object.entries(small)) assert(js.includes(text), file);
  const lighting = s => /mediump vec3 cd,f0,R;.*?\}mediump vec3 panels\(.*?return c;\}/.exec(s)?.[0];
  const lit = Object.values(plain).filter(lighting);
  assert.equal(lit.length, 2, 'room.frag and gun.frag');
  assert.equal(lighting(lit[0]), lighting(lit[1]));
  // The same names in both, too: the second copy then packs to almost nothing.
  const packed = s => /mediump vec3 \w+,\w+,\w+;mediump float \w+,\w+;highp int \w+=-1;mediump vec3 \w+\(.*?\}mediump vec3 \w+\(vec3 [^)]*\)\{.*?return \w+;\}/.exec(s)[0];
  assert(packed(small['room.frag']).length > 1500);
  assert.equal(packed(small['room.frag']), packed(small['gun.frag']));
  const room = lit.find(s => s.includes('uniform sampler2DArray A;')), gun = lit.find(s => s.includes('uniform vec4 K;'));
  assert.ok(room && gun && room != gun);
  for (const s of lit) {
    assert.match(s, /texture\(S,vec4\(/, 'samples the shadow maps');
    assert.match(s, /texture\(I,\(pg/, 'samples the bounce probes');
    assert.match(s, /texture\(probes,/, 'samples the terminal probes');
    assert.match(s, /=bounce\(/);
    assert.match(s, /=panels\(/);
  }
});

test('the weapon has no lighting or tone curve of its own', () => {
  const gun = read('src/applications/game/shaders/gun.frag');
  assert.equal(gun.match(/^#include \.\.\/\.\.\/\.\.\/modules\/lighting\/light\.glsl$/gm).length, 1);
  assert.doesNotMatch(gun, /environment\(|LAMP_COUNT|col\/\(1\.\+col\)/);
  // Linear colour and view depth for post.frag; the curve only without HDR.
  assert.match(gun, /o=X<\.5\?vec4\(display\(col\),1\):vec4\(col,/);
  assert.match(read('src/modules/level/room.frag'), /o = vec4\(c, 1\. - X\);/);
  assert.equal(shaderSource('post.frag').match(/= display\(/g).length, 1);
  // It lies in the world through the whole camera basis, so it follows the heading.
  assert.match(read('src/applications/game/shaders/gun.vert'), /Q=E\+B\*/);
  assert.match(read('src/applications/game/overlay.js'), /uniformMatrix3fv\(axes,/);
});

test('world and weapon share one WebGL context', () => {
  assert.doesNotMatch(read('src/applications/game/overlay.js'), /webgl2/);
  assert.equal(read('src/applications/game/game.js').match(/getContext\('webgl2'|= openGl\(/g).length, 1);
  assert.ok(!existsSync(new URL('../src/applications/game/shaders/gun-post.frag', import.meta.url)));
});
