import recipe from '../assets/weapons/assemblies.json' with {type: 'json'};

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
