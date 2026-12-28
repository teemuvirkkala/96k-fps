// Opens the pages beside the game in headless Chromium as a desktop and as a phone, tries what a player
// does there and saves screenshots to dist/shots/. Fails on page errors.
// --core opens dist/core/index.html (npm run build:core), --walkable dist/walkable/index.html (npm run
// build:walkable), --interior dist/interior/index.html (npm run build:interior) once its light has settled,
// and --minimal dist/minimal/index.html (npm run build:minimal), whose pixels it checks.
// --only desktop or --only phone opens one of the two, but for --minimal. Needs Playwright, as tools/shot.mjs.
import {readFileSync} from 'node:fs';
import {readLayout} from './layout.mjs';
import {address as base, browser, devices, holdFrames, only, out, server} from './shot-browser.mjs';

if (!['core', 'minimal', 'walkable', 'interior'].some((name) => process.argv.includes('--' + name))) {
  console.error('Usage: node tools/shot-pages.mjs --core|--minimal|--walkable|--interior');
  process.exit(1);
}
let failed = false;

// --minimal: the minimal page (#361) on both viewports, as minimal-<viewport>.png. The
// picture must hold the solid of its Wasm module, where the camera sees it.
if (process.argv.includes('--minimal')) {
  const names = JSON.parse(readFileSync(new URL('../target/minimal/exports.json', import.meta.url)));
  const {PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].map(async ([name, options]) => {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(60000);
    const fail = (...why) => { failed = true; console.error(name, ...why); };
    page.on('pageerror', (e) => fail('page error:', e.message));
    page.on('console', (m) => m.type() == 'error' && fail('console:', m.text()));
    page.on('request', (r) => r.url() == base + 'minimal/index.html' || fail('request:', r.url()));
    await page.addInitScript(({frame, ptr, memory, init, PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE}) => {
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args), e = made.instance.exports;
        // Where the middle of each triangle that faces the camera is on the screen, from 0
        // to 1, and which way it looks. The solid is convex, so nothing hides one of them.
        globalThis.seen = () => {
          const n = e[init](), read = (i, length) => [...new Float32Array(e[memory].buffer, e[ptr](i), length)];
          e[frame](innerWidth / innerHeight);
          const view = read(PTR_FRAME, 16), v = read(PTR_VERTICES, n * VERTEX_STRIDE), found = [];
          for (let i = 0; i < v.length; i += 3 * VERTEX_STRIDE) {
            const [a, b, c] = [0, 1, 2].map((k) => {
              const p = [...v.slice(i + k * VERTEX_STRIDE, i + k * VERTEX_STRIDE + 3), 1];
              const [x, y, , w] = [0, 1, 2, 3].map((row) => p.reduce((sum, value, column) => sum + value * view[4 * column + row], 0));
              return [x / w, y / w];
            });
            if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) continue;
            found.push({x: (a[0] + b[0] + c[0]) / 6 + .5, y: .5 - (a[1] + b[1] + c[1]) / 6, face: v.slice(i + 3, i + 6).join()});
          }
          return found;
        };
        return made;
      };
    }, {...names, PTR_FRAME, PTR_VERTICES, VERTEX_STRIDE});
    await page.goto(base + 'minimal/index.html');
    await page.waitForFunction(() => document.getElementById('h').textContent != 'loading');
    const status = await page.textContent('#h');
    if (status) fail('status:', status);
    // What is wrong with a picture, or with a black one of its size.
    const mistakes = (picture, blank) => page.evaluate(async ([data, blank]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt())]));
      const {width, height} = image, canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d');
      context.fillRect(0, 0, width, height);
      if (!blank) context.drawImage(image, 0, 0);
      const {data: pixels} = context.getImageData(0, 0, width, height);
      const at = (x, y) => [...pixels.subarray(4 * ((y * height | 0) * width + (x * width | 0))).subarray(0, 3)].join();
      const wrong = [], shades = new Map(), triangles = seen();
      if (triangles.length < 6) wrong.push(`only ${triangles.length} triangles face the camera`);
      for (const {x, y, face} of triangles) {
        if (!(x > 0 && x < 1 && y > 0 && y < 1)) wrong.push(`${face} is off the screen`);
        else if (at(x, y) == '0,0,0') wrong.push(`${face} is not drawn`);
        else if (shades.has(face) && shades.get(face) != at(x, y)) wrong.push(`${face} has two shades`);
        else shades.set(face, at(x, y));
      }
      if (new Set(shades.values()).size < 3) wrong.push('its faces look alike');
      for (const x of [.01, .99]) for (const y of [.01, .99]) if (at(x, y) != '0,0,0') wrong.push(`something is in the corner ${x}, ${y}`);
      return wrong;
    }, [picture.toString('base64'), blank]);
    // As the page opens, then with the screen turned.
    const {width, height} = page.viewportSize();
    for (const [state, size] of [['', {width, height}], ['-turned', {width: height, height: width}]]) {
      await page.setViewportSize(size);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const picture = await page.screenshot({path: `${out}minimal-${name}${state}.png`}), wrong = await mistakes(picture, false);
      for (const what of wrong) fail(what + state);
      if (!(await mistakes(picture, true)).length) fail('the check passes for a blank canvas');
      console.log(name + state, wrong.length ? 'differs' : 'shows the solid');
    }
    const error = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
    if (error) fail('WebGL error', error);
    await page.close();
  }));
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}

