// What tools/shot.mjs and tools/shot-pages.mjs share: dist/ on a port of its own, headless
// Chromium, and a page that draws only the frames it is asked for.
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {server} from './serve.mjs';

export {server};
export const {chromium, devices} = createRequire(import.meta.url)('playwright');
export const out = new URL('../dist/shots/', import.meta.url).pathname;
// --only desktop or --only phone: one of the two viewports.
const onlyArg = process.argv.indexOf('--only');
export const only = onlyArg > 0 && process.argv[onlyArg + 1];
if (onlyArg > 0 && !['desktop', 'phone'].includes(only)) throw Error('Usage: --only desktop|phone');

mkdirSync(out, {recursive: true});
await new Promise((r) => server.listen(0, r));
export const address = `http://localhost:${server.address().port}/`;
export const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});

// Runs in the page before its scripts. A frame takes seconds on software WebGL
// and everything else waits for it, so once the page is up it draws only the
// frames the check asks for: draw(n) resolves after n more and then holds the
// frame loop.
export function holdFrames() {
  const raf = requestAnimationFrame;
  let left = Infinity, held = [], done;
  const request = f => raf(t => {
    left--;
    try { f(globalThis.held?.() ?? t); } finally { left || done(); } // An error must not hang the check.
  });
  requestAnimationFrame = f => { left ? request(f) : held.push(f); };
  globalThis.draw = n => new Promise(resolve => {
    left = n;
    done = resolve;
    held.splice(0).forEach(request);
  });
}
