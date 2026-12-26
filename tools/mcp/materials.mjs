// The tools for materials (assets/materials).
import {LAYERS, listOperators} from '../operators.mjs';
import {CHANNELS} from '../picture.mjs';
import {TRY, image, number, text} from './tool.mjs';

export const materials = {
  list_operators: {
    description: 'The material operators with their inputs, parameters and limits, how rows are written, and the layers. Read it before writing a material.',
    cargo: false,
    properties: {},
    run: () => [text(listOperators())],
  },
  preview_material: {
    description: 'Runs a material in the game\'s generator and returns a lit picture of one tile and the material\'s size. ' +
      'Without rows it shows the layer\'s file in assets/materials and lists its rows, a starting point for changes. ' +
      'The picture shows colour, gloss and relief, not the game\'s exact shading. Changes no file: paste the rows into the file to keep them.',
    cargo: true,
    guide: {when: TRY, say: 'preview_material (list_operators has what a material can use)'},
    properties: {
      layer: {type: 'integer', minimum: 0, maximum: 9, description: 'What the material covers: ' + LAYERS.map((name, i) => `${i} ${name}`).join(', ')},
      rows: {type: 'array', items: {type: 'object'}, description: 'Rows as in assets/materials, such as [{"id":"plate","op":"brick","columns":2,"rows":2,"inset":3,"bevel":2},' +
        '{"op":"color","in":"plate","from":[84,98,116],"to":[132,148,166]},{"op":"normal","in":"plate","strength":12}]'},
      channels: {type: 'array', items: {type: 'string', enum: Object.keys(CHANNELS)}, description: 'Channels to show as separate pictures too'},
    },
    required: ['layer'],
    async run(args) {
      const {previewMaterial} = await import('../preview/materials.mjs');
      const {id, rows, bytes, picture, channels} = previewMaterial(args);
      const notes = [`${number(bytes.length)} bytes, ${rows.length} rows`];
      if (!rows.some(({op}) => op === 'normal')) notes.push('No normal: drawn flat here, but the game needs one in every material.');
      if (id) notes.push(`assets/materials/${id}.json, for layer ${args.layer}, ${LAYERS[args.layer]}:\n${rows.map(row => JSON.stringify(row)).join(',\n')}`);
      return [text(notes.join('\n')), image(picture), ...channels.flatMap(({name, picture}) => [text(name), image(picture)])];
    },
  },
};
