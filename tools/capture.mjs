import {readFileSync} from 'node:fs';
import {readLayout} from './layout.mjs';

// Playwright serializes install without its module scope.
export const layout = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));

// Installed by Playwright in each fresh page. All reads of the drawing
// buffer happen synchronously in the same task as the draw.
// `sampling` overrides the filtering of the two arrays and the detail map:
// {detail: 'nearest' | 'linear' (texels within each mip level), detailAF,
// arrayAF, bias}. Unset: as shipped (trilinear detail, 8x AF on the arrays).
// `size` is the picture of draw(), in CSS pixels. `swaps` holds shaders to compile
// in place of the page's own, by the page's text; `swapped` counts them.
// `lamps` is lampSizes() of lamps.mjs, for what reads the lamps or their maps.
export function install({mode, side, scale, exportMaps, sampling, layout, overhead, size = {width: 1280, height: 720}, swaps = {}, lamps}) {
  const {PTR_ALBEDO, PTR_NORMALS, PTR_HEIGHT, PTR_DETAIL, PTR_LAMPS, FRAME_EYE_START} = layout;
  sampling ??= {
    af16: {detail: 'linear', detailAF: 16, arrayAF: 16},
    bias: {bias: -.5},
  }[mode] ?? {};
  const anisotropy = [];
  let changes = 0;
  let pose, maps;
  function check(condition, message) {
    if (!condition) throw Error(message);
  }
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c.getContext('2d', {willReadFrequently: true});
  }
  function png(ctx) {
    return ctx.canvas.toDataURL().split(',')[1];
  }
  window.capture = {
    prepare(e) {
      check(e.texture_size() == side, 'Wrong generator build');
      if (exportMaps) {
        const bytes = 10 * side * side * 4;
        const copy = (i, length) => new Uint8Array(e.memory.buffer, e.ptr(i), length).slice();
        maps = [copy(PTR_ALBEDO, bytes), copy(PTR_NORMALS, bytes),
          new Float32Array(copy(PTR_HEIGHT, bytes).buffer), copy(PTR_DETAIL, 256 ** 2 * 4)];
      }
      return side;
    },
    map({layer, channel}) {
      const [a, b, height, detail] = maps;
      const n = channel == 'detail' ? 256 : side;
      const ctx = canvas(n, n), image = ctx.createImageData(n, n), out = image.data;
      const first = layer * n * n;
      if (channel == 'height-f32')
        return new Uint8Array(height.buffer, first * 4, n * n * 4).toBase64();
      const top = channel == 'height' ? height.subarray(first, first + n * n).reduce((most, v) => Math.max(most, v), 1.5) : 0;
      for (let i = 0; i < n * n; i++) {
        const p = i * 4, j = (first + i) * 4;
        const source = channel == 'detail' ? detail : channel == 'albedo' ? a : b;
        out[p] = source[j];
        out[p + 1] = source[j + 1];
        out[p + 2] = source[j + 2];
        out[p + 3] = 255;
        if (channel == 'normal') {
          const x = b[j] / 127.5 - 1, y = b[j + 1] / 127.5 - 1;
          out[p + 2] = 127.5 * (1 + Math.sqrt(Math.max(0, 1 - x * x - y * y)));
        } else if (channel != 'albedo' && channel != 'detail') {
          const v = channel == 'gloss' ? a[j + 3] :
              channel == 'roughness' ? 255 - .92 * a[j + 3] :
              channel == 'metalness' ? b[j + 2] :
              channel == 'emission' ? b[j + 3] : 255 / top * height[first + i];
          out[p] = out[p + 1] = out[p + 2] = v;
        }
      }
      ctx.putImageData(image, 0, 0);
      return png(ctx);
    },
    swapped: 0,
    shader(s) {
      if (Object.hasOwn(swaps, s)) return this.swapped++, swaps[s];
      function change(from, to) {
        check(s.includes(from), 'Missing shader hook ' + from);
        changes++;
        s = s.replaceAll(from, to);
      }
      if (s.includes('uniform sampler2DArray A')) {
        if (overhead) {
          // Remove ceilings only in the colour pass. Keep live shadows and
          // add fill to the sealed corridor which has no light fixture.
          change('void main(){', 'void main(){if(P.y>3.75)discard;');
          change('normalize(E.xyz-P)', 'vec3(0,1,0)');
          change('.012*length(E.xyz-P)', '.035');
          change('vec3 delta=', 'if(P.z>12.)c+=cd*.42;vec3 delta=');
        }
        if (mode == 'unlit') change('o=vec4(c,1.-X);', 'o=vec4(a.rgb,1.-X);');
        if (mode == 'roughness') change('o=vec4(c,1.-X);', 'o=vec4(vec3(1.-a.a*.92),1.-X);');
        if (mode == 'fine-only' || mode == 'large-fine-only') change('micro.xy+=mid*', 'micro.xy+=0.*mid*');
        if (mode == 'no-detail') change('if(M==4.||M>=7.)micro=vec3(0);', 'micro=vec3(0);');
        if (mode == 'count') change('o=vec4(c,1.-X);', 'o=vec4(1,0,0,0);');
        const bias = sampling.bias;
        if (bias) {
          for (const t of ['A', 'B']) change('texture(' + t + ',Q)', 'texture(' + t + ',Q,' + bias + ')');
          change('t1*w,t2*w', 't1*w*exp2(' + bias + '),t2*w*exp2(' + bias + ')');
        }
      }
      if (mode == 'count' && s.includes('o=X<.5?')) change('o=X<.5?vec4(display(col),1):vec4(col,.6+.115*dot(P.xz,K.xy));', 'o=vec4(0,1,0,0);');
      if (s.includes('uniform sampler2D T,B')) {
        if (mode == 'no-fxaa') change('c=fxaa((vec2(p)+.5)/size,a.rgb,size);', 'c=a.rgb;');
        if (mode == 'no-bloom') change('.08*texture(B,U)', '0.*texture(B,U)');
        if (mode == 'unlit') change('o=vec4(c,1);',
            'o=vec4(pow(texelFetch(T,p,0).rgb,vec3(1./2.2)),1);');
        if (mode == 'roughness') change('o=vec4(c,1);', 'o=vec4(texelFetch(T,p,0).rgb,1);');
      }
      return s;
    },
    filter(gl, af, target) {
      check(af && gl.getParameter(af.MAX_TEXTURE_MAX_ANISOTROPY_EXT) >= 16, '16x AF required');
      const levelZero = mode == 'nearest' || mode == 'linear';
      const detail = target == gl.TEXTURE_2D;
      if (levelZero) {
        const filter = mode == 'nearest' ? gl.NEAREST : gl.LINEAR;
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, 0);
      } else if (sampling.detail && detail) {
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER,
            sampling.detail == 'nearest' ? gl.NEAREST_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_LINEAR);
      }
      const value = levelZero ? 1 : detail ? sampling.detailAF ?? 1 : sampling.arrayAF ?? 8;
      gl.texParameterf(target, af.TEXTURE_MAX_ANISOTROPY_EXT, value);
      const actual = gl.getTexParameter(target, af.TEXTURE_MAX_ANISOTROPY_EXT);
      check(actual == value, 'AF mismatch');
      anisotropy.push(actual);
    },
    camera(e, F, aspect) {
      // An optional fifth value lifts the feet, in metres.
      const [x, z, yaw, pitch, feet = 0] = pose;
      e.pose(x, z, yaw, pitch, feet);
      const weapon = e.frame(0, aspect);
      check(F[FRAME_EYE_START] == Math.fround(pose[0]) && Math.abs(F[FRAME_EYE_START + 1] - feet - 1.65) < 1e-5 &&
          F[FRAME_EYE_START + 2] == Math.fround(pose[1]) && F[FRAME_EYE_START + 3] == 0, 'Camera mismatch');
      if (overhead) {
        F.set(overhead.matrix, layout.FRAME_VIEW_START);
        // Rust listed what the player sees.
        new Uint8Array(F.buffer, e.ptr(layout.PTR_SEEN), layout.MAX_VERTICES / layout.GROUP_VERTICES).fill(1);
      }
      this.frame = Array.from(F);
      if (lamps) this.lamps = Array.from(new Uint32Array(F.buffer, e.ptr(PTR_LAMPS), lamps.words));
      return this.cooling ? weapon | 1 << layout.STATE_RELOADING | layout.STATE_FRACTION_ONE / 2 : weapon;
    },
    ready(loop, gl, hdr) {
      // room.frag is compiled twice.
      const expected = {overhead: 8, unlit: 3, roughness: 3, 'fine-only': 2, 'large-fine-only': 2, 'no-detail': 2, 'no-bloom': 1, 'no-fxaa': 1, count: 3};
      check(changes == (expected[mode] ?? 0) + (sampling.bias ? 6 : 0), 'Missing shader variant for ' + mode);
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
      // The resolved linear scene (unit 6), four floats a pixel, the bottom row first.
      const readScene = () => {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, scene = new Float32Array(w * h * 4);
        gl.activeTexture(gl.TEXTURE6);
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, scene);
        gl.deleteFramebuffer(f);
        return scene;
      };
      // Without a crop, only the full picture.
      this.draw = ({view, crop}) => {
        pose = view;
        loop(0);
        const {width: w, height: h} = overhead ?? size;
        check(hdr(), 'RGBA16F HDR required');
        check(gl.drawingBufferWidth == w * scale && gl.drawingBufferHeight == h * scale, 'Resolution mismatch');
        const full = canvas(w, h);
        full.drawImage(gl.canvas, 0, 0, w, h);
        const images = {full: png(full)};
        if (scale == 2) images.original = gl.canvas.toDataURL().split(',')[1];
        const [x, y, cw, ch] = crop ?? [0, 0, w, h];
        const pixels = full.getImageData(x, y, cw, ch).data;
        check(pixels.some((v, i) => v != pixels[i % 4]), 'Blank crop');
        for (const zoom of crop ? [1, 3] : []) {
          const ctx = canvas(cw * zoom, ch * zoom);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(full.canvas, x, y, cw, ch, 0, 0, cw * zoom, ch * zoom);
          images['crop-' + zoom] = png(ctx);
        }
        const error = gl.getError();
        check(!error && !gl.isContextLost(), 'WebGL error ' + error);
        return {images, renderer, anisotropy, hdr: hdr(), lamps: this.lamps, resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight]};
      };
      // Draw the weapon too and read the resolved linear scene (unit 6) back.
      // Its alpha is the weapon's view depth and 0 on the world (gun.frag).
      // Returns the weapon's pixel count, its mean linear luminance in `crop`
      // and, for the weapon and the world, the median difference in 1/255
      // between the canvas and exposure, ACES and gamma of the scene. The grain
      // alone makes that 1.6. Needs mode `no-fxaa`: FXAA mixes a pixel with others.
      // `unshadowed` empties the cached shadow maps first, for good: the page
      // redraws them only when the door moves or the mesh changes. `cooling` turns
      // the display red. `spill` counts the weapon's pixels whose red on the canvas
      // is more than 24/255 above that of the scene: bloom and grain add less.
      this.weaponLight = ({view, crop: [cx, cy, cw, ch], unshadowed, cooling}) => {
        if (unshadowed) {
          gl.activeTexture(gl.TEXTURE2);
          const t = gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY), f = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, f);
          for (let i = 0; i < lamps.shadows; i++) {
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, t, 0, i);
            gl.clear(gl.DEPTH_BUFFER_BIT);
          }
          gl.deleteFramebuffer(f);
        }
        this.weapon = true;
        this.cooling = cooling;
        const {images} = this.draw({view, crop: [0, 0, 1280, 720]});
        this.weapon = this.cooling = false;
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, shown = new Uint8Array(w * h * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, shown);
        const scene = readScene();
        let pixels = 0, sum = 0, n = 0, spill = 0;
        // Clamped as in tone.glsl: an edge can be a little below 0, whose root is NaN and spoils the sort.
        const tone = [[], []], curve = (c) => 255 * Math.min(1, Math.max(0, c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14))) ** (1 / 2.2);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4, weapon = scene[i + 3] > .036, top = h - 1 - y;
          // The lens darkens the corners before the tone curve (post.frag).
          const lens = 1.8 * (1 - .14 * ((2 * (x + .5) / w - 1) ** 2 + (2 * (y + .5) / h - 1) ** 2));
          tone[+!weapon].push(Math.abs(shown[i + 1] - curve(scene[i + 1] * lens)));
          if (!weapon) continue;
          spill += shown[i] - curve(scene[i] * lens) > 24;
          pixels++;
          if (x < cx || x >= cx + cw || top < cy || top >= cy + ch) continue;
          sum += .2126 * scene[i] + .7152 * scene[i + 1] + .0722 * scene[i + 2];
          n++;
        }
        check(n, 'No weapon in the crop');
        return {pixels, spill, luminance: sum / n, image: images.full,
          tone: tone.map(t => t.sort((a, b) => a - b)[t.length >> 1])};
      };
      // How often each pixel is shaded, in `count` mode: the shaders write 1, red
      // for the room and green for the gun, and blending adds them up after the
      // depth test. The room is drawn without the gun in front. Multisampling
      // counts an edge by the share of the pixel it covers. The room's mean is
      // over the screen, the gun's over the pixels it touches. Each heat map
      // goes from black (0) through blue (1), green (2) and yellow (3) to white
      // (4 or more).
      this.count = ({view}) => {
        const heat = [[0, 0, 0], [40, 60, 160], [30, 150, 110], [240, 200, 40], [255, 255, 255]];
        const means = {}, maps = {};
        pose = view;
        for (const [channel, name] of ['room', 'gun'].entries()) {
          this.weapon = !!channel;
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          loop(0);
          gl.disable(gl.BLEND);
          // The page's first frame sizes the canvas.
          const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
          check(hdr(), 'RGBA16F HDR required');
          check(w == 1280 * scale && h == 720 * scale, 'Resolution mismatch');
          const scene = readScene(), ctx = canvas(w, h), image = ctx.createImageData(w, h);
          let sum = 0, touched = 0;
          for (let i = 0; i < w * h; i++) {
            const n = scene[i * 4 + channel], low = Math.min(3, Math.floor(n)), part = Math.min(1, n - low);
            const at = ((h - 1 - Math.floor(i / w)) * w + i % w) * 4;
            sum += n;
            touched += n > 0;
            for (let k = 0; k < 3; k++) image.data[at + k] = heat[low][k] + (heat[low + 1][k] - heat[low][k]) * part;
            image.data[at + 3] = 255;
          }
          ctx.putImageData(image, 0, 0);
          means[name] = sum / (channel ? touched || 1 : w * h);
          maps[name] = png(ctx);
        }
        this.weapon = false;
        const error = gl.getError();
        check(!error && !gl.isContextLost(), 'WebGL error ' + error);
        return {means, maps};
      };
      // Temporal instability over a slow camera path. Smooth motion changes a
      // pixel almost linearly from frame to frame, so the second difference of
      // luma is near zero; shimmer and seam flashes make it large. Returns its
      // mean, the share of pixels above `flash` and a map of the largest
      // second difference per pixel (white = 0.25 luma or more).
      this.motion = ({poses, crop, flash = .1}) => {
        const [x, y, cw, ch] = crop, full = canvas(1280, 720), n = cw * ch;
        const frames = [], peak = new Float32Array(n);
        let sum = 0, flashes = 0, count = 0, first = 0;
        for (const view of poses) {
          pose = view;
          loop(0);
          full.drawImage(gl.canvas, 0, 0, 1280, 720);
          const d = full.getImageData(x, y, cw, ch).data, l = new Float32Array(n);
          for (let i = 0; i < n; i++) l[i] = (.2126 * d[i * 4] + .7152 * d[i * 4 + 1] + .0722 * d[i * 4 + 2]) / 255;
          frames.push(l);
          if (frames.length > 3) frames.shift();
          if (frames.length > 1) {
            const [a, b] = frames.slice(-2);
            for (let i = 0; i < n; i++) first += Math.abs(b[i] - a[i]);
          }
          if (frames.length < 3) continue;
          const [a, b, c] = frames;
          for (let i = 0; i < n; i++) {
            const s = Math.abs(c[i] - 2 * b[i] + a[i]);
            sum += s;
            if (s > flash) flashes++;
            if (s > peak[i]) peak[i] = s;
          }
          count++;
        }
        const ctx = canvas(cw, ch), image = ctx.createImageData(cw, ch);
        for (let i = 0; i < n; i++) {
          image.data.fill(Math.min(255, peak[i] * 1020), i * 4, i * 4 + 3);
          image.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(image, 0, 0);
        const error = gl.getError();
        check(!error && !gl.isContextLost(), 'WebGL error ' + error);
        return {second: sum / count / n, first: first / (poses.length - 1) / n, flashes: flashes / count / n,
          peak: png(ctx)};
      };
      // Wall-clock time per frame at one pose after warm-up, waiting for the
      // GPU with a one-pixel read each frame. Only comparable on one machine.
      this.time = ({view, frames = 20, warm = 5}) => {
        pose = view;
        const px = new Uint8Array(4), times = [];
        for (let i = 0; i < warm + frames; i++) {
          const t = performance.now();
          loop(0);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          if (i >= warm) times.push(performance.now() - t);
        }
        times.sort((a, b) => a - b);
        return {median: times[frames >> 1], min: times[0], max: times.at(-1)};
      };
    },
  };
}
