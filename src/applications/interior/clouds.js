// The clouds outside the window (clouds.frag). The player never leaves the room, and what lies a kilometre away looks the same
// from all of it. So the clouds need no drawing in every frame: a frame draws a small part of a picture of the
// whole sky, and once that is finished the view goes over to it from the one before, while the wind carries both.
import {start} from '../../core/render.js';
/* global PV, CF */

// Texture units: the clear sky (air.rs), the two pictures on show, the noise and the heaps. page.js and outside.js have the others.
const Y = 20, SHOWN = [21, 22], N = 23, X = 24;
// Texels along the noise and the heaps, and a part of the picture across and up.
const GRAIN = 128, HEAPS = 512, PART = [64, 32];

export const cloudPrograms = (gl) => [0, 1, 2].map((part) => start(gl, PV, CF.replace('PART 0', 'PART ' + part)));

// air: the table of the clear sky. wide: the picture's texels from left to right, and twice those upwards.
export function createClouds(gl, [noise, heaps, picture], air, wide) {
  const D = gl.TEXTURE_2D, V = gl.TEXTURE_3D, high = wide / 2, across = wide / PART[0], parts = across * high / PART[1];
  const texture = (unit, target, wrap, filter, levels, ...size) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, t);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, side, wrap);
    target == V ? gl.texStorage3D(V, levels, ...size) : gl.texStorage2D(D, levels, ...size);
    return t;
  };
  // Draws all of a target.
  const draw = (w, h) => {
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const onto = (attach) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    attach();
    return f;
  };
  for (const program of [noise, heaps, picture]) {
    gl.useProgram(program);
    Object.entries({Y, N, X}).forEach(([name, unit]) => gl.uniform1i(gl.getUniformLocation(program, name), unit));
  }
  texture(Y, D, gl.CLAMP_TO_EDGE, gl.LINEAR, 1, gl.RGBA16F, AIR_SIDE, AIR_ROWS);
  gl.texSubImage2D(D, 0, 0, 0, AIR_SIDE, AIR_ROWS, gl.RGBA, gl.FLOAT, air);
  gl.disable(gl.DEPTH_TEST);

  gl.useProgram(noise);
  const layer = gl.getUniformLocation(noise, 'K'), grain = texture(N, V, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR, Math.log2(GRAIN) + 1, gl.RGBA8, GRAIN, GRAIN, GRAIN);
  const target = onto(() => {});
  for (let i = 0; i < GRAIN; i++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, grain, 0, i);
    gl.uniform1f(layer, (i + .5) / GRAIN);
    draw(GRAIN, GRAIN);
  }
  gl.deleteFramebuffer(target);
  gl.generateMipmap(V);

  gl.useProgram(heaps);
  const field = texture(X, D, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR, Math.log2(HEAPS) + 1, gl.RGBA8, HEAPS, HEAPS);
  onto(() => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, field, 0));
  draw(HEAPS, HEAPS);
  gl.generateMipmap(D);

  // The older and the newer one on show, and the one being drawn. at: the clouds' time in it.
  const pictures = [0, 1, 2].map(() => {
    const t = texture(SHOWN[0], D, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_LINEAR, Math.floor(Math.log2(wide)) + 1, gl.RGBA16F, wide, high);
    return {t, f: onto(() => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, D, t, 0)), at: 0};
  });
  const uA = gl.getUniformLocation(picture, 'A'), values = new Float32Array(4);
  let part = 0, made = 0, time = 0;
  return {
    values,
    // Tells a program where its textures are.
    units(program) {
      ['I', 'J'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), SHOWN[i]));
      gl.uniform1i(gl.getUniformLocation(program, 'Y'), Y);
      gl.uniform1i(gl.getUniformLocation(program, 'X'), X);
      gl.uniform1i(gl.getUniformLocation(program, 'W'), N);
    },
    // Draws the next `many` parts. passed: seconds since the last call. The clouds wait while nobody sees them. Returns whether
    // the pictures on show are ready, which the first is once it is whole.
    draw(passed, many = 1) {
      time += passed;
      const next = pictures[2];
      gl.useProgram(picture);
      gl.uniform4f(uA, 0, 0, 0, next.at);
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.f);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.SCISSOR_TEST);
      for (; many-- && part < parts; part++) {
        gl.scissor(part % across * PART[0], Math.floor(part / across) * PART[1], ...PART);
        draw(wide, high);
      }
      gl.disable(gl.SCISSOR_TEST);
      if (part == parts) {
        part = 0;
        made++;
        gl.activeTexture(gl.TEXTURE0 + SHOWN[1]);
        gl.bindTexture(D, next.t);
        gl.generateMipmap(D);
        // The older one on show has gone out of sight by now, and is drawn anew.
        pictures.push(pictures.shift());
        pictures[2].at = time;
      }
      // The first one has none before it.
      values.set([time - pictures[0].at, time - pictures[1].at, made > 1 ? part / parts : 1, time]);
      SHOWN.forEach((unit, i) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(D, pictures[i].t);
      });
      return made > 0;
    },
  };
}
