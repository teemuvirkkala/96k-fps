//! The music (#216, ADR-0105): a style of assets/music makes the notes of any bar,
//! and each bar becomes samples a sixteenth at a time. The page plays the bars one
//! after another and knows nothing about what is in them.
use crate::clock::TICKS;
use crate::*;

/// A style as src/music_source.rs writes it. Lists end in zeros.
#[derive(Clone, Copy)]
struct Style {
    step: u16, // samples in a sixteenth
    root: u16, // Hz
    seed: u16,
    degrees: u8,       // of the scale
    scale: [u8; 8],    // semitones over the root
    bars: u8,          // in a section
    chords: [u8; 8],   // the degree each bar's chord stands on
    sections: u8,      // of the form
    form: [u8; 8],     // letters; a small one is the same without the lead
    bass: [u8; 3],     // hits, steps they are spread over, turn
    pulse: [u8; 3],    // the same; hits per level of intensity
    lead: [u8; 3],     // notes of the motif, how many of 100 sound, octaves over the root
}

// One style per area: inside, then the island.
include!(concat!(env!("OUT_DIR"), "/styles.rs"));

const BASS: usize = 0;
const PULSE: usize = 1;
const LEAD: usize = 2;

struct Note {
    voice: usize,
    at: usize,  // sixteenth of the bar
    end: usize, // the one it is silent from
    degree: i32,
    octave: i32,
}

/// The notes of a bar, counted from the start of the music. `level` is the
/// intensity from 0 to 2.
fn notes(y: &Style, bar: u32, level: u8, mut play: impl FnMut(Note)) {
    let section = bar / y.bars as u32;
    let letter = y.form[(section % y.sections as u32) as usize];
    let chord = y.chords[(bar % y.bars as u32) as usize] as i32;
    // Each letter has its motif, and each section its own way to play it.
    let motif = hash((letter as u32 & 31) << 16 | y.seed as u32);
    let change = hash(motif ^ section);
    for voice in BASS..=LEAD {
        let [hits, steps, turn] = match voice {
            BASS => y.bass,
            PULSE => [y.pulse[0] * level, y.pulse[1], y.pulse[2]],
            _ => [if letter < b'a' { y.lead[0] } else { 0 }, 16, (motif >> 28) as u8],
        }
        .map(|n| n as u32);
        let mut end = 16;
        for at in (0..16).rev() {
            // Spread as evenly as whole steps allow: a Euclidean rhythm.
            let place = (bar % steps * 16 + at + turn) % steps * hits;
            if place % steps >= hits {
                continue;
            }
            let mut k = place / steps;
            let strong = at % 4 == 0;
            let (mut degree, mut octave) = (0, 0);
            if voice == BASS {
                // The chord's root, and its fifth on some weak beats.
                if !strong && hash(motif ^ at) % 3 == 0 {
                    degree = 4;
                }
            } else if voice == PULSE {
                // Up the chord.
                degree = (k % 3 * 2) as i32;
                octave = 2;
            } else {
                if hash(change ^ bar << 4 ^ at) % 100 >= y.lead[1] as u32 {
                    continue; // dropped: the note before it lasts longer
                }
                // Backwards in some sections, higher in others.
                if change & 1 != 0 {
                    k = hits - 1 - k;
                }
                for j in 0..k {
                    degree += (motif >> (3 * j) & 7) as i32 % 5 - 2;
                }
                degree = (degree + (change & 2) as i32).clamp(-3, 7);
                if strong {
                    // Down to a note of the chord.
                    let over = degree.rem_euclid(y.degrees as i32);
                    degree += (over.min(4) & !1) - over;
                }
                octave = y.lead[2] as i32;
            }
            play(Note { voice, at: at as usize, end, degree: chord + degree, octave });
            end = at as usize;
        }
    }
}

/// A pitch as the part of a turn that a sample takes, in 2^-32: phases then wrap
/// without an error, however long the music plays.
fn pitch(y: &Style, degree: i32, octave: i32) -> u32 {
    let n = y.degrees as i32;
    let mut turn = y.root as f32 * (4294967296. / MUSIC_RATE as f32);
    for _ in 0..y.scale[degree.rem_euclid(n) as usize] as i32 + 12 * (octave + degree.div_euclid(n)) {
        turn *= 1.0594631;
    }
    turn as u32
}

fn wave(turn: u32, i: u32, bend: f32) -> f32 {
    sn(turn.wrapping_mul(i) as i32 as f32 * (PI / 2147483648.) + bend)
}

