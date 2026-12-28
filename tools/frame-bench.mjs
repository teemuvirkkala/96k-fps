// The phone test page, dist/bench/index.html (bench/frame/): the build writes it
// next to the game. Run directly, this opens the built page in headless Chromium
// as a phone and checks every run: node tools/frame-bench.mjs. --island, --crawler
// and --door check the pages of those names, and --interior the interior's, dist/interior/bench/index.html
// (tools/interior-bench.mjs). --short is what CI runs for every change: it links the shaders of every run
// (tools/frame-shaders.mjs) and draws the normal run of one place, the island or the interior's room. Needs Playwright.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';

const at = (path) => new URL('../' + path, import.meta.url).pathname;

// shaders holds the texts in the game ({small}) and the readable ones ({plain}),
// exports the short name of each Wasm export, layout the values of src/layout.rs.
// The rest is what another page than the game has of its own: its script in bench/frame/ and what the test says.
export function writeFrameBench(shaders, exports, layout, {script: entry = 'page.js', output = 'dist/bench', title = '96k-fps frame test', runs = 'the game', minutes = 'two'} = {}) {
  const {outputFiles: [script]} = buildSync({
    entryPoints: [at('bench/frame/' + entry)], bundle: true, write: false, minify: true, format: 'iife', target: 'es2022',
    define: {
      SHADERS: JSON.stringify(shaders), EXPORTS: JSON.stringify(exports),
      ...Object.fromEntries(Object.entries(layout).map(([name, value]) => [name, JSON.stringify(value)])),
    },
  });
  mkdirSync(at(output), {recursive: true});
  writeFileSync(at(output + '/index.html'), readFileSync(at('bench/frame/page.html'), 'utf8')
      .replaceAll('TITLE', title).replace('PAGE', runs).replace('MINUTES', minutes)
      .replace('SCRIPT', () => script.text.trim().replaceAll('</script', '<\\/script')));
}

if (import.meta.url == `file://${process.argv[1]}`) {
  const combine = process.argv.includes('--combine'), short = process.argv.includes('--short'), interior = process.argv.includes('--interior');
  const place = short ? interior ? 'Room' : 'Island' : process.argv.find(arg => arg.startsWith('--place='))?.slice(8);
  const places = interior ? ['Window', 'Room'] : short || process.argv.includes('--island') ? ['Island', 'Mountain'] : [];
  if (place && !places.includes(place)) throw Error('--place takes Island or Mountain with --island, and Window or Room with --interior');
  const {server} = await import('./serve.mjs');
  const {chromium} = createRequire(import.meta.url)('playwright');
  await new Promise((resolve) => server.listen(0, resolve));
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  let failed = false;
  const part = short ? !interior && 'island' : ['island', 'crawler', 'door'].find((name) => process.argv.includes('--' + name));
  try {
    if (short) {
      const {linkShaders} = await import('./frame-shaders.mjs'), {mistakes, count} = await linkShaders(browser, interior ? 'interior' : 'game');
      console.log(`Linked ${count} versions of the shaders`);
      for (const mistake of mistakes) { failed = true; console.error(mistake); }
    }
    let html;
    if (combine) {
      html = readFileSync(at('dist/shots/Island.html'), 'utf8');
    } else {
      // Small, because software WebGL is slow. The numbers mean nothing here.
      const page = await browser.newPage({viewport: {width: 320, height: 144}, hasTouch: true, isMobile: true});
      page.on('pageerror', (e) => { failed = true; console.error('page error:', e.message); });
      page.on('console', (m) => m.type() == 'log' && console.log(m.text()));
      await page.addInitScript(() => localStorage.maps = 256);
      await page.goto(`http://localhost:${server.address().port}${interior ? '/interior' : ''}/bench/index.html?quick${part ? '&' + part : ''}${place ? '&place=' + encodeURIComponent(place) : ''}${short ? '&normal' : ''}`);
      await page.locator('#start').tap();
      // The page gives up on a run that hangs, so this only has to outlast all of
      // them: the interior's behind the window take from 10 to over 20 minutes on GitHub's machines.
      await page.waitForFunction(() => globalThis.report || document.querySelector('#say').textContent, null, {timeout: 1680000});
      const {head, text, table} = await page.evaluate(() => globalThis.report ?? {head: [], text: document.querySelector('#say').textContent, table: []});
      console.log(text);
      // Software rendering has no 2 samples per pixel, and the page must say so.
      // A normal run that failed has no line in the heading, and alone it leaves no table.
      if (short ? head.length < 2 : !table.length || table.some((row) => row[1] == 'failed' && row[2] != '4 samples')) failed = true;
      mkdirSync(at('dist/shots'), {recursive: true});
      html = (await page.content()).replace(/<script>[^]*<\/script>/, '');
      if (place) writeFileSync(at('dist/shots/' + place + '.html'), html);
    }
    // The table as the phone of docs/development.md shows it. It must fit the
    // screen, and the button must not cover a value.
    const phone = await browser.newPage({viewport: {width: 766, height: 360}, isMobile: true, deviceScaleFactor: 2});
    await phone.setContent(html);
    // Check the full height and the copy button against both sets of measured rows.
    if (combine) {
      const {ISLAND_RUNS} = await import('../bench/frame/runs.js');
      await phone.evaluate(({other, places}) => {
        const mountain = new DOMParser().parseFromString(other, 'text/html');
        document.querySelector('#head').append(...mountain.querySelectorAll('#head p:not(:first-child)'));
        document.querySelector('#rows').append(...mountain.querySelectorAll('#rows tr'));
        const rows = document.querySelectorAll('#rows tr');
        if (rows.length !== places.length || places.some((name, i) => !rows[i].cells[0].textContent.startsWith(name + ':')))
          throw Error('Incomplete island results');
      }, {other: readFileSync(at('dist/shots/Mountain.html'), 'utf8'), places: ISLAND_RUNS.map(run => run.at.name)});
    }
    await phone.screenshot({path: at('dist/shots/' + (place || (interior ? 'interior-bench' : 'frame-bench')) + '.png')});
    const [width, height] = await phone.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    if (width > 766 || height > 360) { failed = true; console.error(`The results take ${width} x ${height} on a phone of 766 x 360`); }
    const covered = await phone.evaluate(() => {
      const button = document.querySelector('#copy').getBoundingClientRect(), range = document.createRange();
      return [...document.querySelectorAll('th, td')].filter((cell) => {
        range.selectNodeContents(cell);
        const text = range.getBoundingClientRect();
        return text.right > button.left && text.bottom > button.top;
      }).map((cell) => cell.textContent);
    });
    if (covered.length) { failed = true; console.error('The button covers ' + covered.join(', ')); }
  } finally {
    await browser.close();
    server.close();
  }
  process.exit(failed ? 1 : 0);
}
