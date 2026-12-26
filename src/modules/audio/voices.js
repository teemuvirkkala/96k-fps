/* global CUE_RATE */
// Plays the cues that synth.rs beside it makes: four at once, and others held beside
// them. The page says which cue and when, and may add:
//   spare      whether a playing source may give way before the oldest one does
//   more       makes buffers of its own for a new context, counted back from -1
//   onsilence  hears that everything was stopped
export function createVoices(e, spare = () => false, more = () => [], onsilence = () => {}) {
  let context, buffers, muted = false;
  // All that plays, oldest first.
  const playing = new Set();
  const voices = {
    // Whether a source still plays, its fade included.
    has: (source) => playing.has(source),
    // The time on the audio clock, or nothing while no sound can play.
    get now() { return muted || context?.state != 'running' ? undefined : context.currentTime; },
    stop(source) {
      if (!playing.has(source)) return;
      if (context.state != 'running') return source.stop();
      if (source.fading) return;
      source.fading = true;
      const now = context.currentTime;
      source.volume.gain.setValueAtTime(1, now);
      source.volume.gain.linearRampToValueAtTime(0, now + .012);
      source.stop(now + .012);
    },
    silence() {
      playing.forEach(voices.stop);
      onsilence();
    },
    // One that is `held` plays beside the four: on and on, or `length` seconds from `start`.
    play(cue, held, start, length) {
      if (voices.now == null) return;
      try {
        // Include fading tails in the cap, and steal a slot on bursts.
        const all = [...playing].filter((v) => !v.held);
        if (!held && all.length == 4) {
          const oldest = all.find(spare) ?? all[0];
          oldest.stop();
          playing.delete(oldest);
        }
        const source = context.createBufferSource();
        source.cue = cue;
        source.held = held;
        source.buffer = buffers.at(cue);
        source.volume = context.createGain();
        source.connect(source.volume).connect(context.destination);
        source.loop = held && !length;
        source.onended = () => playing.delete(source);
        source.start(start, 0, length);
        playing.add(source);
        return source;
      } catch {}
    },
    toggle() {
      voices.silence();
      return muted = !muted;
    },
    // Browsers let sound start at a touch, click or key only.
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
          buffers.push(...more(context));
          context.onstatechange = () => {
            if (context.state != 'running') voices.silence();
          };
        }
        if (context.state != 'running') context.resume().catch(() => {});
      } catch {}
    },
  };
  return voices;
}
