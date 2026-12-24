/* global CUE_RATE, EVENT_PRESS, EVENT_SECONDARY, EVENT_CANCEL, EVENT_RESET, EVENT_RELOAD */
export function createAudio(e) {
  let height = 0, direction = 0, context, buffers, charging, muted = false;
  // The music and the breathing play beside the four voices.
  const voices = new Set(), loops = [];

  function stop(source) {
    if (!source || !loops.includes(source) && !voices.has(source)) return;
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
    loops.forEach(stop);
    voices.forEach(stop);
  }

  function play(id, loop = false) {
    if (muted || context?.state != 'running') return;
    try {
      // Include fading tails in the cap. Steal the oldest slot on bursts, a
      // weapon's or the lift's if it can: the others tell of danger.
      if (!loop && voices.size == 4) {
        const all = [...voices], oldest = all.find((v) => v.cue < 7) ?? all[0];
        oldest.stop();
        voices.delete(oldest);
      }
      const source = context.createBufferSource();
      source.cue = id;
      // Id -1 is the music loop, which follows the cues.
      source.buffer = buffers.at(id);
      source.volume = context.createGain();
      source.connect(source.volume).connect(context.destination);
      source.loop = loop;
      source.onended = () => {
        if (loops.includes(source)) loops[loops.indexOf(source)] = null;
        voices.delete(source);
      };
      source.start();
      if (!loop) voices.add(source);
      return source;
    } catch {}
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
          buffers = Array.from({length: e.cue_count() + 1}, (_, id) => {
            const n = e.cue_len(id), buffer = context.createBuffer(1, n, id < e.cue_count() ? CUE_RATE : 16000);
            buffer.copyToChannel(new Float32Array(e.memory.buffer, e.synth(id), n), 0);
            return buffer;
          });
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
      if (!document.hidden && document.hasFocus()) loops[0] ??= play(-1, true);
      if (low) loops[1] ??= play(11, true);
      else stop(loops[1]);
      const next = restarted || Math.abs(lift - height) > 2.5 ? 0 : Math.sign(lift - height);
      if (next && next != direction) play(next > 0 ? 3 : 4);
      height = lift;
      direction = next;
    },
    shot(cue) { play(cue); },
  };
}
