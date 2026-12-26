// An MCP server that shows Claude what a recipe makes: node tools/mcp.mjs, started
// by .mcp.json. It speaks JSON-RPC over stdio, one message a line, uses no npm
// packages and changes no source file. See docs/adr/0084-recipe-previews-over-mcp.md.
//
// Each call runs in a Worker of its own. That reads every source and module
// afresh, keeps the server answering during a build, and leaves stdout to it.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {OPERATIONS} from './changes.mjs';
import {PARTS} from './compare-builds.mjs';
import {SECTIONS} from './maps.mjs';
import {LAYERS, listOperators} from './operators.mjs';
import {CHANNELS, STATES, VIEWS} from './picture.mjs';
import {PLANT_VIEWS} from './plant-picture.mjs';

const text = value => ({type: 'text', text: value});
const image = picture => ({type: 'image', data: picture.toString('base64'), mimeType: 'image/png'});
const number = value => value.toLocaleString('en-US');

const step = (from, to) => from === to ? number(to) : `${number(from)} → ${number(to)} (${to > from ? '+' : ''}${number(to - from)})`;

// Sections of a listing in at most `room` bytes and a line for each. The short ones
// come first in line for it, so only the longest loses records, and says how many.
// more(name): how to see the rest of one.
function shortened(sections, room, more) {
  const size = records => records.reduce((sum, record) => sum + Buffer.byteLength(record) + 1, 0);
  const lists = new Map();
  for (const {name, records} of sections.toSorted((a, b) => size(a.records) - size(b.records))) {
    const kept = records.filter(record => (room -= size([record])) >= 0), left = records.length - kept.length;
    if (left) kept.push(`(${left} of ${records.length} left out: ${more(name)})`);
    lists.set(name, kept);
  }
  return sections.map(({name}) => ({name, records: lists.get(name)}));
}

// The rows that a highlight lit on one side of a weapon, in a few lines.
const LIT_LINES = 8;
const litRows = (lit, note) => lit && [`highlighted${note}: ${lit.length ? '' : 'none, no path names a row of it'}`.trim(),
  ...lit.slice(0, LIT_LINES), ...lit.length > LIT_LINES ? [`and ${lit.length - LIT_LINES} more rows`] : []].join('\n  ');

const MAP_SOURCE = {type: 'object', description: 'Changed documents to try, whole and by path without .json, such as {"assemblies/start": {...}}. The others come from assets/maps. List a new one in "catalog" too. "enemies/<id>" is a recipe of assets/enemies'};
const WEAPON_SOURCE = {type: 'object', description: 'Changed documents to try, whole and by file name without .json, such as {"finishes": {...}}. The others come from assets/weapons'};
// tools/changes.mjs names the mistakes in one.
const CHANGE = {type: 'object', properties: {op: {type: 'string', enum: OPERATIONS}, path: {type: 'string'}, value: {description: 'For add and replace'}}, required: ['op', 'path']};
const changes = example => ({type: 'array', description: `Small changes to try, in order, on top of source and the files on disk, as in JSON Patch: ${JSON.stringify(example)}. ` +
  'A path starts with the document, as source names it. "add" puts a value before that place in a list, or at its end with "-". It also adds a whole document',
  items: CHANGE});
const WEAPON_CHANGES = changes([{op: 'remove', path: '/assemblies/assemblies/display/6'}, {op: 'replace', path: '/finishes/finishes/0/color', value: [.2, .2, .25]}]);
const MAP_CHANGES = changes([{op: 'replace', path: '/assemblies/start/objects/0/at/0', value: 150}]);

const PLACE = 'A place is {"room":"terminal/cargo","turn":1}: in the middle of the side behind, looking "turn" quarter turns counterclockwise from north (+Y), as in preview_map. ' +
  'Or {"at":[0,1330,0],"heading":0,"pitch":-19}: the feet in map centimetres, degrees clockwise from north and up. With "room" and "at", "at" is in the room, as in its map file';

