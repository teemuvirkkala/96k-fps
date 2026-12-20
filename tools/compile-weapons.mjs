import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {warp} from '../src/weapons.js';
import {catalog, resolveModes} from '../src/weapon-catalog.js';
import {cues, tracks} from '../src/weapon-data.js';
import {compile, MAX_VERTICES} from './wrc1.mjs';

// Display samples use base space. A mounted muzzle already uses warped space.
export function anchors(weapons) {
  const MUZZLE = [2.78, .56, 0];
  const anchor = (...p) => weapons.map((mode, k) => p.length ? warp(k, p, weapons) : mode.muzzle || warp(k, MUZZLE, weapons));
  const barrel = anchor(), label = anchor(-1.652, .358, .319), edge = anchor(-2.146, .358, .319),
    plasma = anchor(.724, -.222, .57);
  const screens = [false, true].map(side => [[0, 0], [.76, 0], [0, .35]].map(([u, v]) =>
    side ? anchor(-.08 - u, .25 - v, .51) : anchor(-1.332, .801 - v, .4 - u)));
  return [barrel, label, edge, plasma, screens];
}

// Node and direct Cargo builds both use this pure compilation step.
export function compileWeapons(source = catalog(), compact = true) {
  const modes = resolveModes(source);
  const {bytes, report, ranges} = compile({modes, compact});
  const rows = modes.map(({name, speed, zoom, kick, cue, caliber}) =>
    ({name, speed, zoom, kick, cue, caliber}));
  const rules = modes.map(({cost, energy, impact, speed, caliber, charge, cycle, equip}) =>
    `Rule { cost: ${cost}, shot: ${energy}, heavy: ${impact === 'heavy'}, speed: ${Number.isInteger(speed) ? speed + '.0' : speed}, caliber: ${caliber}, charge: ${charge}., cycle: ${cycle}., equip: ${equip}. }`);
  const omitted = modes.flatMap(({omit = []}, slot) =>
    omit.map(i => `(${slot},${ranges[i].join(',')})`));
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
`,
    'mesh.rs': `const MAX_VERTICES: usize = ${MAX_VERTICES};
const VERTICES: usize = ${report.vertices};
const SLOTS: usize = ${modes.length};
const OMIT: &[(usize,usize,usize)] = &[${omitted.join(',')}];
`,
    'weapons-preview.json': JSON.stringify({slots: modes.length, vertices: report.vertices,
      omitted: modes.flatMap((mode, slot) => (mode.omit ?? []).map(i => [slot, ...ranges[i]]))}),
    'cues.rs': `const CUES: [(usize,f32,f32,f32,f32,f32,f32); ${sounds.length}] = [${sounds.join(',')}];\n`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [file, contents] of Object.entries(compileWeapons()))
    writeFileSync(join(process.argv[2], file), contents);
}
