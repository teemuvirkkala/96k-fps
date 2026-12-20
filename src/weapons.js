// Slot zero is the bare gun. Up to three attachments reshape the shared
// src/splitrail.js recipe with warps and additional parts. Timing and charge
// cost use the same index in RULES in src/gameplay.rs.
// See docs/adr/0031-weapon-table.md.
//
// warps: [kind, axis, along, from, to, amount], applied in order to the base
//   mesh. Axes are 0 muzzle, 1 up and 2 left. The ramp rises from 0 at `from`
//   to 1 at `to` along `along` and holds beyond. Kind 0 adds amount * ramp to
//   `axis`; with axis == along it stretches the span and shifts what lies past
//   it. Kind 1 scales `axis` about zero by mix(1, amount, ramp).
// parts: [helper, material, ...arguments] for plate, block, tube or bevel in
//   src/overlay.js, in the weapon's own (warped) coordinates. A model unit is
//   about 10 cm: the overlay draws the gun 4.7 units from the eye with the
//   world camera's focal length, and a rifle sits about 47 cm from the eye.
// secondary: what the secondary trigger does, 'High Power' (charge, with a
//   charge time in RULES) or 'Scope' (hold to look through it at `zoom`).
// kick: [track in src/bolt.js, milliseconds] for an uncharged shot.
// cue: sound row in CUES in src/audio.rs. speed: uncharged bolt speed in m/s.
// muzzle: where bolts start, in the weapon's coordinates, if not the base
//   muzzle reshaped by the warps.
import {optic, brake, mounted} from './attachments.js';
import {baseNames} from './splitrail.js';

export function compose({base = baseNames, additions = [], ...mode}) {
  if (!base.includes('receiver') || new Set(base).size !== base.length ||
      base.some(name => !baseNames.includes(name))) throw new Error('invalid base assemblies');
  const omit = baseNames.flatMap((name, i) => base.includes(name) ? [] : [i]);
  return {...mode, ...mounted(additions), ...(omit.length ? {omit} : {})};
}

function recipes() {
  return [
    compose({name: 'SPLITRAIL', secondary: 'High Power', kick: [0, 120], cue: 0, speed: 125, zoom: 1,
      warps: []}),
    // Twice the Splitrail's bolt speed, and a 10x scope.
    compose({name: 'LONGRAIL', secondary: 'Scope', kick: [3, 420], cue: 5, speed: 250, zoom: 10,
      warps: [
        [1, 2, 0, .4, 1.4, .7],      // slim the fore end to 70 % width
        [1, 1, 0, .6, 1.6, .86],     // and lower it
        [0, 0, 0, .85, 1.95, 1.6],   // stretch the coil section into a long barrel
        [0, 0, 0, -1.3, -2.1, -.45], // lengthen the stock
      ],
      additions: [
        {at: [-1.2, 1.25, 0], assembly: optic({length: 3.5, radius: .15, lens: .2,
          mounts: [[1.05, .2], [2.1, .18]]})},
        {at: [4.8, .18, 0], assembly: brake({length: .42, radius: .085, rings: 3, spacing: .11})},
      ]}),
  ];
}

// Node fixtures evaluate the same source that tools/build.mjs embeds.
export const weapons = typeof BUNDLED === 'undefined' ? recipes() : WEAPON_ROWS;

// The base point p reshaped for weapon k.
export function warp(k, p, modes = weapons) {
  p = [...p];
  for (const [kind, axis, along, from, to, amount] of modes[k].warps) {
    const r = Math.min(1, Math.max(0, (p[along] - from) / (to - from)));
    if (kind) p[axis] *= 1 + (amount - 1) * r;
    else p[axis] += amount * r;
  }
  return p;
}

// Share of the change applied at muzzle coordinate x when the switch is at T
// (0 to 1): the change sweeps from the stock to the muzzle. Match gun.vert.
export function sweep(T, x) {
  const s = Math.min(1, Math.max(0, T * 1.6 - Math.min(1, Math.max(0, (x + 2.7) * .18)) * .6));
  return s * s * (3 - 2 * s);
}