const TOOLS = {
  list_operators: {
    description: 'The material operators with their inputs, parameters and limits, how rows are written, and the layers. Read it before writing a material.',
    properties: {},
    run: () => [text(listOperators())],
  },
  preview_material: {
    description: 'Runs a material in the game\'s generator and returns a lit picture of one tile and the material\'s size. ' +
      'Without rows it shows the layer\'s file in assets/materials and lists its rows, a starting point for changes. ' +
      'The picture shows colour, gloss and relief, not the game\'s exact shading. Changes no file: paste the rows into the file to keep them.',
    properties: {
      layer: {type: 'integer', minimum: 0, maximum: 9, description: 'What the material covers: ' + LAYERS.map((name, i) => `${i} ${name}`).join(', ')},
      rows: {type: 'array', items: {type: 'object'}, description: 'Rows as in assets/materials, such as [{"id":"plate","op":"brick","columns":2,"rows":2,"inset":3,"bevel":2},' +
        '{"op":"color","in":"plate","from":[84,98,116],"to":[132,148,166]},{"op":"normal","in":"plate","strength":12}]'},
      channels: {type: 'array', items: {type: 'string', enum: Object.keys(CHANNELS)}, description: 'Channels to show as separate pictures too'},
    },
    required: ['layer'],
    async run(args) {
      const {previewMaterial} = await import('./preview.mjs');
      const {id, rows, bytes, picture, channels} = previewMaterial(args);
      const notes = [`${number(bytes.length)} bytes, ${rows.length} rows`];
      if (!rows.some(({op}) => op === 'normal')) notes.push('No normal: drawn flat here, but the game needs one in every material.');
      if (id) notes.push(`assets/materials/${id}.json, for layer ${args.layer}, ${LAYERS[args.layer]}:\n${rows.map(row => JSON.stringify(row)).join(',\n')}`);
      return [text(notes.join('\n')), image(picture), ...channels.flatMap(({name, picture}) => [text(name), image(picture)])];
    },
  },
  preview_weapon: {
    description: 'Compiles the weapon recipes in assets/weapons, generates a weapon\'s mesh and returns a shaded picture, its vertex count and the recipe\'s size. ' +
      'With several weapons or views, or with before, it is one sheet with a name on each cell. ' +
      'Shows shape and finishes with a fixed 30 on the screen, but not carvings, wear or the game\'s exact shading. Changes no file. Fields: assets/weapons/README.md.',
    properties: {
      weapon: {type: 'string', description: 'The weapon\'s id, such as "splitrail"'},
      weapons: {type: 'array', items: {type: 'string'}, description: 'Several ids, in place of weapon'},
      view: {type: 'string', enum: Object.keys(VIEWS), description: 'Side to look at. "angle", the default, is from behind on the left, and "angle-right" from behind on the right'},
      views: {type: 'array', items: {type: 'string', enum: Object.keys(VIEWS)}, description: 'Several sides, in place of view'},
      changes: WEAPON_CHANGES,
      source: WEAPON_SOURCE,
      before: {type: 'boolean', description: 'With changes or source: show the files on disk next to them, at the same scale'},
      highlight: {type: 'array', items: {type: 'string'}, description: 'Paths of rows, as list_parts gives them, to draw in one bright colour with the rest dimmed. ' +
        'A path to a whole assembly works too. Paths count after the changes, and with before also in the files on disk, where the same path may name another row'},
    },
    async run(args) {
      const {previewWeapon} = await import('./preview.mjs');
      const {weapons, cells, picture} = await previewWeapon(args);
      const notes = weapons.flatMap(({weapon, weapons: gun, mesh, bytes, lit, before}) => [
        `${weapons.length > 1 ? weapon + ': ' : ''}${step((before?.mesh ?? mesh).count, mesh.count)} vertices, ` +
          `${step(before?.bytes ?? bytes, bytes)} bytes for the recipe of ${gun.join(', ')} together`,
        ...before?.lit ? [litRows(before.lit, ' before')] : [], ...lit ? [litRows(lit, before ? ' after' : '')] : []]);
      return [text([...notes, ...cells.length > 1 ? [`cells: ${cells.join(', ')}`] : []].join('\n')), image(picture)];
    },
  },
  list_parts: {
    description: 'Lists the rows that make up a weapon, by assembly: the path of each, as changes and highlight of preview_weapon take it, its operator, materials, centre and size. ' +
      'Use it to find the row behind something in a picture. Places are forward, up and left in the weapon as drawn, so the warps of its recipe count. ' +
      'A repeat is one row with all its copies: add /rows/<n> to its path for one row within it. "mirrored" says that the row is on the other side of the middle too. A reply stays under 10 KB, so narrow it down.',
    properties: {
      weapon: {type: 'string', description: 'The weapon\'s id, such as "splitrail"'},
      assembly: {type: 'string', description: 'Only this assembly, such as "display", or "parts" or "additions" for what the weapon adds of its own'},
      material: {type: 'integer', minimum: 0, maximum: 9, description: 'Only rows with this material'},
      box: {type: 'array', items: {type: 'number'}, minItems: 6, maxItems: 6, description: 'Only rows that reach into this box: [x, y, z] of its low corner, then of the high one'},
      changes: WEAPON_CHANGES,
      source: WEAPON_SOURCE,
    },
    required: ['weapon'],
    async run(args) {
      const {listParts} = await import('./preview.mjs');
      const {count, assemblies} = await listParts(args), found = assemblies.reduce((sum, {records}) => sum + records.length, 0);
      return [text([`${number(found)} of ${number(count)} rows of ${args.weapon}`,
        ...shortened(assemblies, 9000, name => `ask for assembly ${name} alone, a material or a box`).flatMap(({records}) => records)].join('\n'))];
    },
  },
  preview_enemy: {
    description: 'Compiles an enemy recipe with the game\'s own checks, builds its model and returns a picture of it at rest in one state, its vertex count and its compiled size. ' +
      'White lines are the box that shots, walls and crates meet, and yellow ones the sensor\'s. Each material is one flat colour. Changes no file. Fields: assets/enemies/README.md.',
    properties: {
      enemy: {type: 'string', description: 'The enemy\'s id, such as "crawler"'},
      state: {type: 'string', enum: STATES, description: 'The state to pose it in: "repair" by default. One with legs has only "repair" and "dead"'},
      view: {type: 'string', enum: Object.keys(VIEWS), description: 'Side to look at. "angle", the default, is from behind on the left, and "angle-right" from behind on the right'},
      source: {type: 'object', description: 'A changed recipe to try, whole. A new one needs an "id" like enemy'},
      meshes: {type: 'object', description: 'Changed or new recipes of assets/meshes that its "mesh" rows name, whole and by id'},
    },
    required: ['enemy'],
    async run(args) {
      const {previewEnemy} = await import('./preview.mjs');
      const {mesh, bytes, refused, picture} = previewEnemy(args);
      const note = `${number(mesh.count)} vertices in ${mesh.rows.length / 16} parts, ${number(bytes)} bytes for the model`;
      return [text(refused ? `${note}\nThe maps refuse it:\n${refused}` : note), image(picture)];
    },
  },
  preview_mesh: {
    description: 'Compiles a mesh recipe with the game\'s own checks, builds it with the game\'s code and returns a picture, its vertex count and its compiled size. ' +
      'Each material is one flat colour. Changes no file. Fields: assets/meshes/README.md. To see one on an enemy, use preview_enemy.',
    properties: {
      mesh: {type: 'string', description: 'The mesh\'s id, such as "crate"'},
      view: {type: 'string', enum: Object.keys(VIEWS), description: 'Side to look at. "angle", the default, is from behind on the left, and "angle-right" from behind on the right'},
      source: {type: 'object', description: 'A changed recipe to try, whole. A new one needs an "id" like mesh'},
    },
    required: ['mesh'],
    async run(args) {
      const {previewMesh} = await import('./preview.mjs');
      const {mesh, bytes, picture} = previewMesh(args);
      return [text(`${number(mesh.count)} vertices, ${number(bytes)} bytes`), image(picture)];
    },
  },
  preview_plant: {
    description: 'Grows plants of the island from their recipes in assets/plants with the game\'s own code and returns a picture drawn by the game\'s own shaders on flat, sunny ground, ' +
      'the size of each model and what all plants together take of the game\'s limits. Several plants, views or heights, or before, make one sheet, where one view of plants of about the same size has one scale. ' +
      'Shows models as they are close by, not the flat pictures of far trees. Draws in a headless browser, so it needs Playwright. Changes no file. Fields: assets/plants/README.md.',
    properties: {
      plant: {type: 'string', description: 'The plant\'s id, such as "huasai"'},
      plants: {type: 'array', items: {type: 'string'}, description: 'Several ids, in place of plant'},
      view: {type: 'string', enum: PLANT_VIEWS, description: '"side", the default, shows all of it with a ruler. "player" is what one sees standing near it. "crown" and "foot" fit only that part, and "above" looks down'},
      views: {type: 'array', items: {type: 'string', enum: PLANT_VIEWS}, description: 'Several views, in place of view'},
      heights: {type: 'array', items: {type: 'number', minimum: .1, maximum: 80}, description: 'Heights in metres to draw each plant at, in place of the recipe\'s, such as [9, 14, 20] for a young, a grown and an old one. The island grows it from range[0] to range[1] times height'},
      wind: {type: 'number', minimum: 0, maximum: 20, description: 'How strong the wind presses, in times the island\'s steady wind: 1 by default, 0 for still air'},
      changes: changes([{op: 'replace', path: '/plants/plants/2/hang', value: 1}]),
      source: {type: 'object', description: 'A changed document to try, whole, as {"plants": {...}}. The other comes from assets/plants/plants.json'},
      before: {type: 'boolean', description: 'With changes or source: show the file on disk next to it, at the same scale'},
    },
    async run(args) {
      const {previewPlant} = await import('./preview.mjs');
      const {plants, room, cells, picture} = await previewPlant(args);
      const notes = plants.flatMap(({id, path, recipe, model, size, before}) => {
        const was = before?.model ?? model, count = of => step(of(was), of(model));
        return [`${id}: ${count(m => m.corners.length / 12)} corners, ${count(m => m.triangles.length / 3)} triangles, ${size.high.toFixed(1)} m to the top and ${size.wide.toFixed(1)} m wide` +
          `, its trunk swings once in ${(2 * Math.PI / model.pulse).toFixed(1)} s`, `${path}: ${JSON.stringify(recipe)}`];
      });
      const used = ([n, most]) => `${number(n)}/${number(most)}`;
      return [text([...notes, `all plants and the rock: corners ${used(room.corners)}, triangles ${used(room.triangles)}`, ...cells.length > 1 ? [`cells: ${cells.join(', ')}`] : []].join('\n')), image(picture)];
    },
  },
  preview_map: {
    description: 'Compiles the maps and returns a picture of one, or of one room, with the number of vertices drawn. From above it names the rooms and marks the start, the doors and the lift. ' +
      'Shows shape and placement in a flat colour per material, not the game\'s textures or light. Leaves out door slabs, pickups and enemies. Changes no file. Fields: assets/maps/README.md.',
    properties: {
      map: {type: 'string', description: 'The map\'s id, such as "level"'},
      room: {type: 'string', description: 'Show only this room, such as "start/service-bay"'},
      view: {type: 'string', enum: ['above', 'inside'], description: '"above", the default, has north up and no ceilings. "inside" needs room and looks across it at eye height, from the middle of the side behind'},
      turn: {type: 'integer', minimum: 0, maximum: 3, description: 'For "inside", which way to look in quarter turns counterclockwise: 0 north (+Y), the default, 1 west, 2 south, 3 east'},
      changes: MAP_CHANGES,
      source: MAP_SOURCE,
    },
    required: ['map'],
    async run(args) {
      const {previewMap} = await import('./preview.mjs');
      const {count, drawn, picture} = previewMap(args);
      return [text(args.room === undefined ? `${args.map}: ${number(count)} vertices` : `${args.room}: ${number(drawn)} of the ${number(count)} vertices in ${args.map}`), image(picture)];
    },
  },
  check_maps: {
    description: 'Compiles and validates every map in assets/maps. Returns what each map uses of the runtime\'s limits, or the compiler\'s errors with file and field. ' +
      'Give changes, or changed documents in source, to try them. Changes no file. Fields: assets/maps/README.md.',
    properties: {
      changes: MAP_CHANGES,
      source: MAP_SOURCE,
      map: {type: 'string', description: 'Report only this map, such as "level". An error in any map is still reported'},
      sections: {type: 'array', items: {type: 'string', enum: Object.keys(SECTIONS)}, description: 'Parts of the map\'s listing to show too: rooms with their connections, lights with what they reach, the routes checked on foot, and the theme details skipped for lack of room. Needs map. A reply stays under 10 KB'},
    },
    async run(args) {
      const {checkMaps} = await import('./preview.mjs');
      return [text(checkMaps(args).map(({id, budget, sections}) => [
        `${id}: ${budget.map(({what, used, limit}) => `${what} ${number(used)}/${number(limit)}`).join(', ')}`,
        ...shortened(sections, 9000, name => `ask for ${name} alone, or read <dir>/<map>.txt after npm run maps -- <dir>`)
          .map(({name, records}) => `\n${name}:\n${records.join('\n') || 'none'}`),
      ].join('\n')).join('\n'))];
    },
  },
  compare_builds: {
    description: 'Builds the working tree and a git revision apart, each with its own tools, and names what differs in everything generated: materials, plants, enemies, sounds, music, ' +
      'the island, the level by room, weapons, the recipes\' compiled files and the page\'s bytes, with the size table for a pull request. It says so if nothing does. ' +
      'Use it after a refactor or an edit to see that only the intended things changed. Code and shaders are not compared. ' +
      'Takes about half a minute, less for a revision it has seen. Changes no file, index or branch. A reply stays under 10 KB and says what it left out.',
    properties: {
      revision: {type: 'string', description: 'A commit, branch or tag. Where the branch left main, as last fetched, if not given'},
      parts: {type: 'array', items: {type: 'string', enum: PARTS}, description: 'Compare only these, with longer lists. Without it, every part that differs gets a few lines'},
    },
    async run(args) {
      const {compareBuilds} = await import('./compare-builds.mjs');
      return [text(await compareBuilds(args))];
    },
  },
  view_level: {
    description: 'Draws the real picture of the level from any place, with the game\'s own shaders, light and gun, and lists the lamps that shine there. ' +
      'With revision, it draws that one too and shows where and how much they differ. Takes about 20 seconds for a build it has not seen. ' +
      'Needs Playwright. Gives no frame times: only a phone does. Changes no file.',
    properties: {
      places: {type: 'array', items: {type: 'object'}, minItems: 1, maxItems: 4, description: PLACE},
      revision: {type: 'string', description: 'A commit, branch or tag to compare the working tree with'},
      count: {type: 'boolean', description: 'Also say how often each pixel is shaded, with heat maps: 0 black, 1 blue, 2 green, 3 yellow, 4 or more white'},
      weapon: {type: 'string', description: 'The one to hold, such as "longrail"'},
      pose: {type: 'string', enum: ['rest', 'aim', 'inspect', 'charge', 'switch'], description: 'aim: through the scope. charge, switch: halfway'},
    },
    required: ['places'],
    async run(args) {
      const {viewLevel} = await import('./view-level.mjs');
      return (await viewLevel(args)).map(part => typeof part === 'string' ? text(part) : image(part));
    },
  },
  walk_level: {
    description: 'Plays the built level without a browser: sends timed actions to the game\'s own Wasm as the page does, and lists what changed, when and where the player ends up. ' +
      'Times are in ms from the start, in game ticks. The same actions give the same reply. Under 10 KB. Changes no file.',
    properties: {
      from: {type: 'object', description: 'Where to start, as a place of view_level: {"room":"terminal/cargo","turn":1} or {"at":[x,y,z],"heading":90,"pitch":0}. The level\'s start if not given'},
      actions: {type: 'array', items: {type: 'object'}, description: 'One after another: {"walk":2000,"way":"left"} for that many ms, forward if no way is given. {"turn":90} by degrees to the right. ' +
        '{"aim":10} by degrees up, or {"aim":[x,y,z]} at a point of the map in cm. {"shoot":100} holds the trigger so long, with "power":true that of High Power. {"open":true} uses a door. {"wait":500}'},
      watch: {type: 'array', items: {type: 'string', enum: ['rooms', 'lamps', 'doors', 'shots', 'suit', 'enemies']}, description: 'What to report. All if not given'},
    },
    required: ['actions'],
    async run(args) {
      const {walkLevel} = await import('./walk-level.mjs');
      return [text(await walkLevel(args))];
    },
  },
  measure_cost: {
    description: 'Says what a change to any recipes in assets/ costs in the page: its bytes before and after, and what is left of the budget. ' +
      'Runs the real build on a copy with the changes, so it also checks them. Takes about 10 seconds, the first time longer. Changes no file.',
    properties: {
      changes: {type: 'array', description: 'Changes to measure together, in order, as in JSON Patch: [{"op":"replace","path":"/weapons/longrail/zoom","value":3},{"op":"remove","path":"/plants/plants/plants/3"}]. ' +
        'A path starts with the document, by its path in assets/ without .json. "add" puts a value before that place in a list, or at its end with "-". It also adds a whole document',
        items: CHANGE},
    },
    required: ['changes'],
    async run(args) {
      const {costText, measureCost} = await import('./measure-cost.mjs');
      return [text(costText(await measureCost(args)))];
    },
  },
};

