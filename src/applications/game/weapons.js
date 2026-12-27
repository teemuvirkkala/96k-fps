// Slot zero is the bare gun. Up to three attachments reshape the shared
// assets/weapons/assemblies.json recipe with warps and additional parts. Timing and charge
// cost use the same index in RULES in src/applications/game/gameplay.rs.
// See docs/adr/0031-weapon-table.md.
//
// warps: [kind, axis, along, from, to, amount], applied in order to the base
//   mesh. Axes are 0 muzzle, 1 up and 2 left. The ramp rises from 0 at `from`
//   to 1 at `to` along `along` and holds beyond. Kind 0 adds amount * ramp to
//   `axis`; with axis == along it stretches the span and shifts what lies past
//   it. Kind 1 scales `axis` about zero by mix(1, amount, ramp).
// parts: [helper, material, ...arguments] for plate, block, tube or bevel in
//   src/applications/game/weapon_rows.rs, in the weapon's own (warped) coordinates. A model unit is
//   about 10 cm: the overlay draws the gun 4.7 units from the eye with the
//   world camera's focal length, and a rifle sits about 47 cm from the eye.
// secondary: what the secondary trigger does, 'High Power' (charge, with a
//   charge time in RULES) or 'Scope' (hold to look through it at `zoom`).
// kick: [track in src/applications/game/bolt.js, milliseconds] for an uncharged shot.
// cue: name in assets/sounds/cues.json. speed: uncharged bolt speed in m/s.
// energy: units an uncharged shot draws from the shared pool (default 1).
// damage, piercing: hit points an uncharged hit removes from a target whose
//   armor rating is at most `piercing` (default 0). headshot: damage on a head
//   hit (default `damage`). charged: {damage, piercing} of a High Power
//   release, required with that secondary. See docs/adr/0038-shot-damage.md.
// accessories: names from accessories in src/applications/game/weapon-data.js. Scope requires 'scope'.
// caliber: drawn diameter of an uncharged bolt in metres (default 7.62 mm).
// muzzle: where bolts start, in the weapon's coordinates, if not the base
//   muzzle reshaped by the warps.
const host = typeof BUNDLED === 'undefined' ? await import('./weapon-catalog.js') : null;
export const compose = host?.compose;

// Node fixtures evaluate the same source that tools/build.mjs embeds.
export const weapons = host ? host.resolveModes(host.catalog()) : WEAPON_ROWS;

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
