// Prints the build's size tables as Markdown for the summary of a CI run.
//   node .github/size-summary.mjs [<base size.json> [<base core size.json> [<base minimal size.json>
//       [<base walkable size.json> [<base interior size.json>]]]]]
// Reads dist/size.json, dist/core/size.json for the core page (#339), dist/minimal/size.json
// for the minimal page (#361), dist/walkable/size.json for the walkable page (#380) and
// dist/interior/size.json for the interior page, which has no limit. With
// a report of the base build it adds the differences.
import {existsSync, readFileSync} from 'node:fs';
import {BUDGET, CORE_BUDGET, MINIMAL_BUDGET, WALKABLE_BUDGET} from '../tools/budget.mjs';
import {readBaseline, readCurrentReport} from '../tools/compare-size.mjs';

const at = (path) => new URL('../' + path, import.meta.url).pathname;
const {components} = readCurrentReport(at('dist/size.json'), at('dist/index.html'));
const [, , game, core, minimal, walkable, interior] = process.argv;

const bytes = (n) => n.toLocaleString('en');
const change = (now, then) => then === undefined ? 'new' : now == then ? '0' : (now > then ? '+' : '−') + bytes(Math.abs(now - then));
const row = (cells) => `| ${cells.join(' | ')} |`;

// `page` is the row with the size of the whole page.
function table(title, page, components, base, budget) {
  const size = components[page].raw;
  console.log(`## ${title}: ${bytes(size)} bytes${budget < Infinity ? `, ${(100 * size / budget).toFixed(1)}% of ${bytes(budget)}` : ''}\n`);
  if (base) console.log(`**${change(size, base[page].raw)} bytes** against the base branch.\n`);
  console.log(row(['Part', 'Raw bytes', 'Compressed', ...base ? ['Raw change', 'Compressed change'] : []]));
  console.log(row(['---', '---:', '---:', ...base ? ['---:', '---:'] : []]));
  for (const [name, {raw, packed}] of Object.entries(components)) console.log(row([
    name, bytes(raw), bytes(packed), ...base ? [change(raw, base[name]?.raw), change(packed, base[name]?.packed)] : [],
  ]));
  console.log('');
}

table('Page size', 'index.html', components, game && readBaseline(game).components, BUDGET);
for (const [name, saved, budget] of [['core', core, CORE_BUDGET], ['minimal', minimal, MINIMAL_BUDGET], ['walkable', walkable, WALKABLE_BUDGET], ['interior', interior, Infinity]]) {
  const report = at(`dist/${name}/size.json`), page = name + ' page';
  if (!existsSync(report)) continue;
  // A base from before the page builds the game instead, without this row.
  const base = saved && existsSync(saved) && JSON.parse(readFileSync(saved, 'utf8'));
  table(page[0].toUpperCase() + page.slice(1), page, JSON.parse(readFileSync(report, 'utf8')), base?.[page] && base, budget);
  if (saved && !base?.[page]) console.log(`The base branch has no ${page} to compare with.\n`);
}
console.log('The parts of the game add up to its page. The other pages compress JS and wasm together, so their payload is smaller than the two apart.');