// The part of JSON Schema that the tools above use. Returns the first mistake.
function mistake(value, schema, path) {
  const is = {integer: Number.isInteger, number: Number.isFinite, boolean: v => typeof v === 'boolean', string: v => typeof v === 'string', array: Array.isArray,
    object: v => v !== null && typeof v === 'object' && !Array.isArray(v)};
  if (!is[schema.type](value)) return `${path}: must be ${/^[aeiou]/.test(schema.type) ? 'an' : 'a'} ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${path}: is ${JSON.stringify(value)}, must be one of ${schema.enum.join(', ')}`;
  if (value < schema.minimum || value > schema.maximum) return `${path}: is ${value}, must be ${schema.minimum} to ${schema.maximum}`;
  if (schema.minItems !== undefined && !(value.length >= schema.minItems && value.length <= schema.maxItems)) return `${path}: must have ${schema.minItems === schema.maxItems ? '' : `${schema.minItems} to `}${schema.maxItems} values`;
  // Rows and changes name their own mistakes.
  if (schema.items && schema.items.type !== 'object') return value.map((item, i) => mistake(item, schema.items, `${path}[${i}]`)).find(Boolean);
}

function badArguments(args, {properties, required = []}) {
  const wrong = mistake(args, {type: 'object'}, 'arguments');
  if (wrong) return wrong;
  const unknown = Object.keys(args).find(key => !Object.hasOwn(properties, key));
  if (unknown !== undefined) return `${unknown}: unknown argument, must be one of ${Object.keys(properties).join(', ') || 'none'}`;
  const missing = required.find(key => !Object.hasOwn(args, key));
  if (missing) return `${missing}: missing`;
  return Object.keys(args).map(key => mistake(args[key], properties[key], key)).find(Boolean);
}

