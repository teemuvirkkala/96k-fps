// Checks meshes, enemies and maps for check_recipes with the map compiler (build.rs). It
// also reads the weapons, which maps place, and those need the sounds.
import {readFileSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {budget, section} from '../maps.mjs';
import {compileDraft} from '../preview/drafts.mjs';

// The folder of each list in assets/maps/catalog.json.
const FOLDERS = {maps: '', templates: 'rooms/', assemblies: 'assemblies/', fixtures: 'fixtures/', themes: 'themes/'};
const CATALOG = 'maps/catalog', WEAPONS = 'weapons/catalog';

// The weapons that a map may name, as text.
const modesOf = tree => { try { return JSON.stringify(tree.read(WEAPONS).modes); } catch { /* No map can name one. */ } };

// The compiler reads the maps only once the meshes and enemies are right. Those on disk
// stand in for wrong ones, unless the maps may name others by now.
async function mistakesOf(mistakes, tree, disk, changed) {
  const parts = ['meshes', 'enemies'], names = tree => tree.paths(...parts).join();
  const hidden = changed.some(path => path.startsWith('maps/')) && names(tree) === names(disk) && mistakes.every(({file}) => parts.some(kind => file.startsWith(`assets/${kind}/`)));
  return hidden ? [...mistakes, ...await compileDraft(tree.withKindsOf(disk, parts), ({error}) => error?.mistakes ?? [])] : mistakes;
}

// tree: what to check, where kinds with mistakes of their own (`refused`) are as on disk.
// tried: the tree with all changes. map, sections: the listing to report.
export async function checkMaps({tree, tried, disk, changed, refused, map, sections = []}) {
  if (refused.some(kind => kind === 'weapons' || kind === 'sounds') && modesOf(tried) !== modesOf(disk))
    return {mistakes: [], skipped: 'the changes give the maps other weapons to name, and those have mistakes'};
  if (sections.length && map === undefined) throw new Error('sections: needs map');
  const {wrong, ...result} = await compileDraft(tree, ({draft, built, error}) => {
    if (error) {
      if (error.mistakes) return {wrong: error.mistakes};
      if (refused.length) return {mistakes: [], skipped: `the map compiler needs the ${refused.join(' and ')}, which have mistakes`};
      throw error;
    }
    if (map !== undefined && !built.maps.includes(map)) throw new Error(`map: unknown ${JSON.stringify(map)}, must be one of ${built.maps.join(', ')}`);
    const sizes = ['meshes', 'enemies'].flatMap(kind => tree.paths(kind).filter(path => !changed.length || changed.includes(path))
      .map(path => ({path: '/' + path, bytes: statSync(join(draft, `${path.slice(kind.length + 1)}.${kind === 'meshes' ? 'mesh' : 'enemy'}`)).size})));
    const catalog = tree.read(CATALOG), listed = new Set(Object.entries(FOLDERS).flatMap(([list, folder]) => (catalog[list] ?? []).map(id => `maps/${folder}${id}`)));
    return {mistakes: [], sizes,
      maps: built.maps.filter(id => map === undefined || id === map).map(id => {
        const listing = readFileSync(join(draft, id + '.txt'), 'utf8');
        return {id, budget: budget(listing), sections: [...new Set(sections)].map(name => ({name, records: section(listing, name)}))};
      }),
      warnings: changed.filter(path => path.startsWith('maps/') && path !== CATALOG && tree.has(path) && !listed.has(path))
        .map(path => ({code: 'not_listed', path: '/' + path, message: `/${CATALOG} does not list it, so no map uses it and nothing compiled it`}))};
  });
  return wrong ? {mistakes: await mistakesOf(wrong, tree, disk, changed)} : result;
}
