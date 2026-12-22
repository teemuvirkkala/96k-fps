// Compile the map sources in assets/maps and show what the build made.
//
//   npm run maps                    print each map's listing and budget
//   npm run maps -- <dir>           also copy <id>.graph, <id>.objects, <id>.decor and <id>.txt to <dir>
//
// Cargo's build script (build.rs) parses and checks the JSON in host Rust
// (src/maps.rs), so this runs the same compiler as `npm run build` and a direct
// `cargo build`, and fails with the same file and field paths.
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [dest] = process.argv.slice(2);

// stderr 'pipe' keeps the compiler's messages for the error's `stderr`.
export function compileMaps(cwd = root, stderr = 'inherit') {
  const messages = execFileSync('cargo', ['build', '--message-format=json-render-diagnostics', '--release', '--locked',
    '--target-dir', join(cwd, 'target')], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', stderr]});
  const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
    .find(m => m.reason === 'build-script-executed');
  const catalog = JSON.parse(readFileSync(join(cwd, 'assets/maps/catalog.json'), 'utf8'));
  return {out_dir, maps: catalog.maps};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let built;
  try {
    built = compileMaps();
  } catch {
    process.exit(1);
  }
  const {out_dir, maps} = built;
  if (dest) mkdirSync(dest, {recursive: true});
  for (const id of maps) {
    const text = readFileSync(join(out_dir, id + '.txt'), 'utf8');
    // The listing ends with the budget; the lowered parts follow it.
    const end = text.indexOf('Budget');
    console.log(`== ${id}\n${text.slice(0, text.indexOf('\n', end) + 1)}`);
    if (dest) for (const ext of ['graph', 'objects', 'decor', 'txt'])
      copyFileSync(join(out_dir, `${id}.${ext}`), join(dest, `${id}.${ext}`));
  }
  if (dest) console.log(`Copied ${maps.length} maps to ${dest}`);
}
