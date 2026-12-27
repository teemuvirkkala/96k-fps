import {weapons} from '../../src/applications/game/weapons.js';
import {compile as encode} from '../../tools/pack-weapons.mjs';
export * from '../../tools/pack-weapons.mjs';

// Retain the isolated two-mode benchmark API.
export function compile({includeLongrail = true, attachment = weapons[1]} = {}) {
  return encode({modes: includeLongrail ? [weapons[0], attachment] : [weapons[0]]});
}
