// Builds the Wasm modules that only the tools use, and keeps each in target/preview
// under a hash of its sources.
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');

// The useful part of a failed Cargo run: the map compiler's own lines, else what
// the build script printed, else the Rust errors.
export function cargoError({code, stderr, message}) {
  if (code === 'ENOENT') return new Error('cargo was not found: install rustup, see docs/development.md');
  const text = String(stderr || message).replace(/^ *note: run with `RUST_BACKTRACE[^]*/m, '');
  const found = /^ *\w+ sources:\n([^]*)/m.exec(text) ?? /^ *--- stderr\n([^]*)/m.exec(text);
  return new Error((found?.[1] ?? text).replace(/^ {2}/gm, '').trim().slice(0, 8000));
}

export const rustFiles = folder => readdirSync(join(root, folder), {recursive: true}).filter(file => file.endsWith('.rs')).sort().map(file => folder + '/' + file);

// The module `name` for the sources as they are now. inputs: the files that it is
// built from, besides Cargo's own. options: more for `cargo build`. what: its name in
// an error.
export function cachedWasm({name, what, inputs, target, options}) {
  const hash = createHash('sha256');
  for (const file of ['Cargo.toml', 'Cargo.lock', '.cargo/config.toml', 'rust-toolchain.toml', ...inputs])
    hash.update(file + '\0').update(readFileSync(join(root, file))).update('\0');
  const dir = join(root, 'target/preview'), prefix = name + '-', file = join(dir, prefix + hash.digest('hex').slice(0, 32) + '.wasm');
  if (existsSync(file)) return readFileSync(file);
  try {
    execFileSync('cargo', ['build', '--locked', '--release', '--quiet', '--target-dir', join(root, target), ...options],
      {cwd: root, stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 26});
  } catch (error) {
    throw new Error(what + ' does not build:\n' + cargoError(error).message);
  }
  const wasm = readFileSync(join(root, target, `wasm32-unknown-unknown/release/${name}.wasm`));
  // Another tool may read or build at the same time, so rename it into place.
  mkdirSync(dir, {recursive: true});
  for (const old of readdirSync(dir)) if (old.startsWith(prefix) && old.endsWith('.wasm') && join(dir, old) !== file) rmSync(join(dir, old), {force: true});
  const draft = `${file}.${randomUUID()}`;
  writeFileSync(draft, wasm);
  renameSync(draft, file);
  return wasm;
}