/// Sixteenth `step` of a bar. The last one lies under the first of the next bar and
/// fades out as that fades in. Both hold the same drone, so nothing is heard of it.
fn render(y: &Style, bar: u32, level: u8, step: usize, out: &mut [f32]) {
    let len = out.len();
    let root = pitch(y, 0, 0);
    let chord = y.chords[(bar % y.bars as u32) as usize] as i32;
    let tones = [0, 2, 4].map(|k| pitch(y, chord + k, 1));
    let start = bar.wrapping_mul((16 * len) as u32).wrapping_add((step * len) as u32);
    for (i, sample) in out.iter_mut().enumerate() {
        let now = start.wrapping_add(i as u32);
        // The two roots beat once in twelve seconds.
        let mut v = 0.05 * wave(root, now, level as f32 * 0.4 * wave(2 * root, now, 0.)) + 0.021 * wave(root + 22369, now, 0.);
        for tone in tones {
            v += 0.016 * wave(tone, now, 0.);
        }
        let t = i as f32 / len as f32;
        *sample = v * if step == 0 { t } else if step == 16 { 1. - t } else { 1. };
    }
    notes(y, bar, level, |n| {
        if step < n.at || step >= n.end {
            return;
        }
        let turn = pitch(y, n.degree, n.octave);
        let (gain, attack, bright) = [(0.041, 64., 1.6), (0.02, 64., 0.8), (0.038, 7., 0.)][n.voice];
        let last = ((n.end - n.at) * len - 1) as f32;
        for (i, sample) in out.iter_mut().enumerate() {
            let i = (step - n.at) * len + i;
            let t = i as f32 / last;
            let tail = (1. - t) * (1. - t);
            let i = i as u32;
            // The second tone is a little out of tune, which beats.
            *sample += gain * mn(t * attack, 1.) * tail
                * (wave(turn, i, bright * tail * wave(2 * turn, i, 0.)) + wave(turn + turn / 166, i, 0.));
        }
    });
}

static mut STEP: [f32; MUSIC_STEP] = [0.; MUSIC_STEP];
// The area and the intensity of the bar being made.
static mut BAR: (usize, u8) = (0, 0);

/// Make sixteenth `step` of `bar`, from 0 to MUSIC_STEPS - 1 in this order. The bar
/// keeps the style and the intensity that the frame had at its first one.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn music(bar: u32, step: usize) -> *const f32 {
    // SAFETY: single-threaded, copied out before the next export call.
    let (state, now, out) = unsafe { (&*(&raw const STATE), &mut *(&raw mut BAR), &mut *(&raw mut STEP)) };
    if step == 0 {
        let f = &state.core.frame.values;
        *now = ((f[PLACE] == PLACE_OPEN as f32) as usize, f[INTENSITY] as u8);
    }
    render(&STYLES[now.0], bar, now.1, step, &mut out[..music_len()]);
    out.as_ptr()
}

/// Samples in a sixteenth of the bar being made.
#[cfg_attr(feature = "game", unsafe(no_mangle))]
pub extern "C" fn music_len() -> usize {
    // SAFETY: single-threaded, non-reentrant wasm instance.
    STYLES[unsafe { BAR.0 }].step as usize
}

/// The same for tools/music.mjs, in any style, intensity and seed.
#[cfg(feature = "preview-api")]
#[unsafe(no_mangle)]
pub extern "C" fn preview_music(area: usize, level: u8, seed: u16, bar: u32, step: usize) -> *const f32 {
    // SAFETY: as above.
    let (now, out) = unsafe { (&mut *(&raw mut BAR), &mut *(&raw mut STEP)) };
    *now = (area, level);
    render(&Style { seed, ..STYLES[area] }, bar, level, step, &mut out[..music_len()]);
    out.as_ptr()
}

/// Ticks that the music takes to calm down by one level.
const CALM: u32 = 8 * TICKS as u32;

/// How tense the music is. A new game is all zeros.
pub(super) struct Tension(u32); // ticks until it is calm

impl Tension {
    pub(super) const NEW: Tension = Tension(0);

    pub(super) fn tick(&mut self) {
        self.0 = self.0.saturating_sub(1);
    }

    /// What the frame reports in `slot` also moves the music: a crawler at work and a
    /// hit take it to the top, and a wreck halfway down.
    pub(super) fn report(&mut self, slot: usize, bits: usize) {
        if slot == ENEMY_EVENTS && bits == CRAWLER_DIES {
            self.0 = CALM;
        } else if slot == ENEMY_EVENTS && bits != 0 || slot == SUIT_EVENTS && bits & (SHIELD_BROKEN | HEALTH_LOST) != 0 {
            self.0 = 2 * CALM;
        }
    }

    /// From 0 to 2. It stays at 1 while the suit is weak, and a dead player hears 0.
    pub(super) fn level(&self, suit: &health::Health) -> u32 {
        if suit.dead() {
            return 0;
        }
        self.0.div_ceil(CALM).max((suit.left() <= 30 || suit.shield() < 1.) as u32)
    }
}

#[cfg(test)]
#[path = "tests/music.rs"]
mod tests;
