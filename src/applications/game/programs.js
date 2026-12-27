import {start} from '../../core/render.js';
import {roomPrograms, startPrograms as startLevel} from '../../modules/level/scene.js';
import {postProgram} from '../../modules/post/post.js';
import {shadowProgram} from '../../modules/shadows/shadows.js';
/* global GV, GF, BV, BF, DF, IV, IF */

// What the level's light falls on, one function to start each: the two programs
// of the rooms and the gun's, without daylight or with it. A phone pays for code
// that a shader holds, used or not, so the level is drawn without daylight.
// reflect adds the room's reflection (reflections.js).
export function lit(gl, sky, reflect = false) {
  const change = (text) => text.replace('SKY false', 'SKY ' + sky).replace('REFLECT false', 'REFLECT ' + reflect);
  return [...roomPrograms(gl, change), () => start(gl, GV, change(GF))];
}

export const startPrograms = (gl) => startLevel(gl, {shadow: shadowProgram(gl), post: postProgram(gl), gun: start(gl, GV, GF), gunDepth: start(gl, GV, DF), bolt: start(gl, BV, BF)});

// The programs of the island, one function to start each: rooms and gun in
// daylight, then the PARTs of island.vert in their order.
export const outdoorPrograms = (gl) => [...lit(gl, true),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((part) => () => start(gl, IV.replace('PART 0', 'PART ' + part), IF.replace('PART 0', 'PART ' + part)))];
