import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {deflateRawSync} from 'node:zlib';
import {minify} from '../tools/glsl-min.mjs';

const head = '#version 300 es\n';
const one = (body) => minify({a: head + body})['a'].slice(head.length);
// Statements inside main, with a, b and c as uniform floats and v as a vec4.
const main = (body, extra = '') => {
  const text = one(`${extra}uniform float a,b,c;uniform vec4 v;uniform int i;out vec4 o;void main(){${body}}`);
  return text.slice(text.indexOf('void main(){') + 12, -1);
};
// Expected text where $x stands for any one name, the same each time. Different
// placeholders must be different names unless listed in `shared`.
function like(actual, expected, shared = '') {
  const seen = new Set();
  const pattern = expected.replace(/[.*+?^{}()|[\]\\]/g, '\\$&').replace(/\$(\w)/g, (_, x) => {
    if (seen.has(x)) return `\\k<${x}>`;
    seen.add(x);
    return `(?<${x}>\\w+)`;
  });
  const m = new RegExp('^' + pattern + '$').exec(actual);
  assert(m, `${actual}\n  is not like\n${expected}`);
  const names = Object.entries(m.groups ?? {}).filter(([x]) => !shared.includes(x)).map(([, name]) => name);
  assert.equal(new Set(names).size, names.length, actual);
  return m.groups;
}
const value = (e) => /^o=vec4\((.*)\);$/.exec(main(`o=vec4(${e},a,b,c);`))[1].replace(/,a,b,c$/, '');

test('the issue\'s example keeps its meaning', () => {
  like(one(`
    // Fresnel-like edge.
    float sq(float x) { return x * x; }
    uniform vec3 tint; in float facing; out vec4 o;
    void main() { float edge = sq(1. - facing); vec3 colour = vec3(0.0); colour += edge * tint; o = vec4(colour, 1.0); }`),
  'float $f(float $x){return $x*$x;}uniform vec3 tint;in float facing;out vec4 o;' +
  'void main(){float $e=$f(1.-facing);vec3 $c=vec3(0);$c+=$e*tint;o=vec4($c,1);}', 'x');
});

test('an invariant built-in is declared as written', () => {
  assert.equal(one('in vec3 p;\ninvariant gl_Position; // for two programs\nvoid main(){gl_Position=vec4(p,1.);}'),
    'in vec3 p;invariant gl_Position;void main(){gl_Position=vec4(p,1);}');
});

test('numbers get their shortest exact spelling', () => {
  for (const [from, to] of [['0.063', '.063'], ['1.0', '1.'], ['0.0', '0.'], ['1.50', '1.5'], ['.0001', '1e-4'],
    ['.001', '.001'], ['100.', '1e2'], ['10.', '10.'], ['43758.', '43758.'], ['100000.', '1e5'], ['1.e-4', '1e-4'], ['12.340e2', '1234.'], ['2.f', '2.']]) {
    assert.equal(value(`a*${from}`), 'a*' + to);
    assert.equal(Number(to), Number(from.replace('f', '')));
  }
  assert.equal(value('float(uint(i)*0x9e3779b1u)'), `float(uint(i)*${0x9e3779b1}u)`);
  assert.equal(value('float(i&010)'), 'float(i&010)', 'octal');
  assert.equal(value('float(i^0xFFFFFFFF)'), 'float(i^0xFFFFFFFF)', 'no decimal form fits an int');
});

test('folding happens only where the result is exact', () => {
  assert.equal(value('a+(-(-30.50)+4.)'), 'a+34.5');
  assert.equal(value('a*(.5*.25)'), 'a*.125');
  assert.equal(value('a*(.1+.2)'), 'a*(.1+.2)');
  assert.equal(value('a*(1./2.2)'), 'a*(1./2.2)');
  assert.equal(value('a+(16777216.+1.)'), 'a+(16777216.+1.)');
  assert.equal(value('float(i+(2*3-1))'), 'float(i+5)');
  assert.equal(value('float(i+2147483647*2)'), 'float(i+2147483647*2)');
  assert.equal(value('float(i+7/2)'), 'float(i+7/2)');
});

test('arithmetic is never regrouped or reordered', () => {
  for (const e of ['a+(b+c)', 'a*(b*c)', 'a-(b-c)', 'a/(b*c)', '(a+b)*c', '2.*a*3.', 'a+1.+2.', '-(a+b)', '1.*a', 'a+0.']) assert.equal(value(e), e);
  assert.equal(value('((a+b)+c)'), 'a+b+c');
  assert.equal(value('(a*(b))+(c)'), 'a*b+c');
  assert.equal(value('a-(-b)'), 'a- -b');
  assert.equal(value('a+(+b)'), 'a+ +b');
  assert.equal(value('(a>b?a:b)*c'), '(a>b?a:b)*c');
  assert.equal(value('(a+b,c)'), '(a+b,c)');
  assert.equal(value('float((i&3)==1)'), 'float((i&3)==1)');
});

