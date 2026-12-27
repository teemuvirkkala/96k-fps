import {execFileSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {fixtures} from './asset-fixtures.mjs';
import {MODELS, readSettings} from './cm/pack.mjs';
import {readCurrentReport} from './compare-size.mjs';
import {OPTIMIZE, STRIP} from './wasm.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stages = ['baseline', 'reachable', 'first', 'variant', 'repeat'];
const caution = 'Dead-code elimination can hide unused generators. Compression and code layout can give zero or negative deltas. Never add costs as independent totals.';
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, {cwd, encoding: 'utf8'}).trim();

// The tools and options that a size depends on.
export function settings(cwd) {
  const version = name => JSON.parse(readFileSync(join(cwd, 'node_modules', name, 'package.json'))).version;
  return {
    node: process.version, zlib: process.versions.zlib, rust: run(cwd, 'rustc', '-V'),
    cargo: run(cwd, 'cargo', '-V'), binaryen: version('binaryen'), esbuild: version('esbuild'),
    flags: `cargo build --release --locked, wasm-opt ${[...OPTIMIZE, ...STRIP].join(' ')}, short export names, glsl-min, esbuild minify es2022, context mixing ${JSON.stringify(readSettings()[MODELS])}`,
    config: readFileSync(join(cwd, '.cargo/config.toml'), 'utf8').trim(),
    rustflags: process.env.RUSTFLAGS, encodedRustflags: process.env.CARGO_ENCODED_RUSTFLAGS,
  };
}

export function measure(cwd) {
  const config = settings(cwd);
  execFileSync(process.execPath, ['tools/build.mjs'], {cwd, stdio: 'pipe'});
  const {htmlBytes, components} = readCurrentReport(join(cwd, 'dist/size.json'), join(cwd, 'dist/index.html'));
  const {raw, packed} = components['index.html'];
  if (htmlBytes !== raw || htmlBytes !== packed) throw new Error('HTML length disagrees with size report');
  return {config, htmlBytes};
}

// The commit that a report belongs to.
export const revision = () => run(root, 'git', 'rev-parse', 'HEAD') + (run(root, 'git', 'status', '--porcelain') ? '-dirty' : '');

// Everything a build reads. Whole directories, so a new tool or recipe is never missed.
export function copySources(cwd) {
  for (const path of ['.cargo', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'package.json',
    'build.rs', 'rooms.rs', 'recipes', 'src', 'tools', 'assets', 'bench/frame']) {
    cpSync(join(root, path), join(cwd, path), {recursive: true});
  }
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction');
}

export function benchmark(id, build = measure) {
  if (!Object.hasOwn(fixtures, id)) throw new Error('Unknown fixture: ' + id);
  const fixture = fixtures[id];
  const cwd = mkdtempSync(join(tmpdir(), '96k-asset-'));
  try {
    copySources(cwd);
    const rows = [];
    let config;
    for (const stage of stages) {
      for (const [file, match, replacement] of fixture[stage]) {
        const path = join(cwd, file);
        const parts = readFileSync(path, 'utf8').split(match);
        if (parts.length !== 2) throw new Error(`${id}/${stage}: expected one match in ${file}`);
        writeFileSync(path, parts.join(replacement));
      }
      const result = build(cwd);
      config ??= result.config;
      if (!isDeepStrictEqual(config, result.config)) throw new Error('Mismatched build settings at ' + stage);
      const htmlBytes = result.htmlBytes;
      rows.push({stage, htmlBytes, delta: rows.length ? htmlBytes - rows.at(-1).htmlBytes : null});
    }
    return {id, generator: fixture.generator, config, rows};
  } finally {
    rmSync(cwd, {recursive: true, force: true});
  }
}

export function format(report) {
  const lines = [report.revision, caution];
  for (const {id, generator, config, rows} of report.fixtures) {
    lines.push(id, generator, JSON.stringify(config));
    for (const {stage, htmlBytes, delta} of rows) {
      const change = delta === null ? '' : ` (${delta > 0 ? '+' : ''}${delta} B)`;
      lines.push(`  ${stage.padEnd(10)} ${htmlBytes} B${change}`);
    }
  }
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ids = args.filter(arg => arg !== '--json');
  const report = {revision: revision(), caution, fixtures: (ids.length ? ids : Object.keys(fixtures)).map(id => benchmark(id))};
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : format(report));
}
