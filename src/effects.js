// State of the short-lived effects: falling glass, the hit flash, steam and
// the vaporization of a destroyed object. game.js reports what Rust's bolts
// did, and renderer.js draws from the fields.
export function createEffects() {
  let hitUntil = 0, hitPower = 0;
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
    flash: (now) => Math.max(0, (hitUntil - now) / 150) * (1 + hitPower * 5),
  };
  return effects;
}
