// Shader sources with their #slot and #include lines resolved and their constants
// filled in, shared by the build, the material sweep and the tests.
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {fillLayout} from './layout.mjs';

// The weapon's plasma at rest and charged, in display colour: #FFC66B and
// #FF5433 in src/applications/game/overlay.js.
export const PLASMA = {idle: [1, .776, .42], hot: [1, .329, .2]};

// The island's daylight in linear colour: from the sun face-on, and from the sky.
const DAY = {SUN_LIGHT: 'vec3(3.7, 3.1, 2.3)', SKY_LIGHT: 'vec3(.3, .38, .46)'};

// The core's shaders, each module's (ADR-0111) and each application's, in a folder of its
// own or with its code, and what the game puts into the level's. No two have the same name.
const SRC = new URL('../src/', import.meta.url);
const inside = (path) => existsSync(new URL(path, SRC)) ? readdirSync(new URL(path, SRC)).map((name) => `${path}${name}/`) : [];
const folders = () => ['core/', ...inside('modules/'), ...inside('applications/').flatMap((path) => [path, path + 'shaders/'])]
    .map((path) => new URL(path, SRC));
const SLOTS = new URL('applications/game/shaders/slots/', SRC);

// A module names no file of the game. A line `#slot sky` in its shaders is a place
// for the game's slots/sky.glsl. Another page (bare) leaves it out, or keeps the
// module's own lines where there are some: `#slot haze else`, the lines, `#end`.
// The lines between `#module shadows` and `#end` are for a page that takes that module.
// modules: those of the page, or nothing for all of them.
// A path in an #include starts at the file that has it.
function read(url, bare, modules) {
  const text = readFileSync(url, 'utf8')
      .replace(/^#module (\S+)\n([^]*?)^#end\n/gm, (_, name, own) => !modules || modules.includes(name) ? own : '')
      .replace(/^#slot (\S+)(?: else\n([^]*?)^#end)?$/gm, (_, name, own = '') => bare ? own : read(new URL(name + '.glsl', SLOTS)))
      .replace(/^#include (\S+)$/gm, (_, path) => read(new URL(path, url), bare, modules));
  if (/^#(slot|module|end)\b/m.test(text)) throw Error('Unreadable #slot or #module in ' + url.pathname);
  return text;
}

// A shader by its name alone, from whichever folder has it.
export function shaderSource(file, bare = false, modules) {
  const url = folders().map((folder) => new URL(file, folder)).find((url) => existsSync(url));
  if (!url) throw Error('No shader is named ' + file);
  return read(url, bare, modules);
}

// Writes src/layout.rs's values and then `constants`, GLSL text by name, over
// the NAMES in a shader. A name that is in neither stays, and does not compile.
// bare: as a page without the game's slots has it, and without the game's colours.
export function fillShader(file, layout, constants, bare, modules) {
  const games = {PLASMA_IDLE: `vec3(${PLASMA.idle})`, PLASMA_HOT: `vec3(${PLASMA.hot})`, ...DAY};
  const all = {...bare ? {} : games, ...constants};
  return fillLayout(shaderSource(file, bare, modules), layout)
      .replace(/\b[A-Z][A-Z0-9_]+\b/g, (name) => Object.hasOwn(all, name) ? all[name] : name);
}
