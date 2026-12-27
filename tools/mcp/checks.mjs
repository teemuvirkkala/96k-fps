// The one tool that checks recipes of any kind, with the changes of a call. An entry
// point gives checks() the same descriptors as discovery() in recipes.mjs. Those of
// kinds that can be checked have a `compiler`, which several kinds may share:
//   name        what a reply calls it
//   reads       the kinds whose changes it checks, its own and those that these name
//   cargo       whether it may start Cargo
//   run({tree, tried, disk, changed, refused, ...}) returns {mistakes, sizes, limits, maps,
//               warnings, skipped}. tools/check/ has them all
// Compilers run in the order of the descriptors, so one that needs another comes behind
// it. `properties` of a descriptor are arguments of the tool that its compiler gets.
import {RecipeError} from '../changes.mjs';
import {diagnose, withIndex} from '../check/diagnose.mjs';
import {tryRecipes} from '../recipe-tree.mjs';
import {BASE_HASHES, changesOf} from './schemas.mjs';
import {mapLine, number, shortened, text} from './tool.mjs';

// What one reply has room for.
const MISTAKES = 40, MESSAGE = 1200, LISTING = 7000, SIZES = 60;

const cut = message => message.length > MESSAGE ? message.slice(0, MESSAGE) + '…' : message;
const listed = names => names.join(', ') || 'none';

function invalid(errors, more = {}) {
  const shown = errors.slice(0, MISTAKES).map(one => ({...one, message: cut(one.message)})), left = errors.length - shown.length;
  const lines = shown.map(({code, index, path, message}) => `- ${code}${index === undefined ? '' : ` in changes[${index}]`}${path ? ` at ${path}` : ''}: ${message}`);
  return {content: [text([`Not valid: ${errors.length} mistake${errors.length === 1 ? '' : 's'}`, ...lines, ...left ? [`and ${left} more`] : [],
    ...(more.skipped ?? []).map(({compiler, why}) => `Not checked: ${compiler}, because ${why}`)].join('\n'))],
  structuredContent: {valid: false, errors: shown, ...left && {moreErrors: left}, ...more}};
}

export function checks(descriptors) {
  const compilers = [...new Set(descriptors.flatMap(({compiler}) => compiler ?? []))], kinds = descriptors.map(({kind}) => kind);
  const propertiesOf = one => Object.assign({}, ...descriptors.map(({compiler, properties}) => compiler === one ? properties : {}));

  async function check({changes, baseHashes, ...options}) {
    let trees;
    try {
      trees = await tryRecipes({changes, baseHashes}, {kinds: descriptors});
    } catch (error) {
      if (error instanceof RecipeError) return invalid(error.diagnostics);
      throw error;
    }
    const {disk, tried, changed, touched, unchanged, idle} = trees, all = !changes?.length;
    const wanted = compilers.filter(one => all && !Object.keys(options).length || trees.kinds.some(kind => one.reads.includes(kind)) ||
      Object.keys(options).some(name => Object.hasOwn(propertiesOf(one), name)));
    const errors = [], skipped = [], refused = new Set(), found = {sizes: [], limits: [], maps: [], warnings: []};
    for (const one of wanted) {
      // A mistake in the weapons does not hide those in the maps.
      const {name, run} = one, others = [...refused], tree = others.length ? tried.withKindsOf(disk, others) : tried, properties = propertiesOf(one);
      const own = Object.fromEntries(Object.entries(options).filter(([name]) => Object.hasOwn(properties, name)));
      const result = await run({...own, tree, tried, disk, changed, refused: others});
      if (result.skipped) skipped.push({compiler: name, why: result.skipped});
      const mistakes = diagnose(result.mistakes, tree);
      errors.push(...withIndex(mistakes, touched));
      if (mistakes.length || result.skipped) for (const kind of new Set([name, ...mistakes.flatMap(({path}) => path?.split('/')[1] ?? [])])) if (kinds.includes(kind)) refused.add(kind);
      for (const list of Object.keys(found)) found[list].push(...result[list] ?? []);
    }
    const checked = wanted.map(({name}) => name).filter(name => !skipped.some(({compiler}) => compiler === name));
    const about = {changed: changed.map(path => '/' + path), checked, ...skipped.length && {skipped}};
    if (errors.length) return invalid(errors, about);

    const warnings = [...idle.map(index => ({code: 'no_change', index, path: changes[index].path, message: 'The value is the same as before'})),
      ...unchanged.map(path => ({code: 'no_change', path: '/' + path, message: 'After all changes it is as on disk'})), ...found.warnings];
    // Sections share the room of a reply.
    const maps = found.maps.map(({sections, ...map}) => ({...map, ...sections.length && {sections: shortened(sections, LISTING, name => `ask for ${name} alone`)}}));
    const sizes = found.sizes.slice(0, SIZES), left = found.sizes.length - sizes.length;
    const lines = [`Valid. Checked: ${listed(checked)}`, ...skipped.map(({compiler, why}) => `Not checked: ${compiler}, because ${why}`),
      ...all ? [] : [`Changed: ${listed(about.changed)}`],
      ...warnings.map(({code, index, path, message}) => `Warning ${code}${index === undefined ? '' : ` in changes[${index}]`} at ${path}: ${message}`),
      ...sizes.length ? ['Compiled sizes, which the page packs further (measure_cost measures that):', ...sizes.map(({path, bytes, before, note}) =>
        `${path}: ${before === undefined || before === bytes ? '' : `${number(before)} → `}${number(bytes)} bytes${note ? `, ${note}` : ''}`), ...left ? [`and ${left} more`] : []] : [],
      ...found.limits.map(({what, used, limit}) => `${what}: ${number(used)}/${number(limit)}`), ...maps.map(({id, budget}) => mapLine(id, budget)),
      ...maps.flatMap(({sections = []}) => sections.map(({name, records}) => `\n${name}:\n${records.join('\n') || 'none'}`))];
    return {content: [text(lines.join('\n'))], structuredContent: {valid: true, ...about, warnings, sizes, ...left && {moreSizes: left}, limits: found.limits, ...maps.length && {maps}}};
  }

  return {
    check_recipes: {
      description: `Checks recipes of any kind (${listed(kinds)}) with the compilers that the build runs, together with what uses them, and draws nothing. Give changes to try them: no file changes. ` +
        'Returns every mistake that the compilers find, with a code, the path of the field and the change behind it, or the compiled sizes and what is used of the limits. ' +
        'The same changes go to every preview and to measure_cost. Without changes it checks the files.',
      cargo: compilers.some(({cargo}) => cargo),
      guide: {when: 'To check changes to any recipes before you look at them or edit a file', say: 'check_recipes'},
      properties: {changes: changesOf(kinds), baseHashes: BASE_HASHES, ...Object.assign({}, ...compilers.map(propertiesOf))},
      run: check,
    },
  };
}
