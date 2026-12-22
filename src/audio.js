/* global EVENT_PRESS, EVENT_SECONDARY, EVENT_CANCEL, EVENT_RESET, EVENT_RELOAD */
export function createAudio(e) {
  let music, height = 0, direction = 0, context, buffers, charging, muted = false;
  const voices = new Set();

  function stop(source) {
    if (!source || source != music && !voices.has(source)) return;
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
    stop(music);
    voices.forEach(stop);
  }

  function play(id, loop = false) {
    if (muted || context?.state != 'running') return;
    try {
      // Include fading tails in the cap. Steal the oldest slot on bursts.
      if (!loop && voices.size == 4) {
        const oldest = voices.values().next().value;
        oldest.stop();
        voices.delete(oldest);
      }
      const source = context.createBufferSource();
      // Id -1 is the music loop, which follows the cues.
      source.buffer = buffers.at(id);
      source.volume = context.createGain();
      source.connect(source.volume).connect(context.destination);
      source.loop = loop;
      source.onended = () => {
        if (source == music) music = null;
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
            const n = e.cue_len(id), buffer = context.createBuffer(1, n, 16000);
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
    frame(lift) {
      if (!music && !document.hidden && document.hasFocus()) music = play(-1, true);
      const next = Math.sign(lift - height);
      if (next && next != direction) play(next > 0 ? 3 : 4);
      height = lift;
      direction = next;
    },
    shot(cue) { play(cue); },
  };
}
