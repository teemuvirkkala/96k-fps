// Checks materials for check_recipes with the compiler that the build runs.
import {compileMaterial, readCatalog, readFragment} from '../compile-materials.mjs';
import {fromText} from './diagnose.mjs';

const KIND = 'materials/', CATALOG = KIND + 'catalog', FRAGMENTS = KIND + 'fragments/';

// Where the message of tools/compile-materials.mjs says its mistake is.
function split(text) {
  // In a fragment: the row that uses it, and the mistake there.
  const [, way, inner] = /^(rows\[\d+\] → )(assets\/.*)$/s.exec(text) ?? [];
  if (way) {
    const {file, message} = fromText(inner, split);
    return [way + file, message];
  }
  const [, row = '', rest] = /^(?:(rows\[\d+\])(?: \w+)?: )?(.*)$/s.exec(text);
  const named = /^(?:unknown field "([^"]+)"|unknown (op)|([a-z_]\w*(?:\.[\w-]+|\[\d+\])*)(?: is| has|: | must))/.exec(rest);
  const field = named?.slice(1).find(Boolean) ?? '';
  return [[row, field].filter(Boolean).join('.'), rest];
}

// tree: what to check. changed: its paths that differ from the files.
export function checkMaterials({tree, disk, changed}) {
  const mistakes = [], sizes = [], warnings = [], tryIt = run => { try { return run(); } catch (error) { mistakes.push(fromText(error.message, split)); } };
  const read = from => id => from.text(KIND + id), listed = tryIt(() => readCatalog(read(tree))) ?? [];
  // A layer has one material, and one without a layer is checked too.
  const [fragments, others] = [true, false].map(within => tree.paths('materials').filter(path => path !== CATALOG && path.startsWith(FRAGMENTS) === within));
  const own = others.map(path => path.slice(KIND.length)), used = new Set();
  for (const id of new Set([...listed, ...own])) {
    const made = tryIt(() => compileMaterial(id, read(tree))), parts = made?.fragments.map(id => FRAGMENTS + id) ?? [];
    for (const path of parts) used.add(path);
    if (!made || changed.length && ![KIND + id, ...parts].some(path => changed.includes(path))) continue;
    let was;
    try { was = compileMaterial(id, read(disk)).bytes.length; } catch { /* It is new, or the file has a mistake. */ }
    sizes.push({path: '/' + KIND + id, bytes: made.bytes.length, ...was !== undefined && {before: was}});
    if (listed.length && !listed.includes(id)) warnings.push({code: 'not_listed', path: '/' + KIND + id, message: `No layer of /${CATALOG} has ${id}, so the game does not show it`});
  }
  // What a fragment makes depends on its arguments, so one that nothing uses has only its fields checked.
  for (const path of fragments) if (!used.has(path)) {
    const good = tryIt(() => readFragment(path.slice(FRAGMENTS.length), read(tree)));
    if (good && !mistakes.length) warnings.push({code: 'not_used', path: '/' + path, message: 'No material uses it, so its rows are not checked'});
  }
  return {mistakes, sizes, warnings};
}
