// The page's wasm-opt settings and its short export names (ADR-0071). The build
// and every tool that measures the page's Wasm share them.

export const STRIP = ['--strip-debug', '--strip-producers', '--strip-target-features'];
// Flattening gives the second -Oz simpler code to rebuild, and it packs smaller.
// What grows the island and its plants stays apart from the clock's code that calls
// it: that packs smaller too, and system-size.mjs can tell them apart.
export const OPTIMIZE = ['--no-inline=*island*grow*', '--no-inline=*Models*grow*', '--flatten', '--rereloop', '-Oz', '-Oz'];

function uint(value) {
  const bytes = [];
  do bytes.push(value & 127 | (value > 127 ? 128 : 0)); while (value >>>= 7);
  return Buffer.from(bytes);
}

export const exportNames = (wasm) => WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map((e) => e.name);

// A copy of the module with other export names. Only the export section
// changes. Throws unless names has a different new name for every export.
export function renameExports(wasm, names) {
  wasm = Buffer.from(wasm);
  let at = 8;
  const read = () => {
    let value = 0, shift = 0, byte;
    do {
      byte = wasm[at++];
      value += (byte & 127) * 2 ** shift;
      shift += 7;
    } while (byte & 128);
    return value;
  };
  while (at < wasm.length) {
    const start = at, id = wasm[at++], length = read(), end = at + length;
    if (id != 7) {
      at = end;
      continue;
    }
    const count = read(), body = [uint(count)], used = new Set();
    for (let i = 0; i < count; i++) {
      const size = read(), name = wasm.toString('utf8', at, at += size), rest = at++;
      read(); // The index, after one byte for the kind.
      if (!Object.hasOwn(names, name)) throw new Error('No new name for Wasm export ' + name);
      const next = Buffer.from(names[name]);
      if (used.has(names[name])) throw new Error('Two Wasm exports named ' + next);
      used.add(names[name]);
      body.push(uint(next.length), next, wasm.subarray(rest, at));
    }
    const section = Buffer.concat(body);
    return Buffer.concat([wasm.subarray(0, start), Buffer.from([7]), uint(section.length), section, wasm.subarray(end)]);
  }
  throw new Error('No Wasm export section');
}

// Every export's name in the page: esbuild's choice for those the JS uses, then
// the shortest free ones for the rest.
export function shortNames(exports, chosen) {
  const names = {}, used = new Set(Object.values(chosen));
  let i = 0;
  for (const name of exports) {
    if (!Object.hasOwn(chosen, name)) {
      let next;
      do next = i.toString(36), i++; while (used.has(next));
      used.add(next);
      names[name] = next;
    } else names[name] = chosen[name];
  }
  return names;
}
