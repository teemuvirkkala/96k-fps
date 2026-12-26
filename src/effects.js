// State of the short-lived effects: falling glass, the hit flash, steam and
// the vaporization of a destroyed object. game.js reports what Rust's bolts
// did, and renderer.js draws from the fields.
/* global JOLT */
export function createEffects() {
  let hitUntil = 0, hitPower = 0, brokenAt = -1e9, hurtAt = -1e9, side = [0, 0];
  const effects = {
    // The shards of each broken lamp, oldest first: {age, pos}.
    glass: [],
    // Seconds since the last impact that destroyed something, where it was, and
    // how many vertices of removed objects follow the mesh in its buffer.
    age: 1, at: [], removed: 0,
    advance(dt) {
      const {glass} = effects;
      effects.age += dt;
      for (const g of glass) g.age += dt;
      while (glass.length && glass[0].age >= 4) glass.shift();
    },
    shatter: (pos) => effects.glass.push({age: 0, pos}),
    vaporize(removed, ...at) {
      Object.assign(effects, {age: 0, at, removed});
    },
    hit(now, damage) {
      hitUntil = now + 150;
      hitPower = Math.min(1, damage / 100);
    },
    // The suit took a hit from `right` and `ahead` of the view.
    struck(now, broken, ...from) {
      if (broken) brokenAt = now;
      else hurtAt = now;
      side = from;
    },
    // For post.frag: the side of the hit and the ripple's strength, negative
    // for a steady tint.
    ripple(now, reduced) {
      const left = Math.max(0, 1 - (now - brokenAt) / 700);
      return [...side, left && reduced ? -.6 : left];
    },
    // How far the view is knocked, in half screens.
    jolt(now, reduced) {
      const left = reduced ? 0 : Math.max(0, 1 - (now - hurtAt) / 260);
      return side.map((v, i) => (i ? -JOLT : JOLT) * v * left * left);
    },
    flash: (now) => Math.max(0, (hitUntil - now) / 150) * (1 + hitPower * 5),
  };
  return effects;
}
