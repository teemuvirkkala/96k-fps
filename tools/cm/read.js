// Reads a packed page with the unpacker that is in it, in Node and in browsers.

// The boot script's two slices: from the unpacker to the end, and the packed streams alone.
export function sections(text) {
  const [, stub, data] = /slice\(-(\d+),-(\d+)\)/.exec(text) ?? [];
  if (!data) throw Error('Unknown page format');
  return {stub: Number(stub), data: Number(data)};
}

// Runs the inflated unpacker on the streams, and takes the game's script and Wasm
// where the page would start them.
export function unpackWith(stub, data) {
  let page;
  Function('b', 'Function', stub)(data, (_, js) => (wasm) => { page = {js, wasm}; });
  return page;
}
