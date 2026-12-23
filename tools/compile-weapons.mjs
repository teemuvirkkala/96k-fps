import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {warp} from '../src/weapons.js';
import {catalog, resolveModes} from '../src/weapon-catalog.js';
import {cues, tracks} from '../src/weapon-data.js';
import {compile, MAX_VERTICES, ring} from './wrc1.mjs';
import {splitrail} from '../src/splitrail.js';
import {pack} from './weapon-shapes.mjs';

// Display samples use base space. A mounted muzzle already uses warped space.
export function anchors(weapons) {
  const MUZZLE = [2.78, .56, 0];
  const anchor = (...p) => weapons.map((mode, k) => p.length ? warp(k, p, weapons) : mode.muzzle || warp(k, MUZZLE, weapons));
  const barrel = anchor(), label = anchor(-1.652, .358, .319), edge = anchor(-2.146, .358, .319),
    plasma = anchor(.724, -.222, .57);
  return [barrel, label, edge, plasma];
}

// gun.frag shades optical glass (material 8) from its distance to one shared
// axis along X. Mounted parts are not warped, so their authored rows give it.
export function glassAxis(modes) {
  const axes = new Set(modes.flatMap(({parts = []}) => parts)
    .filter(([op, material]) => op === 'tube' && material === 8)
    .map(([, , , y, z, , , axis = 0]) => {
      if (axis) throw new Error('optical glass must face along X');
      return `vec2(${[y, z].map(v => Number.isInteger(v) ? v + '.' : v)})`;
    }));
  if (axes.size > 1) throw new Error('optical glass must share one axis');
  return [...axes][0] ?? 'vec2(0)';
}

// Node and direct Cargo builds both use this pure compilation step.
export function compileWeapons(source = catalog(), compact = true) {
  const modes = resolveModes(source);
  const stage = +(process.env.SHAPES ?? 0);
  const made = compile({modes, compact});
  // Step 3 of #292.
  const shapes = pack(splitrail(ring), modes, stage || 8);
  const {bytes, report, ranges} = stage ? {bytes: shapes.bytes, report: shapes, ranges: shapes.ranges} : made;
  const rows = modes.map(({name, speed, zoom, kick, cue, caliber}) =>
    ({name, speed, zoom, kick, cue, caliber}));
  const float = x => Number.isInteger(x) ? x + '.' : String(x);
  const hit = (damage, piercing, head = damage) => `Hit { damage: ${damage}, piercing: ${piercing}, head: ${head} }`;
  const rules = modes.map(({cost, energy, damage, piercing, headshot, charged, speed, caliber, charge, cycle, equip, accessories, zoom}) =>
    `Rule { cost: ${cost}, shot: ${energy}, hit: ${hit(damage, piercing, headshot)}, ` +
    `charged: ${charged ? hit(charged.damage, charged.piercing) : hit(0, 0)}, speed: ${float(speed)}, ` +
    `caliber: ${float(caliber)}, charge: ${charge}., cycle: ${cycle}., equip: ${equip}., accessories: ${accessories}, zoom: ${float(zoom)} }`);
  const muzzles = anchors(modes)[0].map(p => '[' + p.map(float).join(',') + ']');
  const omitted = modes.flatMap(({omit = []}, slot) =>
    omit.filter(i => stage === 0 || stage > 6).filter(i => ranges[i][1] > ranges[i][0]).map(i => `(${slot},${ranges[i].join(',')})`));
  const sounds = Object.values(cues).map(([duration, ...values]) =>
    '(' + [duration, ...values.map(x => Number.isInteger(x) ? x + '.' : x)].join(',') + ')');
  return {
    'weapons.bin': bytes,
    'weapons.json': JSON.stringify(rows),
    'tracks.json': JSON.stringify(Object.values(tracks)),
    'anchors.json': JSON.stringify(anchors(modes)),
    'rules.rs': `const CAPACITY: u32 = ${source.capacity};
const RELOAD: f32 = ${source.reload}.;
pub const RULES: [Rule; ${rules.length}] = [${rules.join(',')}];
pub const MUZZLES: [[f32; 3]; ${rules.length}] = [${muzzles.join(',')}];
`,
    'mesh.rs': `const MAX_VERTICES: usize = ${MAX_VERTICES};
const VERTICES: usize = ${report.vertices};
const SLOTS: usize = ${modes.length};
const OMIT: &[(usize,usize,usize)] = &[${omitted.join(',')}];
/// How much of src/shapes.rs builds the weapons, or 0 for src/wrc1.rs (#292).
pub const SHAPES: usize = ${stage};
pub const WARPS: &[(usize,usize,usize,usize,f32,f32,f32)] = &[${(stage ? shapes.warps : []).map(w => `(${w.map((x, i) => i < 4 ? x : float(x)).join(',')})`).join(',')}];
`,
    'weapons-preview.json': JSON.stringify({slots: modes.length, vertices: report.vertices,
      omitted: modes.flatMap((mode, slot) => (mode.omit ?? []).map(i => [slot, ...ranges[i]]))}),
    // Host map validation (#155): every catalog mode, equipped or not, with
    // its best piercing (charged shots included) and 1 if the game equips it
    // at the spawn. Maps place any mode as a pickup and default to that loadout.
    'weapons.txt': source.modes.map(({id}) => {
      const [{piercing, charged}] = resolveModes({...source, base: id, equipped: []});
      return `${id} ${Math.max(piercing, charged?.piercing ?? 0)} ${+[source.base, ...source.equipped].includes(id)}\n`;
    }).join(''),
    'cues.rs': `const CUES: [(usize,f32,f32,f32,f32,f32,f32); ${sounds.length}] = [${sounds.join(',')}];\n`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [file, contents] of Object.entries(compileWeapons()))
    writeFileSync(join(process.argv[2], file), contents);
}
