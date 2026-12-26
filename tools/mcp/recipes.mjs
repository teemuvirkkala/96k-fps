// The tools that find recipes and say how they are written. They read files and need no
// build. An entry point gives discovery() what its other modules export, one for each
// kind of recipe that it serves:
//   kind        the folder in assets/
//   describe()  the description of tools/recipe-format.mjs, or a promise of it
import {readFileSync} from 'node:fs';
import {documentPaths, entriesOf, readRecipeAt, shapeOf} from '../recipe-documents.mjs';
import {inWords, partsOf} from '../recipe-format.mjs';
import {text} from './tool.mjs';

// Documents in one reply of list_recipes, and names within one of them.
const PAGE = 50, NAMES = 100;
// The bytes of JSON that describe_recipe adds to what a call asks for.
const ROOM = 10_000;

// What host Rust says about its formats, which `npm run schemas` keeps in files.
export const fromRust = kind => ({kind, describe: () => JSON.parse(readFileSync(new URL(`../../recipes/schemas/${kind}.json`, import.meta.url), 'utf8'))});

const WHEN = 'To find recipes, and the format of each kind before you write one';
const show = JSON.stringify;
const places = ({path, when}) => (path === '*' ? 'any other ID' : path.replace('*', '<id>')) + (when ? ` with \`${when}\`` : '');
const shortly = entries => Object.entries(entries).map(([name, about]) => `- ${name}: ${about}`);

