// Unpacks the game's script and its Wasm, the two streams in b, side by side, each in a worker, and
// starts the script. The page stays free meanwhile, and the text of its loading screen counts.
/* global b, UNPACK, JOBS, PACKED */
{
  const url = URL.createObjectURL(new Blob([UNPACK])), out = [], read = [0, JOBS[1][0]];
  let left = 2;
  JOBS.forEach((job, i) => {
    const w = new Worker(url);
    w.onerror = (e) => document.getElementById('h').textContent = e.message || 'The page cannot unpack itself';
    w.onmessage = ({data}) => {
      if (data.length) {
        out[i] = data;
        w.terminate();
        --left || Function('W', new TextDecoder().decode(out[0]))(out[1]);
      } else {
        read[i] = data;
        const text = document.getElementById('l');
        if (text) text.textContent = text.textContent.replace(/\d+%/, ((read[0] + read[1] - JOBS[1][0]) / PACKED * 100 | 0) + '%');
      }
    };
    w.postMessage([b, ...job]);
  });
}
