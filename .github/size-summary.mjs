// Prints the build's size table as Markdown for the summary of a CI run.
//   node .github/size-summary.mjs [<base size.json>]
// Reads dist/size.json. With a report of the base build it adds the differences.
import {BUDGET} from '../tools/budget.mjs';
import {readBaseline, readCurrentReport} from '../tools/compare-size.mjs';

const at = (path) => new URL('../' + path, import.meta.url).pathname;
const {htmlBytes, components} = readCurrentReport(at('dist/size.json'), at('dist/index.html'));
const base = process.argv[2] && readBaseline(process.argv[2]).components;

const bytes = (n) => n.toLocaleString('en');
const change = (now, then) => then === undefined ? 'new' : now == then ? '0' : (now > then ? '+' : '−') + bytes(Math.abs(now - then));
const row = (cells) => `| ${cells.join(' | ')} |`;

console.log(`## Page size: ${bytes(htmlBytes)} bytes, ${(100 * htmlBytes / BUDGET).toFixed(1)}% of ${bytes(BUDGET)}\n`);
if (base) console.log(`**${change(htmlBytes, base['index.html'].raw)} bytes** against the base branch.\n`);
console.log(row(['Part', 'Raw bytes', 'Compressed', ...base ? ['Raw change', 'Compressed change'] : []]));
console.log(row(['---', '---:', '---:', ...base ? ['---:', '---:'] : []]));
for (const [name, {raw, packed}] of Object.entries(components)) console.log(row([
  name, bytes(raw), bytes(packed), ...base ? [change(raw, base[name]?.raw), change(packed, base[name]?.packed)] : [],
]));
console.log('\nThe payload is JS and wasm compressed together, so it is smaller than the two apart.');