export function discovery(descriptors) {
  const byKind = new Map(descriptors.map(({kind, describe}) => [kind, describe])), kinds = [...byKind.keys()];
  if (byKind.size !== descriptors.length) throw new Error('Two modules describe the same kind of recipe');
  const kindIs = description => ({type: 'string', enum: kinds, description});

  async function overview() {
    const found = await Promise.all([...byKind].map(async ([kind, describe]) => ({kind, documents: documentPaths(kind).length, about: (await describe()).about})));
    return {content: [text(found.map(({kind, documents, about}) => `${kind} (${documents}): ${about}`).join('\n'))], structuredContent: {kinds: found}};
  }

  async function list({kind, after}) {
    if (kind === undefined) {
      if (after !== undefined) throw new Error('after: needs kind');
      return overview();
    }
    const description = await byKind.get(kind)(), all = documentPaths(kind);
    // It need not exist any more, so files may come and go between two pages.
    const left = after === undefined ? all : all.filter(path => path > after), page = left.slice(0, PAGE);
    const documents = page.map(path => {
      try {
        const {document} = readRecipeAt(path), shape = shapeOf(description, path, document), names = entriesOf(description.shapes[shape], document);
        return {path, ...typeof document?.id === 'string' && {id: document.id}, ...shape && {shape}, ...names.length && {names: names.slice(0, NAMES)},
          ...names.length > NAMES && {moreNames: names.length - NAMES}};
      } catch (error) {
        return {path, error: error.message};
      }
    });
    const next = left.length > page.length ? page.at(-1) : undefined;
    const lines = documents.map(({path, shape, names, moreNames, error}) => path + (error ? `  cannot be read: ${error}` :
      `  ${shape ?? 'no known shape'}${names ? ': ' + names.join(', ') : ''}${moreNames ? ` and ${moreNames} more, in the document` : ''}`));
    return {content: [text([`${kind}: ${all.length} document${all.length === 1 ? '' : 's'}`, ...lines, ...next ? [`${left.length - page.length} more: call again with "after":${show(next)}`] : []].join('\n'))],
      structuredContent: {kind, total: all.length, documents, ...next && {next}}};
  }

  async function get({path}) {
    const kind = path.split('/')[0];
    if (!byKind.has(kind)) throw new Error(`path: ${show(path)} must start with one of ${kinds.map(kind => kind + '/').join(', ')}, as list_recipes gives it`);
    const all = documentPaths(kind);
    if (!all.includes(path)) {
      const name = path.split('/').at(-1), near = all.filter(other => other.split('/').at(-1) === name.replace(/\.json$/, ''));
      throw new Error(`path: unknown ${show(path)}, ${near.length || all.length <= PAGE ? `must be one of ${(near.length ? near : all).join(', ') || 'none'}` : `see list_recipes with kind ${show(kind)}`}`);
    }
    const {text: source, hash, document} = readRecipeAt(path), shape = shapeOf(await byKind.get(kind)(), path, document);
    return {content: [text(`assets/${path}.json, sha256 ${hash}${shape ? `. Its format: describe_recipe with kind ${show(kind)} and name ${show(shape)}` : ''}`), text(source)],
      structuredContent: {path, hash, kind, ...shape && {shape}, document}};
  }

  async function describe({kind, name}) {
    const {about, rules, shapes, parts} = await byKind.get(kind)();
    const last = part => part.split('.').at(-1), size = entry => show(entry).length;
    // Without a name everything, if that is little.
    const whole = name === undefined && size([shapes, parts]) <= ROOM;
    const chosen = all => Object.keys(all).filter(key => whole || key === name || last(key) === name);
    const asked = {shapes: chosen(shapes), parts: chosen(parts)};
    if (name !== undefined && !asked.shapes.length && !asked.parts.length)
      throw new Error(`name: unknown ${show(name)}, must be one of ${[...Object.keys(shapes), ...Object.keys(parts)].join(', ')}`);
    // What those name comes along while there is room, and else in one line.
    const more = {};
    let room = ROOM;
    for (const part of partsOf(parts, ...asked.shapes.map(name => shapes[name].schema), ...asked.parts.map(name => parts[name].schema))) {
      if (asked.parts.includes(part)) continue;
      if ((room -= size(parts[part])) >= 0) asked.parts.push(part);
      else more[part] = parts[part].about;
    }
    const brief = name === undefined && !whole;
    if (brief) for (const [part, {about}] of Object.entries(parts)) more[part] = about;
    const files = Object.entries(shapes).filter(([name]) => brief || asked.shapes.includes(name));
    const lines = [about, ...name === undefined ? ['', 'Rules:', ...rules.map(rule => '- ' + rule)] : [],
      ...files.length ? ['', 'Files:', ...files.map(([name, shape]) => `- ${name}, in ${kind}/ as ${places(shape)}: ${shape.about}`)] : [],
      ...asked.shapes.flatMap(name => ['', inWords(name, shapes[name])]), ...asked.parts.flatMap(name => ['', inWords(name, parts[name])]),
      ...Object.keys(more).length ? ['', 'Ask for one of these by name:', ...shortly(more)] : [],
      ...name === undefined ? [] : ['', `describe_recipe with kind ${show(kind)} alone has the rules that cover several fields.`]];
    return {content: [text(lines.join('\n'))], structuredContent: {kind, about, ...name === undefined && {rules},
      ...files.length && {shapes: Object.fromEntries(files.map(([name, {schema, example, ...shape}]) => [name, brief ? shape : {...shape, schema, example}]))},
      // Where `#/$defs/<name>` in those schemas points.
      ...asked.parts.length && {$defs: Object.fromEntries(asked.parts.map(name => {
        const {about, schema, example} = parts[name];
        return [name, {description: about, ...schema, ...example !== undefined && {examples: [example]}}];
      }))},
      ...Object.keys(more).length && {more}}};
  }

  return {
    list_recipes: {
      description: 'Finds recipes. Without kind it lists the kinds. With one it lists the path of each document as get_recipe takes it, its shape, and the names of what it holds, ' +
        `${PAGE} documents at a time.`,
      cargo: false,
      guide: {when: WHEN, say: 'list_recipes'},
      properties: {
        kind: kindIs('The kind of recipe, which is its folder in assets/'),
        after: {type: 'string', description: 'For the next page: `next` of the reply before'},
      },
      run: list,
    },
    get_recipe: {
      description: 'Returns one whole recipe as it is on disk, with the hash of the file\'s bytes. Change a copy of the document and try it with a preview before you edit the file.',
      cargo: false,
      guide: {when: WHEN, say: 'get_recipe'},
      properties: {path: {type: 'string', description: `The path in assets/ without .json, as list_recipes gives it: "${kinds[0]}/<id>"`}},
      required: ['path'],
      run: get,
    },
    describe_recipe: {
      description: 'Says how a kind of recipe is written, from the tables that its compiler checks with: files, fields, units, limits, defaults and a small example of each. ' +
        'Without name it has the units and the rules, and all fields if they are few. Read it before you write or change a recipe.',
      cargo: false,
      guide: {when: WHEN, say: 'describe_recipe'},
      properties: {
        kind: kindIs('The kind of recipe, which is its folder in assets/'),
        name: {type: 'string', description: 'One file shape, part or operation, as the reply without name lists them. What follows the last dot is enough'},
      },
      required: ['kind'],
      run: describe,
    },
  };
}
