// Writes the interior's phone test page, dist/interior/bench/index.html, for the page that `INTERIOR=1 node tools/build.mjs`
// built last: `npm run build:interior` runs both. Apart, so that the interior page builds from its own files alone.
import {readFileSync} from 'node:fs';
import {writeFrameBench} from './frame-bench.mjs';
import {readLayout} from './layout.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
writeFrameBench(JSON.parse(read('target/interior/shaders.json')), JSON.parse(read('target/interior/exports.json')), readLayout(read('src/layout.rs')),
  {script: 'interior.js', output: 'dist/interior/bench', title: '96k-fps interior frame test', runs: 'the interior page', minutes: 'three'});
