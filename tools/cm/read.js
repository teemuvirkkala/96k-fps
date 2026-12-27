// Reads a packed page with the unpacker that is in it, in Node and in browsers.

// The boot script's two slices: from the unpacker to the end, and the packed streams alone.
export function sections(text) {
  const [, stub, data] = /slice\(-(\d+),-(\d+)\)/.exec(text) ?? [];
  if (!data) throw Error('Unknown page format');
  return {stub: Number(stub), data: Number(data)};
}

// Runs the inflated boot.js on the streams, with workers that work at once, and takes the game's
// script and Wasm where the page would start them.
export function unpackWith(stub, data) {
  let page;
  class Worker {
    constructor(code) { this.code = code; }
    terminate() {}
    postMessage(job) {
      const post = (data) => this.onmessage({data});
      Function('postMessage', `let onmessage;${this.code};return onmessage`)(post)({data: job});
    }
  }
  Function('b', 'Function', 'Worker', 'Blob', 'URL', 'document', stub)(data, (_, js) => (wasm) => { page = {js, wasm}; },
    Worker, function(parts) { return parts; }, {createObjectURL: ([code]) => code}, {getElementById() {}});
  return page;
}
