import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createPreviewApi} from './preview-api.mjs';
import {catalog} from '../src/applications/game/weapon-catalog.js';

const wasmPath = process.argv[2];
const outputDirectory = resolve(process.argv[3] ?? 'preview-output');
if (!wasmPath) throw new Error('usage: node tools/preview-sample.mjs target/wasm32-unknown-unknown/release/game.wasm [output-directory]');

const {instance} = await WebAssembly.instantiate(await import('node:fs/promises').then(fs => fs.readFile(wasmPath)));
const api = createPreviewApi(instance);
// Deck plate recipe with a changed base colour, using the production material VM.
const material = Uint8Array.from([
  3, 0, 2, 2, 3, 2, 0, 0, // BRICK r0
  8, 0, 84, 98, 116, 132, 148, 166, // COLOR r0
  13, 0, 12, // NORMAL r0, scale 12
  0, // END
]);
const materialResult = api.previewMaterial(material, 0);
// compileWeapons uses the production compiler; the default catalog includes REPEAT parts.
const weaponResult = api.previewCompiledWeapon(catalog(), 0);

mkdirSync(outputDirectory, {recursive: true});
writeFileSync(resolve(outputDirectory, 'material-albedo.rgba'), materialResult.albedo);
writeFileSync(resolve(outputDirectory, 'material-normal-metal-emission.rgba'), materialResult.normalMetalEmission);
const vertexBytes = Buffer.alloc(weaponResult.vertices.length * 4);
const view = new DataView(vertexBytes.buffer, vertexBytes.byteOffset, vertexBytes.byteLength);
weaponResult.vertices.forEach((value, i) => view.setFloat32(i * 4, value, true));
writeFileSync(resolve(outputDirectory, 'weapon-vertices.f32le'), vertexBytes);
writeFileSync(resolve(outputDirectory, 'preview.json'), JSON.stringify({
  material: {width: materialResult.width, height: materialResult.height, compiledBytes: materialResult.compiledBytes},
  weapon: {slot: 0, count: weaponResult.count, stride: weaponResult.stride, compiledBytes: weaponResult.compiledBytes},
}, null, 2) + '\n');
console.log(`Wrote ${materialResult.width}x${materialResult.height} material and ${weaponResult.count} weapon vertices to ${outputDirectory}`);