test('swizzles share one spelling and are not variables', () => {
  assert.equal(value('v.rgb.r+v.a+v.stp.t'), 'v.xyz.x+v.w+v.xyz.y');
  like(main('vec2 x=v.xy;x.x+=x.y;x.g=a;o=vec4(x,x);'), 'vec2 $d=v.xy;$d.x+=$d.y;$d.y=a;o=vec4($d,$d);');
  like(main('float w[2];w[0]=a;w[1]=b;o=vec4(w[i],w.length(),0,0);'), 'float $d[2];$d[0]=a;$d[1]=b;o=vec4($d[i],$d.length(),0,0);');
  assert.throws(() => value('v.xg'), /a: unknown field "xg"/);
});

test('only float constructors take integers', () => {
  assert.equal(value('vec2(1.,2.).x'), 'vec2(1,2).x');
  assert.equal(value('vec3(-1.,0.,a).x'), 'vec3(-1,0,a).x');
  assert.equal(value('max(1.,a)'), 'max(1.,a)');
  assert.equal(value('vec2(a*1.,0.).x'), 'vec2(a*1.,0).x');
  assert.equal(value('vec3(.5,.5,.5).x'), 'vec3(.5).x');
  assert.equal(value('mat2(1.,1.,1.,1.)[0].x'), 'mat2(1,1,1,1)[0].x', 'mat2(1) is the identity');
  assert.equal(value('float[](1.,4.)[i]'), 'float[](1.,4.)[i]', 'arrays do not convert');
});

test('directives stay first and macros keep their names', () => {
  const {a} = minify({a: '#version 300 es\n// on or off\n#define  SWITCH   1.\n#define NEAR distance_\nuniform float distance_;out vec4 o;\nvoid main(){float SWITCHED=(SWITCH)*NEAR;o=vec4(SWITCHED,SWITCHED,SWITCH,0.);}'});
  like(a, '#version 300 es\n#define SWITCH 1.\n#define NEAR distance_\nuniform float distance_;out vec4 o;void main(){float $a=SWITCH*NEAR;o=vec4($a,$a,SWITCH,0);}');
  // A one-letter macro would rewrite a variable of that name.
  assert.match(minify({a: '#version 300 es\n#define a 1.\nout vec4 o;void main(){float x=a;x+=x;o=vec4(x);}'}).a, /float ([^a])=a;\1\+=\1;/);
  for (const [text, error] of [['#define A 1.+1.\n', /single token/], ['#define F(x) x\n', /function-like/],
    ['#ifdef X\n', /unsupported directive/], ['void main(){}\n#define A 1.\n', /directive after code/]]) assert.throws(() => one(text), error);
});

test('names the page or the other stage looks up are kept', () => {
  const out = minify({
    'a.vert': head + 'layout(location = 1) in vec3 position; uniform mat4 view; out vec3 normal; flat out int kind; void main() { vec4 place = view * vec4(position, 1.0); normal = place.xyz; kind = gl_VertexID; gl_Position = place; }',
    'a.frag': head + 'precision highp float; in vec3 normal; flat in int kind; uniform float lamp, spare; uniform vec4 rows[4]; out vec4 colour; void main() { vec3 facing = normalize(normal); colour = rows[kind] * lamp + vec4(facing, 0); }',
  });
  like(out['a.vert'], head + 'layout(location=1)in vec3 position;uniform mat4 view;out vec3 normal;flat out int kind;' +
    'void main(){vec4 $a=view*vec4(position,1);normal=$a.xyz;kind=gl_VertexID;gl_Position=$a;}');
  like(out['a.frag'], head + 'precision highp float;in vec3 normal;flat in int kind;uniform float lamp;uniform vec4 rows[4];out vec4 colour;' +
    'void main(){vec3 $a=normalize(normal);colour=rows[kind]*lamp+vec4($a,0);}');
});

