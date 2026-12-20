// Weapon recipes. Every weapon is the base mesh in src/overlay.js reshaped by
// warps, plus parts of its own that grow in when it is selected. The rules
// (ammo, reload, charge, shot interval, switch time) are the row with the
// same index in RULES in src/gameplay.rs. See docs/adr/0031-weapon-table.md.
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
export const weapons = [
  {name: 'SPLITRAIL', secondary: 'High Power', kick: [0, 120], cue: 0, speed: 125, zoom: 1,
    warps: [], parts: []},
  // Twice the Splitrail's bolt speed, and a 10x scope.
  {name: 'LONGRAIL', secondary: 'Scope', kick: [3, 420], cue: 5, speed: 250, zoom: 10, muzzle: [4.8, .18, 0],
    warps: [
      [1, 2, 0, .4, 1.4, .7],      // slim the fore end to 70 % width
      [1, 1, 0, .6, 1.6, .86],     // and lower it
      [0, 0, 0, .85, 1.95, 1.6],   // stretch the coil section into a long barrel
      [0, 0, 0, -1.3, -2.1, -.45], // lengthen the stock
    ],
    parts: [
      // Scope, at 1 unit = 10 cm: a 30 mm tube and a 40 mm objective lens,
      // 350 mm from the ocular glass at x = -1.2 to the objective at 2.3.
      ['tube', 8, -1.203, 1.25, 0, .16, .006],
      ['tube', 2, -.99, 1.25, 0, .19, .42],
      ['tube', 3, -1.185, 1.25, 0, .198, .03],
      ['tube', 5, -.73, 1.25, 0, .17, .1],
      ['tube', 3, .41, 1.25, 0, .15, 2.18],
      ['tube', 5, 1.56, 1.25, 0, .19, .12],
      ['tube', 2, 1.95, 1.25, 0, .23, .66],
      ['tube', 3, 2.285, 1.25, 0, .235, .03],
      ['tube', 8, 2.297, 1.25, 0, .2, .006],
      // elevation and windage turrets
      ['tube', 2, .35, 1.46, 0, .08, .16, 1, 16],
      ['tube', 5, .35, 1.555, 0, .085, .03, 1, 16],
      ['tube', 2, .35, 1.25, .19, .07, .14, 2, 16],
      // two mounts with 30 mm rings
      ['block', 0, -.15, .83, 0, .14, .55, .2],
      ['tube', 2, -.15, 1.25, 0, .165, .1],
      ['block', 0, .9, .83, 0, .14, .55, .18],
      ['tube', 2, .9, 1.25, 0, .165, .1],
      // muzzle brake with three vent rings
      ['tube', 2, 4.56, .18, 0, .085, .42, 0, 16],
      ['tube', 3, 4.47, .18, 0, .095, .03, 0, 16],
      ['tube', 3, 4.58, .18, 0, .095, .03, 0, 16],
      ['tube', 3, 4.69, .18, 0, .095, .03, 0, 16],
    ]},
];

// The base point p reshaped for weapon k.
export function warp(k, p) {
  p = [...p];
  for (const [kind, axis, along, from, to, amount] of weapons[k].warps) {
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