const failed = message => ({content: [text(message)], isError: true});

// In a fresh container the first cargo of all makes rustup download the pinned
// toolchain, and a second one that starts meanwhile breaks both. So one runs
// alone before any Worker that builds. If it fails, the Worker's own run says why.
let toolchain;
const installToolchain = () => toolchain ??= new Promise(done => {
  const cargo = spawn('cargo', ['--version'], {cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'ignore', 'inherit']});
  const finish = ok => { if (!ok) toolchain = undefined; done(); };
  cargo.on('error', () => finish(false));
  cargo.on('exit', code => finish(code === 0));
});

async function call(name, args) {
  const wrong = badArguments(args, TOOLS[name]);
  if (wrong) return failed(wrong);
  if (name !== 'list_operators') await installToolchain();
  return new Promise(done => {
    const worker = new Worker(new URL(import.meta.url), {workerData: {name, args}, stdout: true});
    worker.stdout.on('data', data => process.stderr.write(data));
    worker.on('message', done);
    worker.on('error', error => done(failed(String(error?.message ?? error))));
    worker.on('exit', () => done(failed(`${name} stopped without an answer`)));
  });
}

// Newest first. A client that asks for another version gets the newest.
const VERSIONS = ['2025-11-25', '2025-06-18', '2024-11-05'];
const {version} = isMainThread ? (await import('../package.json', {with: {type: 'json'}})).default : {};

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// What a client shows before anyone looks a tool up, so it names every one of them.
const INSTRUCTIONS = `Use these tools in place of scripts and builds of your own. They change no source file.
- Before an edit, try the change and show the picture: preview_material (list_operators has what a material can use), preview_weapon (list_parts finds the row behind a part), preview_mesh, preview_enemy, preview_plant and preview_map.
- To check maps and enemies, and see their use of the limits, lights and routes: check_maps.
- After an edit or a refactor, to see what differs from main or another revision: compare_builds. It names each material, plant, enemy, sound, music style, room and weapon that changed, and gives the page's size table.
- To see the real picture of the level from any place, its lamps, a weapon in a pose such as inspect, and what differs from another revision: view_level.
- To see what happens on a walk through the level, such as doors, shots, lamps and enemies: walk_level.
- To see what a change to recipes costs in the page's bytes, before an edit: measure_cost.
The first call that builds can take a minute in a fresh container.`;

