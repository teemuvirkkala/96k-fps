// Prints the build's size tables as Markdown for the summary of a CI run.
//   node .github/size-summary.mjs [<base size.json> [<base core size.json>]]
// Reads dist/size.json, and dist/core/size.json for the core page (#339). With
// a report of the base build it adds the differences.
import {existsSync, readFileSync} from 'node:fs';
import {BUDGET, CORE_BUDGET} from '../tools/budget.mjs';
import {readBaseline, readCurrentReport} from '../tools/compare-size.mjs';

const at = (path) => new URL('../' + path, import.meta.url).pathname;
const {components} = readCurrentReport(at('dist/size.json'), at('dist/index.html'));
const [, , game, core] = process.argv;

const bytes = (n) => n.toLocaleString('en');
const change = (now, then) => then === undefined ? 'new' : now == then ? '0' : (now > then ? '+' : '−') + bytes(Math.abs(now - then));
const row = (cells) => `| ${cells.join(' | ')} |`;

// `page` is the row with the size of the whole page.
function table(title, page, components, base, budget) {
  const size = components[page].raw;
  console.log(`## ${title}: ${bytes(size)} bytes, ${(100 * size / budget).toFixed(1)}% of ${bytes(budget)}\n`);
  if (base) console.log(`**${change(size, base[page].raw)} bytes** against the base branch.\n`);
  console.log(row(['Part', 'Raw bytes', 'Compressed', ...base ? ['Raw change', 'Compressed change'] : []]));
  console.log(row(['---', '---:', '---:', ...base ? ['---:', '---:'] : []]));
  for (const [name, {raw, packed}] of Object.entries(components)) console.log(row([
    name, bytes(raw), bytes(packed), ...base ? [change(raw, base[name]?.raw), change(packed, base[name]?.packed)] : [],
  ]));
  console.log('');
}

table('Page size', 'index.html', components, game && readBaseline(game).components, BUDGET);
const report = at('dist/core/size.json');
if (existsSync(report)) {
  // A base from before the core page builds the game instead, without this row.
  const base = core && existsSync(core) && JSON.parse(readFileSync(core, 'utf8'));
  table('Core page', 'core page', JSON.parse(readFileSync(report, 'utf8')), base?.['core page'] && base, CORE_BUDGET);
  if (core && !base?.['core page']) console.log('The base branch has no core page to compare with.\n');
}
console.log('The payload is JS and wasm compressed together, so it is smaller than the two apart.');
