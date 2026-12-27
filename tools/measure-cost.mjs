// What a change to the recipes costs in the page, for tools/mcp.mjs. The real build
// measures it, with the changes in a copy of the sources, because what something costs
// depends on the rest of the page (docs/adr/0025-asset-size.md). See docs/wasm-preview.md.
import {readFileSync, readdirSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BUDGET} from './budget.mjs';
import {applyChanges} from './changes.mjs';
import {recipeText} from './recipe-documents.mjs';
import {keptBuilds} from './two-builds.mjs';

const ASSETS = resolve(fileURLToPath(import.meta.url), '../../assets');

// changes: as for applyChanges(), to documents named by their path in assets/, without
// .json. Returns the page's bytes before and after, whether both are the same page, and
// how many are left of the budget, less than 0 over it.
export async function measureCost({changes}) {
  const known = readdirSync(ASSETS, {recursive: true}).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5).replaceAll('\\', '/'))
    // Those of the core page are not in the game's.
    .filter(id => !id.startsWith('core-page/')).sort();
  const folders = new Set(known.map(id => dirname(id))), read = id => JSON.parse(readFileSync(join(ASSETS, id + '.json'), 'utf8'));
  const documents = applyChanges(changes, {known, read, isNew: id => folders.has(dirname(id)) && /\/[a-z][\w-]*$/.test(id), removable: true, named: id => '/' + id});
  // One that ends up as it was would only be written in another way.
  const files = Object.entries(documents)
    .filter(([id, document]) => document === null ? known.includes(id) : !known.includes(id) || JSON.stringify(document) !== JSON.stringify(read(id)))
    .map(([id, document]) => [`assets/${id}.json`, document && recipeText(document)]);
  const [old, now] = await keptBuilds('page', [{}, files.length ? {files: Object.fromEntries(files)} : {}], 'measure_cost');
  return {before: old.html.length, after: now.html.length, same: old.html.equals(now.html), left: BUDGET - now.html.length};
}

const number = value => value.toLocaleString('en-US');

export function costText({before, after, same, left}) {
  const difference = after - before;
  return [
    `page: ${number(before)} → ${number(after)} bytes (${difference > 0 ? '+' : ''}${number(difference)}), ` +
      (left < 0 ? `${number(-left)} over the budget of ${number(BUDGET)}: it does not build` : `${number(left)} left of ${number(BUDGET)}`),
    ...same ? ['It is byte for byte the same page.'] : [],
    'Costs do not add up, since the page is packed as a whole: measure changes that belong together in one call. The first use of a feature can cost more than the next.',
  ].join('\n');
}