test('new names never collide with a name in use', () => {
  const kept = (names, ...used) => used.forEach((u) => assert(!Object.values(names).includes(u), `${u} is taken`));
  // Uniforms a and b are used in main, so no local there may take their names.
  kept(like(main('float first=a;first+=b;o=vec4(first);'), 'float $x=a;$x+=b;o=vec4($x);'), 'a', 'b', 'o');
  // Two branches may share a name; an inner variable may not hide an outer one it is used with.
  let n = like(main('float x=1.;if(a>b){float y=2.;y+=x;o=vec4(y);}else{float z=3.;z+=x;o=vec4(z);}o+=x;'),
    'float $x=1.;if(a>b){float $y=2.;$y+=$x;o=vec4($y);}else{float $z=3.;$z+=$x;o=vec4($z);}o+=$x;', 'z');
  assert.notEqual(n.x, n.z);
  // The initializer still sees the outer variable, so the names must differ.
  like(main('float x=a;{float x=x+1.;o=vec4(x);}o+=x;'), 'float $x=a;{float $y=$x+1.;o=vec4($y);}o+=$x;');
  // Also without braces around the declaration.
  like(main('float x=a;for(;a>b;){float y=x,z=y+x;o=vec4(z);}'), 'float $x=a;for(;a>b;){float $y=$x,$z=$y+$x;o=vec4($z);}');
  // An array size counts as a use.
  like(main('const int k=2;{float w[k];w[0]=a;o=vec4(w[0]);}'), 'const int $k=2;{float $w[$k];$w[0]=a;o=vec4($w[0]);}');
  // A loop's variable and its body are one scope.
  like(main('for(int k=0;k<3;k++){float t=1.;o+=t;}'), 'for(int $k=0;$k<3;$k++){float $t=1.;o+=$t;}');
  // Parameters and body are one scope, and a called function is not hidden.
  n = like(one('float f(float x){return x+1.;}float g(float x){float y=f(x);return y*y;}out vec4 o;void main(){o=vec4(g(1.));}'),
    'float $f(float $x){return $x+1.;}float $g(float $z){float $y=$f($z);return $y*$y;}out vec4 o;void main(){o=vec4($g(1.));}', 'xzyg');
  assert.equal(new Set([n.f, n.z, n.y]).size, 3);
  assert.notEqual(n.f, n.g);
  // Overloads share a name.
  like(one('float f(float x){return x;}float f(vec2 x){return x.x;}out vec4 o;void main(){o=vec4(f(1.)+f(vec2(2.)));}'),
    'float $f(float $x){return $x;}float $f(vec2 $y){return $y.x;}out vec4 o;void main(){o=vec4($f(1.)+$f(vec2(2)));}', 'xy');
  assert.throws(() => main('float x=1.;float x=2.;'), /"x" declared twice/);
  assert.throws(() => main('o=vec4(missing);'), /unknown name "missing"/);
});

test('more names than letters are all distinct and never keywords', () => {
  const names = Array.from({length: 900}, (_, i) => 'name' + i);
  const text = main(names.map((n) => `float ${n}=a;`).join('') + 'o=vec4(' + names.join('+') + ');');
  const found = [...text.matchAll(/(\w+)=a/g)].map((m) => m[1]);
  assert.equal(new Set(found).size, 900);
  for (const word of ['a', 'o', 'if', 'do', 'in']) assert(!found.includes(word), word);
});

test('unused code goes, but not its side effects', () => {
  assert.equal(one('float dead(float x){return x;}float also(float x){return dead(x);}uniform float gone;const float K=2.;out vec4 o;void main(){float x=1.,y=x;o=vec4(1);}'),
    'out vec4 o;void main(){o=vec4(1);}');
  assert.match(main('float x=f();o=v;', 'float g=0.;float f(){g+=1.;return g;}'), /^float (\w)=(?!\1)\w\(\);o=v;$/);
  like(main('int k=0;int j=k++;o=vec4(k);'), 'int $d=0,$e=$d++;o=vec4($d);');
  assert.equal(main('if(true&&a>b)o=v;else o=v*2.;if(false){float x=a;o+=x;}else o+=1.;if(!true)discard;o*=true?a:b;'), 'if(a>b)o=v;else o=v*2.;o+=1.;o*=a;');
  like(main('if(true){float x=a;x+=x;o=vec4(x);}float x=b;o+=x;'), '{float $d=a;$d+=$d;o=vec4($d);}float $e=b;o+=$e;', 'e');
});

test('declarations merge and braces go only when it is safe', () => {
  like(main('float x=a;float y=x+b;vec2 z=vec2(x,y);o=vec4(z,z);'), 'float $d=a,$e=$d+b;vec2 $f=vec2($d,$e);o=vec4($f,$f);');
  assert.equal(one('uniform float A;uniform vec2 B;uniform float C;uniform highp float D;out vec4 o;void main(){o=vec4(A,B,C)*D;}'),
    'uniform float A,C;uniform vec2 B;uniform highp float D;out vec4 o;void main(){o=vec4(A,B,C)*D;}');
  assert.match(one('uniform float A;precision highp float;uniform float C;out vec4 o;void main(){o=vec4(A,C,0,0);}'), /^uniform float A;precision highp float;uniform float C;/);
  // Without its braces the else would belong to the inner if.
  assert.equal(main('if(a>b){if(b>c){o=v;}}else{o=-v;}'), 'if(a>b){if(b>c)o=v;}else o=-v;');
  assert.equal(main('if(a>b){for(;a>c;){if(b>c){o=v;}}}else{o=-v;}'), 'if(a>b){for(;a>c;)if(b>c)o=v;}else o=-v;');
  assert.equal(main('if(a>b){o=v;}else if(b>c){o=-v;return;}while(a>b){break;}do{o+=1.;}while(o.x<1.);'),
    'if(a>b)o=v;else if(b>c){o=-v;return;}for(;a>b;)break;do o+=1.;while(o.x<1.);');
});