// --core, --walkable and --interior: the core page (#339), the walkable page (#380) or the
// interior page on both viewports, as core-<viewport>-<state>.png. The player walks through the page's own
// controls until the wall ahead stops them. In the interior they first finish the puzzle and look out at the boat, and then draw both curtains, by mouse on
// the desktop and by touch on the phone, turn the star until the niche opens, look at the room again and swipe the light switch up.
const room = ['core', 'walkable', 'interior'].find((name) => process.argv.includes('--' + name));
if (room) {
  const names = JSON.parse(readFileSync(new URL(`../target/${room}/exports.json`, import.meta.url)));
  const {PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_DIAL, PTR_CONSTANTS, LIGHT_CONSTANTS, STAR_X, STAR_Y, NICHE_X, NICHE_Y, NICHE_Z, NICHE_WIDE, NICHE_TALL, NICHE_DEEP, PTR_PIECES, PIECES, PUZZLE_ACROSS, PUZZLE_X, PUZZLE_Y, PIECE_WIDE, PIECE_TALL, PTR_BOAT} = readLayout(readFileSync(new URL('../src/layout.rs', import.meta.url), 'utf8'));
  await Promise.all([
    ['desktop', {viewport: {width: 1280, height: 720}}],
    ['phone', {...devices['Pixel 7 landscape']}],
  ].filter(([name]) => !only || only == name).map(async ([name, options]) => {
    // A frame of the interior at a phone's full resolution takes software WebGL many seconds.
    const page = await browser.newPage(room == 'interior' ? {...options, deviceScaleFactor: 1} : options);
    page.setDefaultTimeout(180000);
    const fail = (...why) => { failed = true; console.error(name, ...why); };
    page.on('pageerror', (e) => fail('page error:', e.message));
    page.on('console', (m) => m.type() == 'error' && fail('console:', m.text()));
    await page.addInitScript(holdFrames);
    await page.addInitScript(({frame, ptr, memory, PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_CONSTANTS, LIGHT_CONSTANTS, PTR_DIAL, PTR_PIECES, PIECES, PTR_BOAT}) => {
      localStorage.maps = '256';
      const start = WebAssembly.instantiate;
      WebAssembly.instantiate = async (...args) => {
        const made = await start(...args), e = (made.instance ?? made).exports;
        if (!e[frame]) throw Error('No export frame');
        globalThis.eye = () => [...new Float32Array(e[memory].buffer, e[ptr](PTR_FRAME) + 4 * FRAME_EYE_START, 3)];
        // What the shader hears of the time of day, among other things.
        globalThis.values = () => new Float32Array(e[memory].buffer, e[ptr](PTR_CONSTANTS), 4 * LIGHT_CONSTANTS);
        // Where the curtains' inner edges are along the rod, 1.4 m above the floor, and where a place there is on the screen.
        const at = (curtain, i) => new Float32Array(e[memory].buffer, e[ptr](PTR_DRAPE) + 32 * (((curtain + .58) * DRAPE_HIGH | 0) * DRAPE_WIDE + i), 3);
        globalThis.edges = () => [at(0, DRAPE_WIDE - 1)[0], at(1, 0)[0]];
        // How the star is turned, and how far the niche is open.
        globalThis.dial = () => [...new Float32Array(e[memory].buffer, e[ptr](PTR_DIAL), 4)];
        // Walk to a place in the interior, for a player who looks at the window or, `back`, away from it. All is in reach from a
        // metre only, and how far whole frames go depends on how slow they are. Rust goes by the times of the keys, at most 250 ms at once.
        globalThis.stand = async (x, z, back) => {
          for (let i = 0; i < 40; i++) {
            const [ex, , ez] = eye(), [right, ahead] = [x - ex, ez - z].map((far) => back ? -far : far), aside = Math.abs(ahead) < .06, far = aside ? right : ahead;
            if (Math.abs(far) < .06) return;
            const code = aside ? far > 0 ? 'KeyD' : 'KeyA' : far > 0 ? 'KeyW' : 'KeyS';
            dispatchEvent(new KeyboardEvent('keydown', {code}));
            // A timer would be late while software WebGL draws, and the step too long.
            for (const end = performance.now() + Math.min(Math.abs(far) / 2.2 * 1000, 240); performance.now() < end;);
            dispatchEvent(new KeyboardEvent('keyup', {code}));
            await draw(1);
          }
          throw Error(`The player got to ${eye()}, not to ${[x, z]}`);
        };
        // Where the puzzle's pieces lie, and where the boat is and whether it is there.
        globalThis.pieces = () => new Float32Array(e[memory].buffer, e[ptr](PTR_PIECES), 4 * PIECES);
        globalThis.boat = () => [...new Float32Array(e[memory].buffer, e[ptr](PTR_BOAT), 4)];
        globalThis.screen = (x, y = 1.4, z = -2.38) => {
          const v = new Float32Array(e[memory].buffer, e[ptr](PTR_FRAME), 16), [X, Y, , W] = [0, 1, 2, 3].map((i) => v[i] * x + v[4 + i] * y + v[8 + i] * z + v[12 + i]);
          return [(X / W + 1) / 2 * innerWidth, (1 - Y / W) / 2 * innerHeight];
        };
        return made;
      };
      // The interior page stops its workers when the light is found.
      const stop = Worker.prototype.terminate;
      Worker.prototype.terminate = function() { globalThis.settled = true, stop.call(this); };
    }, {...names, PTR_FRAME, FRAME_EYE_START, PTR_DRAPE, DRAPE_WIDE, DRAPE_HIGH, PTR_CONSTANTS, LIGHT_CONSTANTS, PTR_DIAL, PTR_PIECES, PIECES, PTR_BOAT});
    await page.goto(`${base}${room}/index.html`);
    if (room == 'interior') {
      // Software WebGL would draw frames all the time, which leaves little for the light.
      await page.evaluate(() => draw(1));
      await page.waitForFunction(() => globalThis.settled || /error|needs/i.test(document.getElementById('h').textContent), null, {polling: 500});
      // Its line of frame times comes after a second of frames, and those after the first picture of the clouds, which takes software WebGL long.
      await page.evaluate(async () => { for (const end = Date.now() + 120000, h = document.getElementById('h'); h.textContent == 'loading' && Date.now() < end;) await draw(1); });
      if (!/^\d+ fps, [\d.]+ ms, worst [\d.]+ ms/.test(await page.textContent('#h'))) fail('frame times:', await page.textContent('#h'));
    }
    await page.waitForFunction(() => document.getElementById('h').textContent != 'loading');
    const status = await page.textContent(room == 'interior' ? '#d' : '#h');
    if (!/walk/.test(status)) fail('status:', status);
    await page.evaluate(() => draw(2));
    const shot = (state) => page.screenshot({path: `${out}${room}-${name}-${state}.png`});
    await shot('start');
    // Turns the player's face by touch to a place in the interior, or straight to the window.
    const face = (x, y, z) => page.evaluate(async ([x, y, z]) => {
      const send = (type, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 5, clientX: x, clientY: y}));
      const [ex, ey, ez] = eye(), [yaw, pitch] = x == null ? [0, -.1] : [Math.atan2(x - ex, ez - z), Math.atan2(y - ey, Math.hypot(x - ex, z - ez))];
      const [was, tilt] = globalThis.faced ?? [0, -.1];
      // Down there a touch never takes a curtain.
      send('pointerdown', innerWidth - 9, innerHeight - 9);
      send('pointermove', innerWidth - 9 + (yaw - was) / .006, innerHeight - 9 + (tilt - pitch) / .006);
      send('pointerup', 0, 0);
      globalThis.faced = [yaw, pitch];
      await draw(1);
    }, [x, y, z]);
    if (room == 'interior') {
      // Walks to a place by keys, first across and then along, while the player faces the window.
      const go = (x, z) => page.evaluate(async (to) => {
        for (let again = 0; again < 2; again++) for (const axis of [0, 2]) {
          const far = to[axis] - eye()[axis], code = axis ? far < 0 ? 'KeyW' : 'KeyS' : far < 0 ? 'KeyA' : 'KeyD';
          // At 2.2 m/s, and less than a frame may take at a time.
          for (let left = Math.abs(far) / 2.2 * 1000; left > 15; left -= 200) {
            const from = performance.now();
            dispatchEvent(new KeyboardEvent('keydown', {code}));
            while (performance.now() < from + Math.min(left, 200));
            dispatchEvent(new KeyboardEvent('keyup', {code}));
          }
          await draw(1);
        }
      }, [x, 0, z]);
      // The puzzle: the pieces in reach from the left of the table go to their places, and then the others from its right. Then away from the window, where the boat comes, and to it.
      await page.evaluate(() => { globalThis.faced = [.34, -.1]; });
      const [x, , z] = await page.evaluate(() => eye()), signs = new Set();
      const before = await page.evaluate(() => boat()[3]);
      const homes = Array.from({length: PIECES}, (_, i) => [PUZZLE_X - ((i / PUZZLE_ACROSS | 0) + .5) * PIECE_TALL, PUZZLE_Y + (i % PUZZLE_ACROSS + .5) * PIECE_WIDE]);
      for (const [side, out] of [[-.87, .5], [-.87, -.1], [.87, -.5], [.87, -.25]]) {
        await face(null);
        // Around the table's near end.
        if (side > 0 && out == -.5) await go(-.87, 1.5), await go(.87, 1.5);
        await go(side, out);
        // So far down that a finger can take the nearest pieces too.
        await face(.05 * Math.sign(side), .75, out);
        if (out == .5) await shot('puzzle');
        const sign = await page.evaluate(async ([pointerType, homes]) => {
          const signs = [], [ex, , ez] = eye(), far = (x, y) => Math.hypot(x - ex, y + ez);
          for (const [i, [a, b]] of homes.entries()) {
            const [x, y] = pieces().subarray(4 * i);
            if (Math.hypot(x - a, y - b) < 1e-3 || far(x, y) > .98 || far(a, b) > 1.45) continue;
            const send = (type, x, y) => { const [clientX, clientY] = screen(x, .75, -y); document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 7, clientX, clientY})); };
            send('pointerdown', x, y);
            send('pointermove', a, b);
            if (!signs.length) await draw(1), signs.push(document.getElementById('g').className);
            send('pointerup', a, b);
          }
          for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
          return signs;
        }, [options.hasTouch ? 'touch' : 'mouse', homes]);
        sign.forEach((name) => signs.add(name));
      }
      const laid = await page.evaluate((homes) => homes.filter(([a, b], i) => Math.hypot(pieces()[4 * i] - a, pieces()[4 * i + 1] - b) < 1e-3).length, homes);
      await shot('puzzle-whole');
      await face(0, 1.6, 9);
      const after = await page.evaluate(() => boat()[3]);
      await face(null);
      await go(1, -1.7);
      await go(-.55, -1.7);
      const [bx, by, bz, still] = await page.evaluate(() => boat());
      await face(bx, by, bz);
      await page.evaluate(() => draw(3));
      await shot('boat');
      console.log(name, 'puzzle:', laid, 'of', PIECES, 'pieces laid | held', [...signs].join(), '| boat', before, after, still);
      if (laid != PIECES || ![...signs].some((name) => name.includes('h'))) fail('the puzzle is not whole');
      if (before || !after || !still) fail('the boat did not come');
      // Back to the start.
      await face(null);
      await go(x, -1.7);
      await go(x, z);
    }
    // Rust plays at most 250 ms a frame, so eight frames of walking cross the room. In the
    // interior the player looks straight ahead by now, past the table.
    const [from, near, far] = await page.evaluate(async ([touch, long]) => {
      const send = (type, id, x, y) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
          {pointerType: 'touch', pointerId: id, clientX: x * innerWidth, clientY: y * innerHeight}));
      const from = eye();
      if (touch) send('pointerdown', 1, .2, .7), send('pointermove', 1, .2, .1);
      else dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW'}));
      const pace = async (n) => {
        for (; n; n--) {
          await new Promise((r) => setTimeout(r, 250));
          await draw(1);
        }
        return eye();
      };
      const near = await pace(long ? 10 : 16), far = await pace(4);
      if (touch) send('pointerup', 1, .2, .1);
      else dispatchEvent(new KeyboardEvent('keyup', {code: 'KeyW'}));
      return [from, near, far];
    }, [!!options.hasTouch, room == 'interior']);
    const gone = (a, b) => Math.hypot(b[0] - a[0], b[2] - a[2]);
    console.log(name, status, '| walked', gone(from, near).toFixed(2), 'm to the wall, then', gone(near, far).toFixed(2), 'm');
    if (gone(from, near) < 1) fail('the player did not move');
    if (gone(near, far) > .05) fail('the wall did not stop the player');
    if (room == 'interior') {
      // Back from the window and between the curtains, where both are in reach, then drag each edge to the middle.
      const [open, shut, near] = await page.evaluate(async (pointerType) => {
        await stand(0, -1.65);
        const open = edges(), near = [], sign = document.getElementById('g');
        for (const curtain of [0, 1]) {
          const side = curtain ? 1 : -1;
          const send = (type, x) => {
            const [clientX, clientY] = screen(x);
            document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 4, clientX, clientY}));
          };
          const from = edges()[curtain] + .05 * side;
          send('pointermove', from);
          await draw(1);
          near.push(sign.className);
          send('pointerdown', from);
          for (let i = 1; i <= 8; i++) {
            send('pointermove', from * (1 - i / 8) + .03 * side);
            await new Promise((r) => setTimeout(r, 120));
            await draw(1);
          }
          near.push(sign.className);
          send('pointerup', 0);
          for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        }
        return [open, edges(), near];
      }, options.hasTouch ? 'touch' : 'mouse');
      const text = (all) => all.map((x) => x.toFixed(2)).join(' to ');
      console.log(name, 'curtains open from', text(open), 'm, then from', text(shut), 'm | in reach', near.join(', '));
      if (shut[1] - shut[0] > .15 || open[1] - open[0] < .6) fail('the curtains did not close');
      // A finger is nowhere until it touches, so only a mouse is told before.
      if (!near.every((sign, i) => i % 2 ? sign.split(' ').includes('h') : options.hasTouch || sign == 'n')) fail('the sign of a curtain in reach:', near);
      await shot('curtains');
      // Look at the star and turn it by a quarter. Then try every order of colours, as the right one is a secret, look at the niche, and back.
      await page.evaluate(async () => { await stand(-.9, -1.65), await stand(-.9, -.6); });
      await face(STAR_X, .78, -STAR_Y);
      const turned = await page.evaluate(async ([pointerType, x, z]) => {
        const [left, y] = screen(x, .78, z), turn = (quarters) => {
          const far = quarters * Math.PI / 2 / 4.5 * Math.min(innerWidth, innerHeight) / 2;
          const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 6, clientX: x, clientY: y}));
          send('pointerdown', left);
          send('pointermove', left + far);
          send('pointerup', left + far);
        };
        turn(1);
        for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        const turned = dial().slice(0, 2).map(Math.round).join();
        // What counts is where the star is let go, so this takes no time. It starts and ends with green at the window.
        turn(-1);
        for (let i = 0; i < 4 * 27; i++) {
          const order = [i % 4, ...[4, 12, 36].map((n) => 1 + (i / n | 0) % 3)];
          order.forEach(turn);
          turn(-order.reduce((a, b) => a + b));
        }
        for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        return turned;
      }, [options.hasTouch ? 'touch' : 'mouse', STAR_X, -STAR_Y]);
      await shot('star');
      await page.evaluate(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1); });
      const [, , deep, aside] = await page.evaluate(() => dial());
      console.log(name, 'star turned to', turned, '| niche open', aside.toFixed(2), 'm');
      if (turned != '0,1' || !(deep > .02 && aside > NICHE_WIDE - .01)) fail('the star did not open the niche');
      await face(null);
      await page.evaluate(async () => { await stand(-.9, -1.65), await stand(.6, -1.65); });
      await face(NICHE_X, NICHE_Z + NICHE_TALL / 2, -NICHE_Y - NICHE_WIDE / 2);
      // Until the camera has it sharp.
      await page.evaluate(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1); });
      await shot('niche');
      // Up to it. The last of its switches brings the mirror ball, and takes it back.
      await face(null);
      await page.evaluate(async () => { await stand(1.42, -1.65), await stand(1.42, -1.2); });
      await face(NICHE_X, NICHE_Z + NICHE_TALL / 2, -NICHE_Y - NICHE_WIDE / 2);
      const shone = await page.evaluate(async ([pointerType, x, y, z, shines]) => {
        const send = (type, up) => { const [clientX, clientY] = screen(x, y + up, z); document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType, pointerId: 8, clientX, clientY})); };
        const swipe = async (up) => {
          send('pointerdown', -up), send('pointermove', up), send('pointerup', up);
          for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
          return values()[shines];
        };
        globalThis.dark = () => swipe(-.035);
        return swipe(.035);
      }, [options.hasTouch ? 'touch' : 'mouse', NICHE_X + NICHE_DEEP, NICHE_Z + NICHE_TALL / 2, -NICHE_Y - NICHE_WIDE / 8, 4 * 14]);
      await shot('ball');
      const left = await page.evaluate(() => dark());
      console.log(name, 'mirror ball', shone, 'then', left);
      if (!shone || left) fail('the mirror ball did not come and go');
      await face(null);
      await page.evaluate(async () => { await stand(1.42, -1.65), await stand(.6, -1.65); });
    }
    // Turn around by touch, which both pages take.
    await page.evaluate(async () => {
      const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type,
          {pointerType: 'touch', pointerId: 2, clientX: x, clientY: innerHeight / 2}));
      send('pointerdown', innerWidth - 9);
      send('pointermove', innerWidth - 9 - 2.6 / .006);
      send('pointerup', innerWidth - 9 - 2.6 / .006);
      await draw(2);
    });
    await shot('walked');
    if (room == 'interior') {
      // Back along the wall to the light switch, face to it. A swipe up is night with the lamp on.
      const [day, near, night, held] = await page.evaluate(async ([pointerType, K]) => {
        const go = async (code, n) => {
          dispatchEvent(new KeyboardEvent('keydown', {code}));
          for (; n; n--) await new Promise((r) => setTimeout(r, 250)), await draw(1);
          dispatchEvent(new KeyboardEvent('keyup', {code}));
          await draw(1);
        };
        const send = (type, x, y, kind = 'touch', pointerId = 5) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: kind, pointerId, clientX: x, clientY: y}));
        const turn = async (x, y) => (send('pointerdown', innerWidth - 9, 9), send('pointermove', innerWidth - 9 + x / .006, 9 + y / .006), send('pointerup', 0, 0), await draw(1));
        // The player looks 2.6 to the left of the window. To its left wall first, then along that to the one behind.
        await turn(2.6 - Math.PI / 2, 0);
        await go('KeyW', 6);
        await turn(-Math.PI / 2, 0);
        await go('KeyW', 6);
        await stand(-1.2, 1.7, true);
        await turn(0, .25);
        const night = () => values()[K], day = night(), near = [], sign = document.getElementById('g');
        const [x, y] = screen(-1.2, 1.15, 2.49);
        send('pointermove', x, y, pointerType);
        await draw(1);
        near.push(sign.className);
        send('pointerdown', x, y, pointerType);
        for (let i = 1; i <= 5; i++) send('pointermove', x, y - i * innerHeight / 30, pointerType), await draw(1);
        near.push(sign.className);
        send('pointerup', x, y, pointerType);
        for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 250)), await draw(1);
        return [day, near, night(), near.pop()];
      }, [options.hasTouch ? 'touch' : 'mouse', 4 * 9 + 3]);
      console.log(name, 'the light switch: night', day, 'to', night, '| in reach', near[0], '| held', held);
      if (day || night != 1 || !held.split(' ').includes('h') || !options.hasTouch && near[0] != 'n') fail('the light switch did not turn day into night');
      await shot('switch');
      await page.evaluate(async () => {
        const send = (type, x) => document.querySelector('canvas').dispatchEvent(new PointerEvent(type, {pointerType: 'touch', pointerId: 6, clientX: x, clientY: innerHeight / 2}));
        send('pointerdown', innerWidth - 9);
        send('pointermove', innerWidth - 9 + 2.8 / .006);
        send('pointerup', 0);
        await draw(2);
      });
      await shot('night');
    }
    if (room == 'interior') {
      // The top-left corner opens the options, over a picture that shows what each one does.
      await page.mouse.click(30, 30);
      if (!await page.evaluate(() => document.querySelector('dialog').open)) fail('the corner did not open the options');
      for (const size of ['512', '2048']) {
        await page.selectOption('select', size);
        await page.waitForFunction(() => !document.querySelector('select').disabled, null, {polling: 100});
        await page.evaluate(() => draw(1));
        await shot('textures-' + size);
      }
      await page.getByLabel('Reflections').uncheck();
      await page.evaluate(() => draw(1));
      await shot('plain');
      // The dialog stays on top in fullscreen, where a click reaches it, and the picture fills the screen.
      const wide = page.getByLabel('Fullscreen');
      for (const on of [true, false]) {
        await wide.click();
        await page.waitForFunction((on) => !!document.fullscreenElement == on && [...document.querySelectorAll('input')].at(-1).checked == on, on, {polling: 100});
        await page.evaluate(() => draw(1));
        if (on) await shot('fullscreen');
      }
      await page.getByLabel('Show FPS').uncheck();
      await page.getByLabel('Show help').uncheck();
      await page.evaluate(() => draw(1));
      if (await page.evaluate(() => document.body.innerText.includes('fps') || document.getElementById('d').checkVisibility())) fail('the texts are still on show');
      await page.getByRole('button', {name: 'Close'}).click();
      if (await page.evaluate(() => document.querySelector('dialog').open)) fail('the options did not close');
      await page.evaluate(() => draw(1));
      await shot('bare');
    }
    const error = await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError());
    if (error) fail('WebGL error', error);
    await page.close();
  }));
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
}
