// Shadow maps: one depth layer per lamp that casts shadows, sampled with hardware comparison
// from unit 2. light.glsl looks them up between its lines `#module shadows` and `#end`.
import {start} from '../../core/render.js';
/* global SV, DF, LAMP_COUNT, LAMP_STRIDE, SHADOW_COUNT */

export const shadowProgram = (gl) => start(gl, SV, DF);

// program is checked already. The mesh whose vertices it draws is bound, and bounds has the
// low and the high corner of every `group` of them.
export function createShadows(gl, program, bounds, group) {
  const uQ = gl.getUniformLocation(program, 'Q'), uH = gl.getUniformLocation(program, 'H');
  // The light's projection mirrors the image, so back-face culling keeps the
  // faces turned away from the light: surfaces facing it never shadow themselves.
  const SM = 512, T = gl.TEXTURE_2D_ARRAY, texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(T, texture);
  gl.texStorage3D(T, 1, gl.DEPTH_COMPONENT24, SM, SM, SHADOW_COUNT);
  gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const buffer = gl.createFramebuffer();
  // Draws the map of each lamp with a bit in stale, or of all: what its light reaches of the
  // vertices from first up to n, with doors lifted by lift. lamps is the uniform buffer of lamps.glsl.
  return (lamps, all, stale, lift, first, n) => {
    for (let i = 0; i < LAMP_COUNT; i++) {
      // The layer of its map, or -1 without shadows.
      const row = i * LAMP_STRIDE, layer = lamps[row + 17];
      if (layer < 0 || !(all || stale[i >> 5] >> i & 1)) continue;
      gl.useProgram(program);
      gl.uniform1f(uH, lift);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.viewport(0, 0, SM, SM);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, texture, 0, layer);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform3fv(uQ, lamps, row, 3);
      // Nothing further off than the light goes can shade what it shines on, and nothing
      // above the lamp. Groups that follow each other take one draw.
      const near = (b) => {
        let sum = 0;
        for (let k = 0; k < 3; k++) sum += Math.max(bounds[b + k] - lamps[row + k], 0, lamps[row + k] - bounds[b + k + 3]) ** 2;
        return bounds[b + 1] < lamps[row + 1] && sum < (lamps[row + 3] * SHADOW_REACH) ** 2;
      };
      for (let v = 0, from; v < n; v += group) {
        for (from = v; v < n && near(v / group * 6);) v += group;
        const start = Math.max(from, first), end = Math.min(v, n);
        if (end > start) gl.drawArrays(gl.TRIANGLES, start, end - start);
      }
    }
  };
}
