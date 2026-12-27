// Checks materials for check_recipes with the compiler that the build runs.
import {compileMaterial, readCatalog} from '../compile-materials.mjs';
import {fromText} from './diagnose.mjs';

const KIND = 'materials/', CATALOG = KIND + 'catalog';

// Where the message of tools/compile-materials.mjs says its mistake is.
function split(text) {
  const [, row = '', rest] = /^(?:(rows\[\d+\])(?: \w+)?: )?(.*)$/s.exec(text);
  const named = /^(?:unknown field "([^"]+)"|unknown (op)|([a-z_]\w*(?:\[\d+\])?)(?: is| has|: | must))/.exec(rest);
  const field = named?.slice(1).find(Boolean) ?? '';
  return [[row, field].filter(Boolean).join('.'), rest];
}

// tree: what to check. changed: its paths that differ from the files.
export function checkMaterials({tree, disk, changed}) {
  const mistakes = [], sizes = [], warnings = [], tryIt = run => { try { return run(); } catch (error) { mistakes.push(fromText(error.message, split)); } };
  const read = from => id => from.text(KIND + id), listed = tryIt(() => readCatalog(read(tree))) ?? [];
  // A layer has one material, and one without a layer is checked too.
  const own = tree.paths('materials').filter(path => path !== CATALOG).map(path => path.slice(KIND.length));
  for (const id of new Set([...listed, ...own])) {
    const made = tryIt(() => compileMaterial(id, read(tree)));
    if (!made || changed.length && !changed.includes(KIND + id)) continue;
    let was;
    try { was = compileMaterial(id, read(disk)).bytes.length; } catch { /* It is new, or the file has a mistake. */ }
    sizes.push({path: '/' + KIND + id, bytes: made.bytes.length, ...was !== undefined && {before: was}});
    if (listed.length && !listed.includes(id)) warnings.push({code: 'not_listed', path: '/' + KIND + id, message: `No layer of /${CATALOG} has ${id}, so the game does not show it`});
  }
  return {mistakes, sizes, warnings};
}
