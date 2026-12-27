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
// draft: a folder with a copy of assets/, src/ and tools/ to read in place of these
// (tools/preview/drafts.mjs). Its assets/maps also gets the listings. Such a run has
// a target folder of its own, so no other build can pick up its output, and skips
// making the Wasm, which nobody needs.
export function compileMaps(cwd = root, stderr = 'inherit', draft) {
  const messages = execFileSync('cargo', [draft ? 'check' : 'build', '--message-format=json-render-diagnostics', '--release', '--locked',
    '--target-dir', join(cwd, draft ? 'target/map-draft' : 'target')],
  {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', stderr], env: draft ? {...process.env, RECIPES_DIR: draft, MAPS_DIR: join(draft, 'assets/maps')} : process.env});
  const {out_dir} = messages.trim().split('\n').map(line => JSON.parse(line))
    .find(m => m.reason === 'build-script-executed');
  const folder = join(draft ?? cwd, 'assets/maps'), catalog = JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8'));
  return {out_dir: draft ? folder : out_dir, maps: catalog.maps};
}

// The folder of each list in assets/maps/catalog.json.
export const FOLDERS = {maps: '', templates: 'rooms/', assemblies: 'assemblies/', fixtures: 'fixtures/', fixtureTemplates: 'fixture-templates/', themes: 'themes/'};

// The records of a listing that belong to each section.
export const SECTIONS = {
  rooms: ['ROOM', 'SEALED', 'JOIN', 'LIFT', 'WINDOW', 'CORRIDOR', 'STAIRS', 'RAMP', 'BRIDGE'],
  lights: ['LIGHT', 'LAMPS', 'WARNING', 'LIGHTS'],
  routes: ['SPAWN', 'STATE', 'ROUTE', 'CLOSED'],
  skipped: ['SKIPPED'],
};

// A section's records as the compiler wrote them. A record's further lines are indented.
export function section(listing, name) {
  return [...listing.matchAll(/^([A-Z]+) .*(?:\n .*)*/gm)].filter(([, kind]) => SECTIONS[name].includes(kind)).map(([record]) => record);
}

// What the map uses and what the runtime has room for: [{what, used, limit}].
export function budget(listing) {
  const [used, limits] = ['Budget', 'Limits'].map(name =>
    [...new RegExp(`^${name} \\{ (.*) \\}$`, 'm').exec(listing)[1].matchAll(/(\w+): (\d+)/g)]);
  return used.map(([, what, n], i) => ({what, used: +n, limit: +limits[i][2]}));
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
    // The listing ends with the budget and its limits; the lowered parts follow them.
    const end = text.indexOf('\nLimits') + 1;
    console.log(`== ${id}\n${text.slice(0, text.indexOf('\n', end) + 1)}`);
    if (dest) for (const ext of ['graph', 'objects', 'decor', 'txt'])
      copyFileSync(join(out_dir, `${id}.${ext}`), join(dest, `${id}.${ext}`));
  }
  if (dest) console.log(`Copied ${maps.length} maps to ${dest}`);
}