const METHODS = {
  initialize: ({protocolVersion}) => ({
    protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
    capabilities: {tools: {}},
    serverInfo: {name: '96k-fps-recipes', version},
    instructions: INSTRUCTIONS,
  }),
  ping: () => ({}),
  'tools/list': () => ({tools: Object.entries(TOOLS).map(([name, {description, properties, required = []}]) =>
    ({name, description, inputSchema: {type: 'object', properties, required, additionalProperties: false}, annotations: {readOnlyHint: true}}))}),
  'tools/call': ({name, arguments: args = {}}) => {
    if (!Object.hasOwn(TOOLS, name)) throw new RpcError(-32602, `Unknown tool: ${name}`);
    return call(name, args);
  },
};

const send = message => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');

async function receive(line) {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return send({id: null, error: {code: -32700, message: 'Parse error'}});
  }
  const {id, method, params} = message ?? {};
  if (typeof method !== 'string') return send({id: id ?? null, error: {code: -32600, message: 'Invalid request'}});
  if (id === undefined) return; // A notification takes no answer.
  try {
    if (!Object.hasOwn(METHODS, method)) throw new RpcError(-32601, `Method not found: ${method}`);
    send({id, result: await METHODS[method](params ?? {})});
  } catch (error) {
    send({id, error: {code: error.code ?? -32603, message: error.message}});
  }
}

if (isMainThread) {
  process.stdout.on('error', () => process.exit()); // The client is gone.
  // Calls in progress still get their answer when stdin closes.
  createInterface({input: process.stdin}).on('line', receive);
} else {
  try {
    parentPort.postMessage({content: await TOOLS[workerData.name].run(workerData.args)});
  } catch (error) {
    parentPort.postMessage(failed(error.message));
  }
}
