// Mono at 16 kHz. LAYERS has the sound effects of assets/sounds/cues.json, one row
// per layer: cue, duration (ms), start/end Hz, attack/release ms, gain, noise mix.
// Attacks under 10 ms sweep fast at first like a shot.
include!(concat!(env!("OUT_DIR"), "/cues.rs"));

/// The music loop follows the cues, at id `cue_count()`.
#[unsafe(no_mangle)]
pub extern "C" fn cue_count() -> usize {
    CUES
}

static mut PCM: [f32; LOOP] = [0.; LOOP];

/// A cue is as long as its longest layer.
#[unsafe(no_mangle)]
pub extern "C" fn cue_len(id: usize) -> usize {
    if id == CUES {
        return LOOP;
    }
    LAYERS
        .iter()
        .filter(|layer| layer.0 == id)
        .fold(0, |len, layer| len.max(layer.1 * 16))
}

#[unsafe(no_mangle)]
pub extern "C" fn synth(id: usize) -> *const f32 {
    // SAFETY: single-threaded, copied out before the next export call.
    let out = unsafe { &mut *(&raw mut PCM) };
    if id == CUES {
        music(out);
        return out.as_ptr();
    }
    out[..cue_len(id)].fill(0.);
    for &(cue, ms, low, end, attack, release, gain, noise) in &LAYERS {
        if cue != id {
            continue;
        }
        let last = ms * 16 - 1;
        let mut phase = 0.;
        let mut filtered = 0.;
        let mut seed = 1u32;
        for (i, sample) in out[..=last].iter_mut().enumerate() {
            let t = i as f32 / last as f32;
            let sweep = if attack < 10. {
                (1. - t) * (1. - t)
            } else {
                1. - t
            };
            phase += (end + (low - end) * sweep) / 16000.;
            phase -= crate::floorf(phase);
            let tone = 1. - (phase * 4. - 2.).abs();
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let hiss = seed as i32 as f32 / 2147483648.;
            let envelope = (i as f32 / attack)
                .min((last - i) as f32 / release)
                .min(16.)
                / 16.;
            filtered += 0.26 * (tone + noise * (hiss - tone) - filtered);
            *sample += gain * envelope * filtered;
        }
    }
    out.as_ptr()
}

// Four bars at 80 BPM. One sixteenth lasts 3,000 samples.
const STEP: usize = 3000;
const LOOP: usize = STEP * 64;
type Note = [u8; 3]; // instrument, Hz (zero rests), sixteenths

const fn valid(notes: &[Note], repeats: u8) -> bool {
    let mut ticks = 0usize;
    let mut i = 0;
    while i < notes.len() {
        let [voice, hz, duration] = notes[i];
        if voice > 1 || (hz != 0 && hz < 32) || duration == 0 {
            return false;
        }
        ticks += duration as usize;
        i += 1;
    }
    repeats > 0 && ticks * repeats as usize == 64
}

#[rustfmt::skip]
const PULSE: &[Note] = &[
    [0,55,2], [0,0,4], [0,55,1], [0,55,2], [0,0,3], [0,58,2], [0,0,2],
];
#[rustfmt::skip]
const LINE: &[Note] = &[
    [1,0,8], [1,165,6], [1,175,2], [1,117,8], [1,0,4], [1,110,4],
];
const SCORE: &[(&[Note], u8)] = &[(PULSE, 4), (LINE, 2)];
const _: () = {
    assert!(SCORE.len() <= 2);
    let mut i = 0;
    while i < SCORE.len() {
        assert!(valid(SCORE[i].0, SCORE[i].1));
        i += 1;
    }
};

fn music(out: &mut [f32]) {
    use crate::{PI, sn};
    // Whole cycles across the seam. The two roots beat once per loop.
    for (i, sample) in out.iter_mut().enumerate() {
        let t = i as f32 * (2. * PI / LOOP as f32);
        let root = 660. * t;
        let swell = 0.5 + 0.5 * sn(t);
        *sample = 0.05 * sn(root)
            + 0.021 * sn(root + t)
            + 0.023 * sn(990. * t)
            + 0.018 * sn(2. * root + swell * sn(4. * root));
    }
    for &(notes, repeats) in SCORE {
        let mut start = 0;
        for _ in 0..repeats {
            for &[voice, hz, ticks] in notes {
                let n = ticks as usize * STEP;
                if hz != 0 {
                    for (i, sample) in out[start..start + n].iter_mut().enumerate() {
                        let t = i as f32 / (n - 1) as f32;
                        let p = i as f32 * (2. * PI / 16000.) * hz as f32;
                        let tail = (1. - t) * (1. - t);
                        *sample += if voice == 0 {
                            0.082 * (t * 64.).min(1.) * tail * sn(p + 1.6 * tail * sn(2. * p))
                        } else {
                            0.038 * (t * 7.).min(1.) * tail * (sn(p) + sn(p * 1.006))
                        };
                    }
                }
                start += n;
            }
        }
    }
}

#[test]
fn rejects_bad_score() {
    assert!(valid(&[[1, 55, 16]], 4));
    assert!(!valid(&[[1, 1, 16]], 4));
    assert!(!valid(&[[2, 55, 16]], 4));
    assert!(!valid(&[[0, 55, 0], [1, 0, 16]], 4));
    for n in [0, 3, 5, 255] {
        assert!(!valid(&[[0, 55, 16]], n));
    }
}
