// The lamps as Rust hands them to the page: the uniform buffer of
// src/modules/level/shaders/lamps.glsl. The build writes its sizes to target/lamps.json.
import {readFileSync} from 'node:fs';

// {count, stride, hosts, shadows, words}: lamps, floats per lamp, rooms, shadow
// maps, and 32-bit words in all.
export const lampSizes = () => JSON.parse(readFileSync(new URL('../target/lamps.json', import.meta.url)));

// words are the buffer's 32-bit words. As floats the lists could change on the
// way out of a page. Gives every lamp, and each room's lamps by number.
export function readLamps(words, {count, stride, hosts}) {
  const f = new Float32Array(Uint32Array.from(words).buffer);
  const lamps = Array.from({length: count}, (_, light) => {
    const row = f.subarray(light * stride, (light + 1) * stride);
    return {light, at: [...row.subarray(0, 3)], radius: row[3], power: row[7], layer: row[17], broken: row[18]};
  });
  const lists = Array.from({length: hosts}, (_, h) =>
    lamps.map(({light}) => light).filter((i) => words[count * stride + 4 * h + (i >> 5)] >>> i & 1));
  return {lamps, lists};
}
