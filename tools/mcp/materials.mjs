// The tools for materials (assets/materials).
import {EXAMPLE, LAYERS, OPERATORS, listOperators} from '../operators.mjs';
import {CHANNELS} from '../picture.mjs';
import {tryRecipes} from '../recipe-tree.mjs';
import {BASE_HASHES, BEFORE, changes} from './schemas.mjs';
import {TRY, compared, image, number, step, text} from './tool.mjs';

export const materialRecipes = {kind: 'materials', describe: async () => (await import('../describe-materials.mjs')).describeMaterials(),
  compiler: {name: 'materials', reads: ['materials'], cargo: false, run: async args => (await import('../check/materials.mjs')).checkMaterials(args)}};

export const materials = {
  list_operators: {
    description: 'The material operators with their inputs, parameters and limits, how rows are written, and the layers. Read it before writing a material.',
    cargo: false,
    properties: {},
    run: () => [text(listOperators())],
  },
  preview_material: {
    description: 'Runs a material in the game\'s generator and returns a lit picture of one tile and the material\'s size. ' +
      'Without rows it shows the file of a material or a layer in assets/materials and lists its rows, a starting point for changes. ' +
      'The picture shows colour, gloss and relief, not the game\'s exact shading. Format: describe_recipe with kind "materials". Changes no file: paste the rows into the file to keep them.',
    cargo: true,
    guide: {when: TRY, say: 'preview_material (list_operators has what a material can use)'},
    properties: {
      material: {type: 'string', description: 'The material\'s id, such as "deck". Its layer is what the catalog says, and a new one needs layer too'},
      layer: {type: 'integer', minimum: 0, maximum: 9, description: 'What the material covers: ' + LAYERS.map((name, i) => `${i} ${name}`).join(', ')},
      changes: changes('materials', [{op: 'replace', path: '/materials/deck/rows/0/columns', value: 4}]),
      baseHashes: BASE_HASHES,
      before: BEFORE,
      rows: {type: 'array', items: {type: 'object', properties: {op: {type: 'string', enum: Object.keys(OPERATORS)}, use: {type: 'string', description: 'In place of op: the id of a fragment'}}}, description: 'In place of changes: the "rows" of a document in assets/materials, such as ' + JSON.stringify(EXAMPLE)},
      channels: {type: 'array', items: {type: 'string', enum: Object.keys(CHANNELS)}, description: 'Channels to show as separate pictures too'},
    },
    async run(args, kinds = [materialRecipes]) {
      const {previewMaterial} = await import('../preview/materials.mjs');
      const {id, layer, rows, expanded, fragments, bytes, channels, before, ...shown} = previewMaterial(args, await tryRecipes(args, {home: 'materials', kinds}));
      const notes = [`${step(before?.bytes.length, bytes.length)} bytes, ${step(before?.expanded.length, expanded.length)} rows`];
      if (!expanded.some(({op}) => op === 'normal')) notes.push('No normal: drawn flat here, but the game needs one in every material.');
      if (id) notes.push(`assets/materials/${id}.json, for layer ${layer}, ${LAYERS[layer]}:\n${rows.map(row => JSON.stringify(row)).join(',\n')}`);
      if (id && fragments.length) notes.push(`With the rows of ${fragments.map(id => `materials/fragments/${id}`).join(', ')}`);
      return [text(notes.join('\n')), ...compared(id ?? LAYERS[layer], {...shown, before}),
        ...channels.flatMap(({name, picture}, i) => before ? compared(name, {picture, before: before.channels[i]}) : [text(name), image(picture)])];
    },
  },
};
