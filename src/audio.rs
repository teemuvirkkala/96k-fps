use crate::layout::CUE_RATE;
use crate::{PI, sn, sqr};

// The sound effects of assets/sounds/cues.json, mono at CUE_RATE.
// CUES: length (ms), loudest sample, drive, echo, tail (ms).
// LAYERS: cue, kind, start (ms), gain, start/end Hz, decay (ms), then
//   0 slide  length and attack (ms), noise mix; its decay is the release
//   1 noise  time to reach the end Hz (ms), lowest Hz
//   2 thump  time to reach the end Hz (ms)
//   3 ring   0, brightness; its end Hz is the number of tones
include!(concat!(env!("OUT_DIR"), "/cues.rs"));

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn cue_count() -> usize {
    CUES.len()
}

// The longest cue that src/sound-cues.js allows, 6 seconds.
const LONGEST: usize = 6 * CUE_RATE;
static mut PCM: [f32; LONGEST] = [0.; LONGEST];

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn cue_len(id: usize) -> usize {
    (CUES[id][0] * MS) as usize
}

const RATE: f32 = CUE_RATE as f32;
const MS: f32 = RATE / 1000.; // samples

// The factor per sample that takes a sound down by 60 dB in `ms`.
fn fall(ms: f32) -> f32 {
    1. - 6.9 / MS / ms
}

// How far a one-pole filter with this cutoff goes towards its input per sample.
fn follow(hz: f32) -> f32 {
    let x = hz * (PI / RATE);
    2. * x / (1. + x)
}

// The tones of a bent plate against its lowest: uneven, so it rings like metal.
const PLATE: [f32; 10] = [1., 1.58, 2.24, 2.92, 3.76, 4.61, 5.83, 7.17, 9.03, 11.2];

fn layer(out: &mut [f32], row: &[f32; 10]) {
    let [_, kind, _, mut gain, from, to, decay, time, extra, mix] = *row;
    // Until it is 75 dB down.
    let heard = (decay * (1.25 * MS)) as usize;
    if kind == 3. {
        for tone in 0..2 * to as usize {
            // Each tone is a pair slightly out of tune, which beats.
            let ratio = PLATE[tone / 2];
            let hz = from * ratio * if tone % 2 == 0 { 1. } else { 1.004 };
            // High tones die first. A point turns and shrinks: no sine per sample.
            let shorter = sqr(ratio * sqr(ratio));
            let half = hz * (PI / RATE);
            let turn = fall(decay / shorter) / (1. + half * half);
            let (c, s) = (turn * (1. - half * half), turn * 2. * half);
            let (mut x, mut y) = (gain, 0.);
            for sample in out.iter_mut().take((heard as f32 / shorter) as usize) {
                *sample += y;
                (x, y) = (x * c - y * s, x * s + y * c);
            }
            if tone % 2 == 1 {
                gain *= extra;
            }
        }
        return;
    }
    let mut seed = 1u32;
    let mut hiss = 0.;
    let mut phase = 0.;
    let (mut low, mut soft, mut rumble) = (0., 0., 0.);
    if kind == 0. {
        let last = time * MS - 1.;
        for (i, sample) in out.iter_mut().take((time * MS) as usize).enumerate() {
            let i = i as f32;
            let mut sweep = 1. - i / last;
            // Short attacks sweep fast at first.
            if extra < 10. {
                sweep *= sweep;
            }
            phase += (to + (from - to) * sweep) / RATE;
            phase -= crate::floorf(phase);
            let tone = 1. - (phase * 4. - 2.).abs();
            // This noise changes at 16 kHz, which keeps it as loud and as dull as
            // before the synth ran at 32.
            if i % 2. == 0. {
                hiss = noise(&mut seed);
            }
            let envelope = (i / extra).min((last - i) / decay).min(MS) / MS;
            low += 0.14 * (tone + mix * (hiss - tone) - low);
            *sample += gain * envelope * low;
        }
        return;
    }
    let (fade, drop) = (fall(decay), fall(time));
    let mut above = from - to;
    for sample in out.iter_mut().take(heard) {
        let hz = to + above;
        above *= drop;
        *sample += gain
            * if kind == 1. {
                let f = follow(hz);
                low += f * (noise(&mut seed) - low);
                soft += f * (low - soft);
                rumble += follow(extra) * (soft - rumble);
                soft - rumble
            } else {
                phase += hz / RATE;
                phase -= crate::floorf(phase);
                sn(2. * PI * phase)
            };
        gain *= fade;
    }
}

fn noise(seed: &mut u32) -> f32 {
    *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
    *seed as i32 as f32 / 2147483648.
}

// A metal hall: four echoes that get duller each time and two passes that smear
// them. Lengths in samples, without a common factor.
const ECHOES: [usize; 6] = [950, 1187, 1315, 1398, 160, 54];
static mut HALL: [[f32; 1398]; 6] = [[0.; 1398]; 6];

fn finish(out: &mut [f32], &[_, loudest, drive, echo, tail]: &[f32; 5]) {
    // SAFETY: single-threaded, and only used here.
    let hall = unsafe { &mut *(&raw mut HALL) };
    *hall = [[0.; 1398]; 6];
    let back = tail / (tail + 250.);
    let mut dull = [0.; 4];
    let mut place = [0; 6];
    let mut peak = 0f32;
    let last = out.len() - 1;
    for (i, sample) in out.iter_mut().enumerate() {
        let push = *sample * drive;
        let dry = *sample / sqr(1. + push * push);
        let mut wet = 0.;
        for (k, line) in hall.iter_mut().enumerate() {
            if echo == 0. {
                break;
            }
            let at = &mut place[k];
            let slot = &mut line[*at];
            *at += 1;
            if *at == ECHOES[k] {
                *at = 0;
            }
            let old = *slot;
            if k < 4 {
                dull[k] += 0.4 * (old - dull[k]);
                *slot = dry + back * dull[k];
                wet += 0.25 * old;
            } else {
                *slot = wet + 0.6 * old;
                wet = old - 0.6 * *slot;
            }
        }
        // Silent at both ends, so that no start or end clicks.
        let ends = (i as f32 / 8.).min((last - i) as f32 / 960.).min(1.);
        *sample = ends * (dry + echo * wet);
        peak = peak.max(sample.abs());
    }
    for sample in out {
        *sample *= loudest / peak;
    }
}

#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn synth(id: usize) -> *const f32 {
    // SAFETY: single-threaded, copied out before the next export call.
    let out = unsafe { &mut *(&raw mut PCM) };
    let cue = &mut out[..cue_len(id)];
    cue.fill(0.);
    for row in &LAYERS {
        if row[0] == id as f32 {
            layer(&mut cue[(row[2] * MS) as usize..], row);
        }
    }
    finish(cue, &CUES[id]);
    out.as_ptr()
}
