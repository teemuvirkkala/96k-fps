import {createVoices} from '../../modules/audio/voices.js';
/* global MUSIC_RATE, MUSIC_STEP, MUSIC_STEPS, EVENT_PRESS, EVENT_SECONDARY, EVENT_CANCEL, EVENT_RESET, EVENT_RELOAD */
// When the game's sounds play: the charge, the lift, the breathing and the music.
export function createAudio(e) {
  let height = 0, direction = 0, charging, breath, music;
  // The bar of music being made, how many of its sixteenths are, and when it starts.
  let bar = 0, step = 0, at = 0;
  // A weapon's cue or the lift's gives way first: the others tell of danger.
  const voices = createVoices(e, (v) => v.cue < 7,
    (context) => music = [0, 1].map(() => context.createBuffer(1, MUSIC_STEPS * MUSIC_STEP, MUSIC_RATE)),
    () => step = at = 0);

  // Makes the next bar a sixteenth at a time while the last one plays, so that no frame
  // waits for it, and puts it on the audio clock half a second early. A bar's last
  // sixteenth fades out under the first of the next. Rust decides what is in it.
  function score() {
    const {now} = voices;
    if (now == null) return;
    let n;
    if (at <= now) at = now + 1.2;
    for (; step < MUSIC_STEPS && at - now < 1.2 - step * .04; step++) {
      const made = e.music(bar, step);
      n = e.music_len();
      music[bar % 2].copyToChannel(new Float32Array(e.memory.buffer, made, n), 0, step * n);
    }
    if (step == MUSIC_STEPS) {
      // The music's two buffers follow the cues.
      voices.play(bar++ % 2 - 2, true, at, MUSIC_STEPS * n / MUSIC_RATE);
      at += (MUSIC_STEPS - 1) * n / MUSIC_RATE;
      step = 0;
    }
  }

  return {
    toggle: voices.toggle,
    unlock: voices.unlock,
    shot(cue) { voices.play(cue); },
    trigger(kind, accepted) {
      if (kind == EVENT_RESET) return voices.silence();
      if (kind == EVENT_SECONDARY || kind == (EVENT_SECONDARY | EVENT_CANCEL) || kind == EVENT_RELOAD) return voices.stop(charging);
      if (!(kind & EVENT_PRESS)) return;
      voices.unlock();
      if (accepted) charging = voices.play(1);
    },
    // low is whether health is, and restarted whether the lift jumped back. It
    // jumps too when the page turns to the other lift.
    frame(lift, low, restarted) {
      if (!document.hidden && document.hasFocus()) score();
      if (!low) voices.stop(breath);
      else if (!voices.has(breath)) breath = voices.play(11, true);
      const next = restarted || Math.abs(lift - height) > 2.5 ? 0 : Math.sign(lift - height);
      if (next && next != direction) voices.play(next > 0 ? 3 : 4);
      height = lift;
      direction = next;
    },
  };
}