test('code shared by two shaders stays the same in both', () => {
  const common = 'float gloss;vec3 shade(vec3 normal, float light){float d=light*2.;for(int k=0;k<3;k++){float d=float(k);gloss+=d;}return normal*d;}';
  // Each shader keeps different one-letter names and uses its own locals.
  const {a, b} = minify({
    a: head + 'uniform float a,b,c;out vec4 o;' + common + 'void main(){float x=a+b+c;x+=x*x;o=vec4(shade(vec3(x),x),gloss);}',
    b: head + 'uniform float d,e,f;out vec4 o;float mine(float d){return d*d*d;}' + common + 'void main(){o=vec4(shade(vec3(d),mine(e+f)),gloss);}',
  });
  const from = a.slice(a.indexOf('out vec4 o;') + 11, a.indexOf('void main'));
  assert(from.length > 90 && b.includes(from), `${from}\n  is not in\n${b}`);
});

test('a shared global keeps its letter where a local wants the same', () => {
  // In a.frag the local n and the global g may share a letter: main never mentions g.
  // In b.frag main uses both, and n more often.
  const shared = 'float g;float f(float x){return x*g+g;}';
  const out = minify({
    'a.frag': `out vec4 c;${shared}void main(){float n=c.x;n+=n*n;c=vec4(f(n)+n);}`,
    'b.frag': `out vec4 c;${shared}void main(){float n=c.x;g=n;n+=n*n*n*n;c=vec4(f(n)+n);}`,
  });
  const code = (s) => /float \w+;float \w+\(.*?\}/.exec(s)[0];
  assert.equal(code(out['a.frag']), code(out['b.frag']));
});

test('a uniform block stays whole while one of its members is used', () => {
  const block = 'layout(std140) uniform Lamps{highp vec4 L[2*3];highp uvec4 O[4];};';
  const {'a.vert': used, 'b.vert': unused} = minify({
    'a.vert': head + block + 'uniform vec3 other;void main(){vec4 place=L[1+1];gl_Position=place;}',
    'b.vert': head + block + 'void main(){gl_Position=vec4(0);}',
  });
  assert.ok(used.includes('layout(std140)uniform Lamps{highp vec4 L[6];highp uvec4 O[4];};void main()'), used);
  assert.ok(used.includes('=L[2];'), used);
  assert.ok(!unused.includes('Lamps'), unused);
});

test('unknown syntax is an error with the file name', () => {
  for (const body of ['struct S{float x;};', 'uniform Block{float x;}block;', 'uniform Block{struct S{float x;};};', 'void main(){switch(1){}}', 'void main(){float x=1.x;}',
    'void main(){float x=$;}', 'void main(){', 'attribute float x;']) {
    assert.throws(() => minify({'bad.frag': head + body}), /^Error: bad\.frag: /, body);
  }
});

test('production shaders: stable and still worth it', () => {
  const {plain, small} = JSON.parse(readFileSync(new URL('../target/shaders.json', import.meta.url)));
  assert.equal(Object.keys(plain).length, 12);
  assert.deepEqual(minify(plain), small);
  const text = (shaders) => Object.values(shaders).join('');
  const pack = (shaders) => deflateRawSync(text(shaders), {level: 9}).length;
  const saved = pack(plain) - pack(small);
  assert(saved > 400, `saves only ${saved} packed bytes`);
  // Uniforms are looked up by name; a missing one fails silently in WebGL.
  const uniforms = (s) => [...s.matchAll(/uniform (?:highp )?\w+ ([^;]+);/g)].flatMap((m) => m[1].split(',')).sort();
  for (const f in plain) assert.deepEqual(uniforms(small[f]), uniforms(plain[f]), f);
  const [level, game] = ['modules/level/scene', 'applications/game/programs'].map((name) => readFileSync(new URL(`../src/${name}.js`, import.meta.url), 'utf8'));
  assert(level.includes("FS.replace('CUBIC 1'") && small['room.frag'].includes('#define CUBIC 1.\n'));
  assert(game.includes("IV.replace('PART 0'") && ['island.vert', 'island.frag'].every((f) => small[f].includes('#define PART 0\n')));
});
