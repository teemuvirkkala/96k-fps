// Shader sources with their #include lines resolved and their constants filled
// in, shared by the build, the material sweep and the tests.
import {readFileSync} from 'node:fs';
import {fillLayout} from './layout.mjs';

// The weapon's plasma at rest and charged, in display colour: #FFC66B and
// #FF5433 in src/overlay.js.
export const PLASMA = {idle: [1, .776, .42], hot: [1, .329, .2]};

// The island's daylight in linear colour: from the sun face-on, and from the sky.
const DAY = {SUN_LIGHT: 'vec3(3.2, 2.3, 1.5)', SKY_LIGHT: 'vec3(.28, .36, .46)'};

export const shaderSource = file => readFileSync(new URL('../src/shaders/' + file, import.meta.url), 'utf8')
    .replace(/^#include (\S+)$/gm, (_, name) => shaderSource(name));

// Writes src/layout.rs's values and then `constants`, GLSL text by name, over
// the NAMES in a shader. A name that is in neither stays, and does not compile.
export function fillShader(file, layout, constants) {
  const all = {PLASMA_IDLE: `vec3(${PLASMA.idle})`, PLASMA_HOT: `vec3(${PLASMA.hot})`, ...DAY, ...constants};
  return fillLayout(shaderSource(file), layout)
      .replace(/\b[A-Z][A-Z0-9_]+\b/g, (name) => Object.hasOwn(all, name) ? all[name] : name);
}
