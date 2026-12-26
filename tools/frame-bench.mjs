// The phone test page, dist/bench/index.html (bench/frame/): the build writes it
// next to the game. Run directly, this opens the built page in headless Chromium
// as a phone and checks every run: node tools/frame-bench.mjs. --island and --crawler
// check the pages of those names. Needs Playwright.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';

const at = (path) => new URL('../' + path, import.meta.url).pathname;

// shaders holds the texts in the game ({small}) and the readable ones ({plain}),
// exports the short name of each Wasm export, layout the values of src/layout.rs.
export function writeFrameBench(shaders, exports, layout) {
  const {outputFiles: [script]} = buildSync({
    entryPoints: [at('bench/frame/page.js')], bundle: true, write: false, minify: true, format: 'iife', target: 'es2022',
    define: {
      SHADERS: JSON.stringify(shaders), EXPORTS: JSON.stringify(exports),
      ...Object.fromEntries(Object.entries(layout).map(([name, value]) => [name, JSON.stringify(value)])),
    },
  });
  mkdirSync(at('dist/bench'), {recursive: true});
  writeFileSync(at('dist/bench/index.html'), readFileSync(at('bench/frame/page.html'), 'utf8')
      .replace('SCRIPT', () => script.text.trim().replaceAll('</script', '<\\/script')));
}

if (import.meta.url == `file://${process.argv[1]}`) {
  const {server} = await import('./serve.mjs');
  const {chromium} = createRequire(import.meta.url)('playwright');
  await new Promise((resolve) => server.listen(0, resolve));
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']});
  let failed = false;
  const part = ['island', 'crawler'].find((name) => process.argv.includes('--' + name));
  try {
    // Small, because software WebGL is slow. The numbers mean nothing here.
    const page = await browser.newPage({viewport: {width: 320, height: 144}, hasTouch: true, isMobile: true});
    page.on('pageerror', (e) => { failed = true; console.error('page error:', e.message); });
    page.on('console', (m) => m.type() == 'log' && console.log(m.text()));
    await page.addInitScript(() => localStorage.maps = 256);
    await page.goto(`http://localhost:${server.address().port}/bench/index.html?quick${part ? '&' + part : ''}`);
    await page.locator('#start').tap();
    // The page gives up on a run that hangs, so this only has to outlast all of
    // them: the island's take over 5 minutes on GitHub's machines.
    await page.waitForFunction(() => globalThis.report || document.querySelector('#say').textContent, null, {timeout: 600000});
    const {text, table} = await page.evaluate(() => globalThis.report ?? {text: document.querySelector('#say').textContent, table: []});
    console.log(text);
    // Software rendering has no 2 samples per pixel, and the page must say so.
    if (!table.length || table.some((row) => row[1] == 'failed' && row[2] != '4 samples')) failed = true;
    mkdirSync(at('dist/shots'), {recursive: true});
    // The table as the phone of docs/development.md shows it. It must fit the
    // screen, and the button must not cover a value.
    const phone = await browser.newPage({viewport: {width: 766, height: 360}, isMobile: true, deviceScaleFactor: 2});
    await phone.setContent((await page.content()).replace(/<script>[^]*<\/script>/, ''));
    await phone.screenshot({path: at('dist/shots/frame-bench.png')});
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
