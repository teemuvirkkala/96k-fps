// The shaders of the phone test pages (bench/frame/) without their pictures: compiles and links every
// program of the game or of the interior page once as built and once for each run that edits a shader.
// Seconds in software WebGL, where drawing every run takes minutes. `npm run test:frame-bench -- --short`
// runs it on the last build. The pages' own code starts the programs, so none is listed twice.
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {CRAWLER_RUNS, DOOR_RUNS, ISLAND_RUNS, RUNS, editShaders} from '../bench/frame/runs.js';
import {INTERIOR_RUNS} from '../bench/frame/interior-runs.js';

const root = new URL('../', import.meta.url).pathname;

// What starts the programs of each page. Those that a page starts among other things, which
// cannot run here, are written out: the loading screen's, and the room's, the lens's and the light's of the interior page.
const PAGES = {
  game: {work: 'target/', runs: [...RUNS, ...CRAWLER_RUNS, ...ISLAND_RUNS, ...DOOR_RUNS], script: `
    import {checkPrograms, start} from './src/core/render.js';
    import {lit, outdoorPrograms, startPrograms} from './src/applications/game/programs.js';
    globalThis.link = (gl) => checkPrograms(gl, [startPrograms(gl), [...lit(gl, false, true), ...outdoorPrograms(gl)].map((start) => start()), start(gl, LV, LF)].flatMap((some) => Object.values(some).flat()));`},
  interior: {work: 'target/interior/', runs: INTERIOR_RUNS, script: `
    import {checkPrograms, start} from './src/core/render.js';
    import {outsidePrograms} from './src/applications/interior/outside.js';
    globalThis.link = (gl) => checkPrograms(gl, [...[[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [0, 1], [1, 1], [4, 1]].map(([part, pass]) => start(gl, IV, IF.replace('PART 0', 'PART ' + part).replace('PASS 0', 'PASS ' + pass))), start(gl, PV, LF), start(gl, PV, EF), ...outsidePrograms(gl)]);`},
};

// The versions to link: {name, shaders: file -> text}.
export const versions = (runs, {plain, small}) => [
  {name: 'As built', shaders: small}, {name: 'Readable', shaders: plain},
  ...runs.filter((run) => run.edits).map(({name, edits}) => ({name, shaders: editShaders(plain, edits)})),
];

// name: a key of PAGES. Returns the mistakes, and how many versions it linked.
export async function linkShaders(browser, name) {
  const {work, runs, script} = PAGES[name], read = (file) => readFileSync(root + work + file, 'utf8');
  const texts = JSON.parse(read('shaders.json'));
  // The name that the page's code has for each file, from the module that the build injects.
  const names = [...read('shaders.js').matchAll(/^export const (\w+) = (".*");$/gm)].map(([, name, text]) => {
    const file = Object.keys(texts.small).find((file) => [texts.small[file], texts.plain[file]].includes(JSON.parse(text)));
    return [name, file];
  });
  const {outputFiles: [bundle]} = await build({stdin: {contents: script, resolveDir: root}, bundle: true, write: false, format: 'iife', target: 'es2022', define: {DIAGNOSTICS: 'false'}});
  const page = await browser.newPage(), mistakes = [], list = versions(runs, texts);
  try {
    await page.addScriptTag({content: bundle.text});
    for (const {name, shaders} of list) mistakes.push(...await page.evaluate(({name, names, shaders}) => {
      for (const [short, file] of names) globalThis[short] = shaders[file];
      const gl = document.createElement('canvas').getContext('webgl2'), seen = new Set(), found = [], {shaderSource, compileShader} = gl;
      gl.shaderSource = (shader, text) => (seen.add(text.replace(/^#define .*\n/gm, '')), shaderSource.call(gl, shader, text));
      gl.compileShader = (shader) => {
        compileShader.call(gl, shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) found.push(gl.getShaderInfoLog(shader));
      };
      try { link(gl); } catch (error) { found.push(String(error)); }
      // A program that a page gains must be started above.
      for (const [, file] of names) if (!seen.has(shaders[file].replace(/^#define .*\n/gm, ''))) found.push(file + ' is in no program');
      gl.getExtension('WEBGL_lose_context').loseContext();
      return [...new Set(found)].map((text) => `${name}: ${text.trim()}`);
    }, {name, names, shaders}));
  } finally {
    await page.close();
  }
  return {mistakes, count: list.length};
}
