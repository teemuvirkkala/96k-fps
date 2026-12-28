// Which checks a CI run can leave out, as the same ones have passed before (docs/development.md#what-ci-runs).
//   node .github/checks.mjs tested   whether a pull request passed with exactly this code
//   node .github/checks.mjs plan     the same, and the browser checks to run. Needs `npm run build:pages`
// Both write outputs for the workflow. A check that passes leaves an artifact named after a hash of all that it
// depends on, its marker. Artifacts are found by name in every run, where a cache of a pull request
// is out of reach for main. So a check is compared with what has passed and not with the base branch,
// which may be broken. Markers expire with their artifacts, and the check then runs again.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFileSync, readFileSync} from 'node:fs';

const root = new URL('../', import.meta.url).pathname;

const SHOTS = 'dist/shots/';
// page: the built files that it opens. tools: the scripts that it runs, whose imports count too.
// sources: it builds from the sources itself, so these count as well.
export const CHECKS = [
  // Software WebGL takes seconds a frame, so the two viewports run apart: a desktop and a Pixel 7 (ADR-0001).
  {check: 'shot-desktop', page: ['index.html'], tools: ['tools/shot.mjs'], run: 'npm run shot -- --only desktop', shots: SHOTS},
  {check: 'shot-phone', page: ['index.html'], tools: ['tools/shot.mjs'], run: 'npm run shot -- --only phone', shots: SHOTS},
  // The core page on both viewports (#339), the minimal page with its pixels checked (#361), and
  // the walkable page (#380).
  {check: 'core', page: ['core/index.html'], tools: ['tools/shot-pages.mjs'], run: 'npm run shot:core', shots: SHOTS},
  {check: 'minimal', page: ['minimal/index.html'], tools: ['tools/shot-pages.mjs'], run: 'npm run shot:minimal', shots: SHOTS},
  {check: 'walkable', page: ['walkable/index.html'], tools: ['tools/shot-pages.mjs'], run: 'npm run shot:walkable', shots: SHOTS},
  // The interior page, once its light has settled. Its frames are the slowest, and get more time as a slow runner needs it.
  {check: 'interior-desktop', page: ['interior/index.html'], tools: ['tools/shot-pages.mjs'], run: 'npm run shot:interior -- --only desktop', minutes: 25, shots: SHOTS},
  {check: 'interior-phone', page: ['interior/index.html'], tools: ['tools/shot-pages.mjs'], run: 'npm run shot:interior -- --only phone', minutes: 25, shots: SHOTS},
  // The texture worker's cases that need a browser (ADR-0056).
  {check: 'worker', page: ['index.html'], tools: ['tools/worker-faults.mjs'], run: 'npm run test:worker'},
  // The phones' test pages: their shaders, and one run each. frame-test.yml draws every run.
  {check: 'frame-test', page: ['index.html', 'bench/index.html'], tools: ['tools/frame-bench.mjs', 'tools/frame-shaders.mjs'], run: 'npm run test:frame-bench -- --short', shots: SHOTS},
  {check: 'frame-test-interior', page: ['interior/index.html', 'interior/bench/index.html'], tools: ['tools/frame-bench.mjs', 'tools/frame-shaders.mjs'], run: 'npm run test:frame-bench -- --short --interior', shots: SHOTS},
  // Each room's list of lamps against a loop over all of them (ADR-0106), in two places: the Rust tests check the lists themselves.
  {check: 'lamps', page: ['index.html'], tools: ['tools/shot.mjs'], run: 'npm run shot -- --lamps --quick', shots: SHOTS},
  // The room's light on the weapon (ADR-0063), in a diagnostics page that it builds.
  {check: 'weapon-light', page: ['index.html'], tools: ['tools/shot.mjs'], sources: true, run: 'npm run shot:weapon-light', shots: SHOTS},
  // The recipe server's pictures that need a browser: plants, and the level against another revision (#343).
  {check: 'tool-pictures', page: ['index.html'], tools: ['test/mcp.test.mjs', 'test/view-level.test.mjs'], sources: true,
    run: 'node --test --test-name-pattern=plant test/mcp.test.mjs && node --test test/view-level.test.mjs'},
];

