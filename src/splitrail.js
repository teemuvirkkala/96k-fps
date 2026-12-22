import recipe from '../assets/weapons/assemblies.json' with {type: 'json'};

// Two tubes and a hex socket stacked on a side face, facing away from z = 0.
// Rounding to WRC1's 0.00001 units keeps the rows as short as written ones.
function screw(x, y, z, radius) {
  const round = v => Math.round(v * 1e5) / 1e5, out = Math.sign(z);
  return [
    ['tube', 3, x, y, z, radius, .025, 2, 16],
    ['tube', 5, x, y, round(z + out * .014), round(radius * .78), .018, 2, 12],
    ['tube', 3, x, y, round(z + out * .024), round(radius * .41), .012, 2, 6],
  ];
}

export const baseNames = recipe.order;

// Keep the supplied profile so reference meshes use the same ring as tubes.
export function splitrail(profile, source = recipe) {
  const {assemblies, version, order} = source;
  if (version !== 1 || !Array.isArray(order) ||
      new Set(order).size !== order.length ||
      !assemblies || Object.keys(assemblies).length !== order.length)
    throw new Error('Invalid assemblies.json version or order');
  return order.map(name => {
    const rows = assemblies[name];
    if (!Array.isArray(rows)) throw new Error('Invalid assembly ' + name);
    return rows.flatMap((row, i) => {
      const path = name + '[' + i + ']';
      if (!Array.isArray(row)) throw new Error('Invalid row in ' + path);
      if (row[0] === 'repeat') {
        const [, count, step, body] = row;
        if (!Number.isInteger(count) || count < 1 || count > 32 ||
            !Array.isArray(step) || step.length !== 3 || !step.every(Number.isFinite) ||
            !Array.isArray(body) || !body.length || body.length > 8 ||
            !body.every(p => Array.isArray(p) && ['block', 'tube', 'bevel'].includes(p[0])))
          throw new Error('Invalid repeat in ' + path);
        return Array.from({length: count}, (_, k) => body.map(part => {
          const copy = part.slice();
          step.forEach((delta, axis) => copy[axis + 2] += delta * k);
          return copy;
        })).flat();
      }
      if (row[0] === 'screw') {
        const [, ...args] = row;
        if (args.length !== 4 || !args.every(Number.isFinite) || !args[2] || args[3] <= 0)
          throw new Error('Invalid screw in ' + path);
        return screw(...args);
      }
      if (row[0] !== 'ring') return [row.slice()];
      const [, count, radius, part] = row;
      if (!Number.isInteger(count) || count < 3 || count > 32 ||
          !Number.isFinite(radius) || radius <= 0 || part?.[0] !== 'tube')
        throw new Error('Invalid ring in ' + path);
      return profile(count, radius).map(([u, v]) => {
        const copy = part.slice();
        copy[3] += u;
        copy[4] += v;
        return copy;
      });
    });
  });
}
