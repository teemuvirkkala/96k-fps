// The format of the sound effects, from the tables that src/modules/audio/cues.js checks
// them with. tools/recipe-format.mjs says what a description is.
import {CUE, ID, KINDS, MAX_LAYERS, WHOLE} from '../src/modules/audio/cues.js';
import {closed, oneOf, ref} from './recipe-format.mjs';

const START = 'When it starts, in milliseconds', LOUD = 'How loud it is against the other layers', FALL = 'Milliseconds to fall by 60 dB, to silence';
const GLIDE = 'Milliseconds to get from `from` to `to`', BRIGHT = ['How bright it is at first, in Hz', 'How bright it is at last, in Hz'], PITCH = ['Its pitch at first, in Hz', 'Its pitch at last, in Hz'];
const NOTES = {
  cue: {ms: 'Its length in milliseconds, with the echo. The last 30 fade out', gain: 'The loudest sample, however loud the layers are', drive: 'Soft clipping: 0 for none, 2 for a dense, heavy sound',
    echo: 'Loudness of the echo of a metal hall', tail: 'How long the echo lasts, in milliseconds'},
  slide: {at: START, ms: 'How long it lasts, in milliseconds', from: PITCH[0], to: PITCH[1], attack: 'Milliseconds to get loud. Under 10 it slides fast at first', release: 'Milliseconds to fade at its end',
    gain: LOUD, noise: 'The share of noise in it'},
  noise: {at: START, from: BRIGHT[0], to: BRIGHT[1], drop: GLIDE, decay: FALL, low: 'Takes out what is below this, in Hz', gain: LOUD},
  thump: {at: START, from: PITCH[0], to: PITCH[1], drop: GLIDE, decay: FALL, gain: LOUD},
  ring: {at: START, hz: 'The lowest tone', count: 'How many uneven tones it has', decay: FALL, bright: 'How loud each tone is against the one below it', gain: LOUD},
};
const ABOUT = {slide: 'A motor, a breath or a signal', noise: 'A bang, a hiss or debris', thump: 'The weight of a hit', ring: 'Struck metal'};
const LAYERS = {
  slide: {kind: 'slide', ms: 200, from: 400, to: 900, attack: 20, release: 80, gain: .5, noise: .2},
  noise: {kind: 'noise', from: 7500, to: 350, drop: 180, decay: 130, gain: 1.6},
  thump: {kind: 'thump', from: 230, to: 52, drop: 70, decay: 210, gain: .9},
  ring: {kind: 'ring', hz: 910, count: 6, decay: 90, bright: .8, gain: .045},
};

const numbers = (table, notes) => Object.fromEntries(Object.entries(table).map(([name, [minimum, maximum, fallback]]) =>
  [name, {type: WHOLE.includes(name) ? 'integer' : 'number', minimum, maximum, description: notes[name], ...fallback !== undefined && {default: fallback}}]));
const optional = table => Object.keys(table).filter(name => table[name].length > 2);

export const describeSounds = () => {
  const cue = {id: 'thud', ms: 600, gain: .3, drive: 2, layers: [LAYERS.thump, {...LAYERS.noise, at: 40}]};
  return {
    about: 'The sound effects. A cue is a sum of layers. Then `drive`, the echo and `gain` work on all of it, in that order. Times are milliseconds and tones Hz.',
    rules: [
      'The game plays the cues by number, so keep their order and add new ones at the end. An `id` is used once.',
      'Every layer starts before the end of its cue. A `slide` also ends by then, and its `attack` and `release` are no longer than it.',
      'A weapon names its cue in `cue`. The other cues are played by code, so a new one is silent until something names it.',
    ],
    shapes: {
      cues: {path: 'cues', holds: 'cues', about: 'All sound effects', schema: closed({version: {const: 1}, cues: {type: 'array', items: ref('cue'), minItems: 1}}), example: {version: 1, cues: [cue]}},
    },
    parts: {
      cue: {about: 'One sound effect', schema: closed({id: {type: 'string', pattern: ID.source}, ...numbers(CUE, NOTES.cue),
        layers: {type: 'array', items: ref('layer'), minItems: 1, maxItems: MAX_LAYERS, description: 'What it is made of. They add up'}}, optional(CUE)), example: cue},
      layer: {about: 'One layer of a cue', schema: oneOf(Object.keys(KINDS).map(kind => 'layer.' + kind))},
      ...Object.fromEntries(Object.entries(KINDS).map(([kind, table]) =>
        ['layer.' + kind, {about: ABOUT[kind], schema: closed({kind: {const: kind}, ...numbers(table, NOTES[kind])}, optional(table)), example: LAYERS[kind]}])),
    },
  };
};
