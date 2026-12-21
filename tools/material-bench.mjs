// Times procedural material generation in Node, per layer and in total (#167).
//
//   node tools/material-bench.mjs [--base <rev>] [--runs 5] [--sizes 256,512,1024] [--json out.json]
//
// Builds this checkout with the `bench` feature (never part of the page) and
// optimises it as tools/build.mjs does. With --base, also builds that git
// revision in a temporary worktree; it must have the bench feature too. Runs
// alternate between builds. Every run uses a fresh instance: it times each
// layer in init's order, the detail tile, then init itself (first call) and
// init again (repeat call). Reports medians and [min, max] in milliseconds,
// and the instance memory after init as peak bytes.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const base = arg('--base', null);
const runs = Number(arg('--runs', 5));
const sizes = arg('--sizes', '256,512,1024').split(',').map(Number);
const json = arg('--json', null);
const ORDER = [0, 8, 9, 1, 2, 3, 4, 5, 7];

function build(dir, label) {
  const target = join(root, 'target', 'bench-' + label);
  execFileSync('cargo', ['build', '--release', '--locked', '--quiet', '--features', 'bench', '--target-dir', target], {
    cwd: dir, stdio: ['ignore', 'inherit', 'inherit'],
  });
  const out = join(target, 'game.opt.wasm');
  execFileSync(join(root, 'node_modules/.bin/wasm-opt'), [
    '-Oz', '--strip-debug', '--strip-producers', '--strip-target-features',
    join(target, 'wasm32-unknown-unknown/release/game.wasm'), '-o', out,
  ], {stdio: 'inherit'});
  return new WebAssembly.Module(readFileSync(out));
}

function commit(dir) {
  return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: dir, encoding: 'utf8'}).trim();
}

const builds = [];
let worktree = null;
try {
  if (base) {
    worktree = mkdtempSync(join(tmpdir(), '96k-bench-'));
    execFileSync('git', ['worktree', 'add', '--detach', '--quiet', worktree, base], {cwd: root, stdio: 'inherit'});
    builds.push({label: 'base', commit: commit(worktree), module: build(worktree, 'base')});
  }
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {cwd: root, encoding: 'utf8'}).trim();
  builds.push({label: 'candidate', commit: commit(root) + (dirty ? '+dirty' : ''), module: build(root, 'candidate')});
} finally {
  if (worktree) {
    execFileSync('git', ['worktree', 'remove', '--force', worktree], {cwd: root, stdio: 'inherit'});
    if (existsSync(worktree)) rmSync(worktree, {recursive: true, force: true});
  }
}

function once(module, side) {
  const e = new WebAssembly.Instance(module, {}).exports;
  const t = {};
  if (e.bench_allocate(side) !== 0) throw new Error(`allocation failed at ${side}`);
  let all = 0;
  for (const m of ORDER) {
    const start = performance.now();
    e.bench_layer(m);
    all += t['layer ' + m] = performance.now() - start;
  }
  let start = performance.now();
  e.bench_detail();
  t.detail = performance.now() - start;
  t['all materials'] = all + t.detail;
  const fresh = new WebAssembly.Instance(module, {}).exports;
  start = performance.now();
  if (!fresh.init(side)) throw new Error(`init failed at ${side}`);
  t['init (first)'] = performance.now() - start;
  start = performance.now();
  fresh.init(side);
  t['init (repeat)'] = performance.now() - start;
  t.bytes = fresh.memory.buffer.byteLength;
  return t;
}

const results = {};
for (const side of sizes) {
  const samples = builds.map(() => []);
  for (let r = 0; r < runs; r++) {
    builds.forEach((b, k) => samples[k].push(once(b.module, side)));
  }
  results[side] = builds.map((b, k) => {
    const out = {};
    for (const key of Object.keys(samples[k][0])) {
      const v = samples[k].map(s => s[key]).sort((x, y) => x - y);
      out[key] = {median: v[v.length >> 1], min: v[0], max: v[v.length - 1]};
    }
    return out;
  });
}

const fmt = (s, bytes) => bytes ? `${(s.median / 2 ** 20).toFixed(1)} MiB` :
  `${s.median.toFixed(1)} [${s.min.toFixed(1)}, ${s.max.toFixed(1)}]`;
console.log(`node ${process.version}, ${runs} runs, ` + builds.map(b => `${b.label} ${b.commit}`).join(', '));
for (const side of sizes) {
  console.log(`\n${side}² (ms: median [min, max])`);
  const keys = Object.keys(results[side][0]);
  const rows = keys.map(key => [key, ...results[side].map(r => fmt(r[key], key === 'bytes')),
    ...(builds.length > 1 && key !== 'bytes' ? [(100 * (results[side][1][key].median / results[side][0][key].median - 1)).toFixed(0) + '%'] : [])]);
  const head = ['', ...builds.map(b => b.label), ...(builds.length > 1 ? ['change'] : [])];
  const width = head.map((_, c) => Math.max(...[head, ...rows].map(r => (r[c] ?? '').length)));
  for (const r of [head, ...rows]) console.log(r.map((v, c) => (v ?? '').padEnd(width[c])).join('  '));
}
if (json) {
  writeFileSync(json, JSON.stringify({node: process.version, runs, builds: builds.map(({label, commit}) => ({label, commit})), results}, null, 2));
}
