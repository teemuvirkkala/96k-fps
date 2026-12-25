/* global CUE_RATE, MUSIC_RATE, MUSIC_STEP, MUSIC_STEPS, EVENT_PRESS, EVENT_SECONDARY, EVENT_CANCEL, EVENT_RESET, EVENT_RELOAD */
export function createAudio(e) {
  let height = 0, direction = 0, context, buffers, charging, muted = false;
  // Two bars of music and the breathing play beside the four voices.
  const voices = new Set(), beside = [];
  // The bar of music being made, how many of its sixteenths are, and when it starts.
  let bar = 0, step = 0, at = 0;

  function stop(source) {
    if (!source || !beside.includes(source) && !voices.has(source)) return;
    if (source == charging) charging = null;
    if (context.state != 'running') return source.stop();
    if (source.fading) return;
    source.fading = true;
    const now = context.currentTime;
    source.volume.gain.setValueAtTime(1, now);
    source.volume.gain.linearRampToValueAtTime(0, now + .012);
    source.stop(now + .012);
  }

  function silence() {
    beside.forEach(stop);
    voices.forEach(stop);
    step = at = 0;
  }

  // One that is `held` plays beside the voices: on and on, or `length` seconds from `start`.
  function play(id, held, start, length) {
    if (muted || context?.state != 'running') return;
    try {
      // Include fading tails in the cap. Steal the oldest slot on bursts, a
      // weapon's or the lift's if it can: the others tell of danger.
      if (!held && voices.size == 4) {
        const all = [...voices], oldest = all.find((v) => v.cue < 7) ?? all[0];
        oldest.stop();
        voices.delete(oldest);
      }
      const source = context.createBufferSource();
      source.cue = id;
      // The music's two buffers follow the cues.
      source.buffer = buffers.at(id);
      source.volume = context.createGain();
      source.connect(source.volume).connect(context.destination);
      source.loop = held && !length;
      source.onended = () => {
        if (beside.includes(source)) beside[beside.indexOf(source)] = null;
        voices.delete(source);
      };
      source.start(start, 0, length);
      if (!held) voices.add(source);
      return source;
    } catch {}
  }

  // Makes the next bar a sixteenth at a time while the last one plays, so that no frame
  // waits for it, and puts it on the audio clock half a second early. A bar's last
  // sixteenth fades out under the first of the next. Rust decides what is in it.
  function score() {
    if (muted || context?.state != 'running') return;
    const now = context.currentTime, buffer = bar % 2 - 2;
    let n;
    if (at <= now) at = now + 1.2;
    for (; step < MUSIC_STEPS && at - now < 1.2 - step * .04; step++) {
      const made = e.music(bar, step);
      n = e.music_len();
      buffers.at(buffer).copyToChannel(new Float32Array(e.memory.buffer, made, n), 0, step * n);
    }
    if (step == MUSIC_STEPS) {
      beside[bar++ % 2] = play(buffer, true, at, MUSIC_STEPS * n / MUSIC_RATE);
      at += (MUSIC_STEPS - 1) * n / MUSIC_RATE;
      step = 0;
    }
  }

  return {
    toggle() {
      silence();
      return muted = !muted;
    },
    trigger(kind, accepted) {
      if (kind == EVENT_RESET) return silence();
      if (kind == EVENT_SECONDARY || kind == (EVENT_SECONDARY | EVENT_CANCEL) || kind == EVENT_RELOAD) return stop(charging);
      if (muted || !(kind & EVENT_PRESS)) return;
      this.unlock();
      if (accepted) charging = play(1);
    },
    unlock() {
      if (muted) return;
      try {
        if (!context) {
          context = new AudioContext();
          buffers = Array.from({length: e.cue_count()}, (_, id) => {
            const n = e.cue_len(id), buffer = context.createBuffer(1, n, CUE_RATE);
            buffer.copyToChannel(new Float32Array(e.memory.buffer, e.synth(id), n), 0);
            return buffer;
          });
          for (const _ of 'ab') buffers.push(context.createBuffer(1, MUSIC_STEPS * MUSIC_STEP, MUSIC_RATE));
          context.onstatechange = () => {
            if (context.state != 'running') silence();
          };
        }
        if (context.state != 'running') context.resume().catch(() => {});
      } catch {}
    },
    // low is whether health is, and restarted whether the lift jumped back. It
    // jumps too when the page turns to the other lift.
    frame(lift, low, restarted) {
      if (!document.hidden && document.hasFocus()) score();
      if (low) beside[2] ??= play(11, true);
      else stop(beside[2]);
      const next = restarted || Math.abs(lift - height) > 2.5 ? 0 : Math.sign(lift - height);
      if (next && next != direction) play(next > 0 ? 3 : 4);
      height = lift;
      direction = next;
    },
    shot(cue) { play(cue); },
  };
}
