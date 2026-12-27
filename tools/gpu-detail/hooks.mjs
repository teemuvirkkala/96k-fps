// Where a build with --gpu-detail (#385) puts src/applications/game/gpu-detail.js into the page:
// an esbuild plugin that changes the text of two files as it reads them. The files stay free
// of the experiment, whose mere mention would rename variables in the game's own page.
import {readFileSync} from 'node:fs';

const HOOKS = {
  'game/game.js': [
    ["import {createEffects} from './effects.js';\n", "import {createEffects} from './effects.js';\nimport {createDetail, startDetail} from './gpu-detail.js';\n"],
    // Beside the page's own programs, which are sent off with one flush.
    ['const programs = startPrograms(gl);', 'const detail = startDetail(gl);\nconst programs = startPrograms(gl);'],
    ['{materials} = renderer;\n', '{materials} = renderer;\n  createDetail(gl, detail, e);\n'],
  ],
  // Rust's tile, which createDetail replaces.
  'level/renderer.js': [[`  image(4, PTR_DETAIL, 256, 256);
  gl.texParameteri(D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(D);
  if (DIAGNOSTICS) globalThis.capture.filter(gl, af, D);
`, '']],
};

export function hook(file, text) {
  for (const [from, to] of HOOKS[file]) {
    if (text.split(from).length != 2) throw Error(`${file} no longer has the line for --gpu-detail: ${from.trim()}`);
    text = text.replace(from, () => to);
  }
  return text;
}

export const hooks = {name: 'gpu-detail', setup(build) {
  for (const file of Object.keys(HOOKS))
    build.onLoad({filter: new RegExp(file.replace('.', '\\.') + '$')}, ({path}) => ({contents: hook(file, readFileSync(path, 'utf8')), loader: 'js'}));
}};