// The values that Rust and JS share, and what reads them, for the build too. A value that changes is
// in the page that uses it, and most changes here are a value of one page's own, so these count for none.
const IN_PAGES = ['src/layout.rs', 'tools/layout.mjs'];
// What the diagnostics page and the recipe server are made of, without the other pages and the tools
// that only other checks run.
const SOURCES = ['.mcp.json', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', '.cargo', 'build.rs', 'rooms.rs', 'recipes', 'assets', 'src', 'tools', 'bench/frame'];
const OTHERS = /^src\/applications\/(core|minimal|walkable|interior)\/|(^|\/)tests\/|\.md$|^tools\/(shot|shot-browser|shot-pages|frame-bench|frame-shaders|interior-bench|worker-faults)\.mjs$/;
export const isSource = (file) => !OTHERS.test(file);

// The version is in the title alone, and a new one changes nothing that a check looks at.
export const withoutVersion = (html) => html.replace(/<title>[^<]*<\/title>/, '');

// The name of a check's marker. read(file) gives a file's text, one character a byte. imports(file) lists a script and
// all that it imports, and sources() the files that count for a check that builds.
export async function markerOf({check, page, tools, sources: builds, run}, {read, imports, sources}) {
  const hash = createHash('sha256'), add = (name, text) => hash.update(`${name}\0${text.length}\0`).update(text, 'latin1');
  const {scripts, devDependencies} = JSON.parse(read('package.json'));
  add('run', run);
  for (const [, name] of run.matchAll(/npm run ([\w:-]+)/g)) add(name, scripts[name]);
  add('packages', JSON.stringify(devDependencies));
  for (const file of page) add(file, withoutVersion(read('dist/' + file)));
  const files = new Set((await Promise.all(tools.map(imports))).flat());
  if (builds) for (const file of sources()) if (isSource(file)) files.add(file);
  // The workflow has the browser's version and all steps before the check.
  for (const file of ['.github/workflows/ci.yml', ...[...files].filter((file) => !IN_PAGES.includes(file)).sort()]) add(file, read(file));
  return `passed-${check}-${hash.digest('hex').slice(0, 24)}`;
}

// The marker of a run in which everything passed with these files.
export const testedMarker = (tree) => 'tested-' + tree;

// Whether a marker of this name counts, from GitHub's list of artifacts with it. A fork's workflow
// can write any marker, so only the repository's own do.
export const counts = ({artifacts}) => artifacts.some(({expired, workflow_run: run}) => !expired && !!run && run.repository_id === run.head_repository_id);

async function passed(name) {
  const {GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN} = process.env;
  try {
    const answer = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/artifacts?per_page=100&name=${name}`,
      {headers: {authorization: 'Bearer ' + GITHUB_TOKEN, accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(20000)});
    if (!answer.ok) throw Error('HTTP ' + answer.status);
    return counts(await answer.json());
  } catch (error) {
    // Without an answer the check runs.
    console.log(`::warning::Cannot look for ${name}: ${error.message}`);
    return false;
  }
}

// The files of the repository that a check depends on.
export const files = {
  read: (file) => readFileSync(root + file, 'latin1'),
  async imports(file) {
    const {build} = await import('esbuild');
    const {metafile} = await build({entryPoints: [file], absWorkingDir: root, bundle: true, write: false, metafile: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'error'});
    return Object.keys(metafile.inputs);
  },
  sources: () => execFileSync('git', ['ls-files', '-z', ...SOURCES], {cwd: root, encoding: 'utf8'}).split('\0').filter(Boolean),
};

if (import.meta.url == `file://${process.argv[1]}`) {
  const output = (name, value) => { console.log(`${name}=${value}`); appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`); };
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {cwd: root, encoding: 'utf8'}).trim();
  // Only main leaves everything out: there the pull request has just run the same code.
  const tested = process.env.GITHUB_EVENT_NAME == 'push' && await passed(testedMarker(tree));
  output('tested', tested);
  if (process.argv[2] == 'plan') {
    output('marker', testedMarker(tree));
    const plan = tested ? [] : await Promise.all(CHECKS.map(async (check) => {
      const marker = await markerOf(check, files);
      return {...check, marker, done: await passed(marker)};
    }));
    output('browser', JSON.stringify(plan.filter(({done}) => !done).map(({check, run, minutes, shots, marker}) => ({check, run, minutes, shots, marker}))));
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, tested ? 'A pull request has passed with exactly this code, so no test runs again.\n' :
      `Browser checks: ${plan.map(({check, done}) => done ? `~~${check}~~` : check).join(', ')}. Those struck out have passed with the same page and tools.\n`);
  }
}
