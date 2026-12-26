import recipe from '../../../assets/weapons/assemblies.json' with {type: 'json'};
import {positional} from './weapon-rows.js';

export const baseNames = recipe.order;

// Keep the supplied profile so reference meshes use the same ring as tubes.
export function splitrail(profile, source = recipe) {
  const {assemblies, version, order} = source;
  if (version !== 1 || !Array.isArray(order) ||
      new Set(order).size !== order.length ||
      !assemblies || Object.keys(assemblies).length !== order.length)
    throw new Error('Invalid assemblies.json version or order');
  return order.map(name => positional(assemblies[name], 'assemblies.json ' + name, profile));
}
