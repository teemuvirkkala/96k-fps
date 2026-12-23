// The parts of tools/precision.mjs and tools/glsl-half.mjs that need no browser.
// `npm run test:precision` draws and compares the pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {halve} from '../tools/glsl-half.mjs';
import {USAGE, parseArgs, swapsFor, visible} from '../tools/precision.mjs';

const HEAD = '#version 300 es\nprecision highp float;uniform highp vec3 P;uniform mediump vec3 C;uniform sampler2D D;uniform highp sampler2D E;out vec4 o;';
const DECLARED = 'float h=P.x;mediump float a=C.x,b=C.y;mediump vec3 v=C;';
// What becomes of the statements after the declarations in main.
function main(body, {before = '', ...options} = {}) {
  const {text} = halve(`${HEAD}${before}void main(){${DECLARED}${body}}`, options);
  return text.slice(text.indexOf('v=half_(half_(C));') + 'v=half_(half_(C));'.length, -1);
}

test('an operation takes the highest precision of its operands, wherever it is stored', () => {
  assert.equal(main('h=a*b;'), 'h=half_(a*b);');
  assert.equal(main('h=a*h;'), 'h=a*h;');
  assert.equal(main('a=h*h;'), 'a=half_(h*h);');
  assert.equal(main('h=a*2.+1.;'), 'h=half_(half_(a*2.)+1.);');
  assert.equal(main('h=2.*3.;'), 'h=2.*3.;');
  assert.equal(main('h=a>0.?a:h;'), 'h=a>0.?a:h;');
  assert.equal(main('a+=h;'), 'a=half_(a+h);');
  assert.equal(main('v.xy*=2.;'), 'v.xy=half_(v.xy*2.);');
  assert.equal(main('h+=a;'), 'h+=a;');
});

test('built-ins, textures and functions follow the same rule', () => {
  assert.equal(main('h=dot(v,P);'), 'h=dot(v,P);');
  assert.equal(main('h=dot(v,v);'), 'h=half_(half_dot(v,v));');
  assert.equal(main('h=sqrt(a);'), 'h=half_(sqrt(a));');
  // A sampler sets the precision, not its coordinates. sampler2D starts as lowp.
  assert.equal(main('o=texture(D,P.xy);'), 'o=half_(texture(D,P.xy));');
  assert.equal(main('o=texture(E,v.xy);'), 'o=texture(E,v.xy);');
  const before = 'mediump float f(mediump float x,float y){return x*y;}float g(float x){return x;}';
  assert.equal(main('h=f(h,h)*2.;', {before}), 'h=half_(f(half_(h),h)*2.);');
  assert.equal(main('h=g(a)*2.;', {before}), 'h=g(a)*2.;');
  assert.match(halve(`${HEAD}${before}void main(){o=vec4(f(1.,1.));}`).text, /\{return half_\(x\*y\);\}float g\(float x\)\{return x;\}/);
});

test('precision statements hold, and `everything` overrules them', () => {
  assert.equal(main('float w=h*h;'), 'float w=h*h;');
  assert.equal(main('h=h*h;', {everything: true}), 'h=half_(half_(h*h));');
  const {text} = halve('#version 300 es\nprecision mediump float;in float x;out vec4 o;void main(){const float k=.1;o=vec4(x*k);}');
  // A constant may not call a function.
  assert.match(text, /void main\(\)\{float k=half_\(\.1\);o=half_\(half_\(vec4\(half_\(half_\(x\)\*k\)\)\)\);\}/);
});

test('the game\'s shaders are lit in 16 bits, but not placed in them', () => {
  const {plain} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  for (const file of ['room.frag', 'gun.frag']) {
    const {text, rounded, operations} = halve(plain[file]);
    assert.ok(rounded > 100 && rounded < operations, `${file}: ${rounded} of ${operations}`);
    assert.match(text, /vec3 l=L\[i\]\.xyz-P;/);
    assert.match(text, /texture\(S,vec4\(-l\.xz\/q/);
    assert.match(text, /half_\(half_dot\(N,w\)\)/);
  }
  // room.frag as the page compiles it, twice, and gun.frag once.
  const swaps = swapsFor(plain);
  assert.equal(Object.keys(swaps).length, 3);
  assert.equal(Object.keys(swaps).filter((text) => text.includes('#define METAL false')).length, 1);
});

test('the bloom reads the bright scene with samplers that can hold it', () => {
  const {plain} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  assert.match(plain['post.frag'], /precision highp sampler2D;.*uniform sampler2D T,B;/s);
});

test('small differences pass, a shift of the whole picture or of many pixels does not', () => {
  assert.equal(visible({mean: .4, share: .00001}), false);
  assert.equal(visible({mean: 2, share: 0}), true);
  assert.equal(visible({mean: .1, share: .01}), true);
});

test('options replace the views and the size, and a mistake shows the usage', () => {
  assert.deepEqual(parseArgs([]).size, {width: 1532, height: 720});
  assert.deepEqual(parseArgs(['--at', '0,1,2,3', '--size', '640x360', '--at', '1,2,3,4,5']),
    {views: {'view-1': [[0, 1, 2, 3]], 'view-2': [[1, 2, 3, 4, 5]]}, size: {width: 640, height: 360}});
  for (const bad of [['--size'], ['--size', '640'], ['--size', '0x5'], ['--at', '1,2'], ['--nope']]) assert.throws(() => parseArgs(bad), Error, bad.join());
  const {status, stderr} = spawnSync(process.execPath, [new URL('../tools/precision.mjs', import.meta.url).pathname, '--nope'], {encoding: 'utf8'});
  assert.equal(status, 1);
  assert.ok(stderr.includes(USAGE), stderr);
});
