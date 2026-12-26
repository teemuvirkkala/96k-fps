// What a change does to everything that the game generates, by name, against any
// git revision (#342). See docs/development.md#compare-with-a-revision.
//
//   npm run compare-builds                             against where the branch left main
//   npm run compare-builds -- <revision>               against a commit, branch or tag
//   npm run compare-builds -- --parts level,weapons    only these, with longer lists
//   npm run compare-builds -- --all                    every line of every list
//
// tools/two-builds.mjs builds both sides, each with its own tools and recipes.
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compareCompiled, compareEnemies, compareIsland, compareMaterials, compareMusic, comparePage, comparePlants, compareSounds} from './compare-content.mjs';
import {listed, reportLevels} from './compare-level.mjs';
import {reportWeapons} from './compare-weapons.mjs';
import {buildBoth} from './two-builds.mjs';

// The text of a test as it is now, which records values of the weapons.
const test = file => {
  const path = fileURLToPath(new URL('../' + file, import.meta.url));
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
};

const COMPARE = {
  materials: compareMaterials, plants: comparePlants, enemies: compareEnemies, sounds: compareSounds, music: compareMusic, island: compareIsland,
  level: reportLevels, weapons: (old, now, names, options) => reportWeapons(old, now, names, {...options, test}), compiled: compareCompiled, page: comparePage,
};
export const PARTS = Object.keys(COMPARE);

const LINES = 8; // of a list, unless the call names its part
const NAMES = 8; // of a kind in the first line
const ROOM = 9900; // bytes of a reply
const NOTE = 'Code and shaders are not compared, only the bytes of the page.';
const size = text => Buffer.byteLength(text) + 1;

// Texts in at most `room` bytes together. The short ones keep all their lines, and
// a longer one says how many it lost. more(i): how to see the rest of text i.
export function fit(texts, room, more) {
  const kept = [];
  for (const [n, i] of texts.map((_, i) => i).sort((a, b) => size(texts[a]) - size(texts[b])).entries()) {
    const share = Math.floor(room / (texts.length - n)), lines = texts[i].split('\n');
    let left = lines.length;
    if (size(texts[i]) > share) {
      const note = count => `(${count} of ${lines.length} lines left out${more(i)})`;
      let spare = share - size(note(lines.length));
      left = lines.findIndex(line => (spare -= size(line)) < 0);
      if (left < 0) left = lines.length;
      lines.splice(left, Infinity, note(lines.length - left));
    }
    kept[i] = lines.join('\n');
    room -= size(kept[i]);
  }
  return kept;
}

// The names in the first line, and no more than NAMES of a kind.
function shortened(names) {
  return Object.entries(Object.groupBy(names, name => name.split(' ')[0])).flatMap(([kind, those]) =>
    those.length > NAMES ? [...those.slice(0, NAMES), `${those.length - NAMES} more of ${kind}`] : those);
}

// sides: as from buildBoth(). parts: only these, and all that they have to say.
// all: without a limit on the length of the reply.
export function reportBuilds([old, now], {parts, all = false} = {}) {
  const names = [old.name, now.name], found = [], left = [];
  for (const part of PARTS.filter(part => parts?.includes(part) ?? true)) {
    const [a, b] = [old, now].map(side => side.parts[part] ?? {error: 'this tool has no reader for it'}), missing = [a, b].findIndex(({error}) => error);
    if (missing >= 0) {
      left.push(`${part}, which ${names[missing]} does not give: ${[a, b][missing].error}`);
      continue;
    }
    const more = `: npm run compare-builds -- ${old.name} --parts ${part} --all`;
    found.push({part, more, ...COMPARE[part](a.value, b.value, names, {limit: all || parts ? Infinity : LINES, more})});
  }
  const changed = found.filter(({changed}) => changed), repainted = changed.some(({part}) => part === 'materials');
  // Light that surfaces throw back follows from their materials.
  let named = changed.flatMap(({names}) => names).filter(name => !(name === 'bounce light' && repainted));
  // Compiled files and the page follow from the others, so they only count alone.
  if (!named.length) named = changed.map(({part}) => part === 'compiled' ? 'compiled files' : part).slice(0, 1);
  // These two say themselves what they leave out.
  const own = ({part}) => part === 'level' || part === 'weapons';
  const quiet = found.filter(result => !result.changed && !(own(result) && result.left.length)).map(({part}) => part);
  const shown = found.filter(({part}) => parts || part === 'page' || !quiet.includes(part));
  const kept = parts ? [] : quiet.filter(part => part !== 'page'), page = !parts || parts.includes('page');
  const head = named.length ? [`changed since ${names[0]}: ${shortened(named).join(', ')}`, ''] : [];
  const tail = [...kept.length ? [`same: ${listed(kept.map(part => part === 'compiled' ? 'compiled files' : part))}`] : [], ...left.map(what => `not compared: ${what}`),
    ...found.filter(result => !own(result)).flatMap(({left}) => left.map(what => `not compared: ${what}`)), ...page ? [NOTE] : []];
  // The page comes first if nothing else differs.
  if (!changed.length) shown.reverse();
  const texts = shown.map(({text}) => text);
  const sections = all ? texts : fit(texts, ROOM - [...head, ...tail].reduce((sum, line) => sum + size(line), 0) - texts.length, i => shown[i].more);
  return [...head, sections.join(changed.length ? '\n\n' : '\n'), ...tail.length && changed.length ? [''] : [], ...tail].filter((line, i) => i || line).join('\n');
}

// Compares the working tree with a revision and returns the report.
export const compareBuilds = async ({revision, ...options} = {}) => reportBuilds(await buildBoth(revision), options);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), at = args.indexOf('--parts'), [, list] = at < 0 ? [] : args.splice(at, 2);
  const parts = list?.split(','), names = args.filter(arg => arg !== '--all');
  try {
    if (names.length > 1 || names[0]?.startsWith('-') || at >= 0 && !list) throw new Error('Usage: npm run compare-builds -- [revision] [--parts <part>,...] [--all]');
    const unknown = parts?.find(part => !PARTS.includes(part));
    if (unknown !== undefined) throw new Error(`--parts: unknown ${JSON.stringify(unknown)}, must be some of ${PARTS.join(', ')}`);
    console.log(await compareBuilds({revision: names[0], parts, all: args.includes('--all')}));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
