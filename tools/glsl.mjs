// Shader sources with their #slot and #include lines resolved and their constants
// filled in, shared by the build, the material sweep and the tests.
import {existsSync, readFileSync} from 'node:fs';
import {fillLayout} from './layout.mjs';

// The weapon's plasma at rest and charged, in display colour: #FFC66B and
// #FF5433 in src/overlay.js.
export const PLASMA = {idle: [1, .776, .42], hot: [1, .329, .2]};

// The island's daylight in linear colour: from the sun face-on, and from the sky.
const DAY = {SUN_LIGHT: 'vec3(3.7, 3.1, 2.3)', SKY_LIGHT: 'vec3(.3, .38, .46)'};

// The core's shaders and the game's (ADR-0109), and what the game puts into the core's.
const CORE = new URL('../src/core/shaders/', import.meta.url), GAME = new URL('../src/shaders/', import.meta.url);
const SLOTS = new URL('slots/', GAME);

// The core names no file of the game. A line `#slot sky` in its shaders is a place
// for the game's slots/sky.glsl. The core page (core) leaves it out, or keeps the
// core's own lines where there are some: `#slot haze else`, the lines, `#end`.
// A path in an #include starts at the file that has it.
function read(url, core) {
  const text = readFileSync(url, 'utf8')
      .replace(/^#slot (\S+)(?: else\n([^]*?)^#end)?$/gm, (_, name, own = '') => core ? own : read(new URL(name + '.glsl', SLOTS)))
      .replace(/^#include (\S+)$/gm, (_, path) => read(new URL(path, url), core));
  if (/^#(slot|end)\b/m.test(text)) throw Error('Unreadable #slot in ' + url.pathname);
  return text;
}

// A shader by its name alone, from whichever folder has it.
export const shaderSource = (file, core = false) => read(new URL(file, existsSync(new URL(file, CORE)) ? CORE : GAME), core);

// Writes src/layout.rs's values and then `constants`, GLSL text by name, over
// the NAMES in a shader. A name that is in neither stays, and does not compile.
// core: as the core page has it.
export function fillShader(file, layout, constants, core) {
  const all = {PLASMA_IDLE: `vec3(${PLASMA.idle})`, PLASMA_HOT: `vec3(${PLASMA.hot})`, ...DAY, ...constants};
  return fillLayout(shaderSource(file, core), layout)
      .replace(/\b[A-Z][A-Z0-9_]+\b/g, (name) => Object.hasOwn(all, name) ? all[name] : name);
}
