// Frames per second and frame times once a second, as the game shows them: how many frames, the
// average and the worst time of one, and the GPU's time for one where the browser can tell. `hud` also
// has the word that the page loads, and errors, which show with the line turned off too.
export function createStats(gl, hud) {
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [], spare = [];
  const ms = (x) => x.toFixed(1) + ' ms';
  let last = 0, second = 0, frames = 0, worst = 0, gpu = 0, timed = 0, on = true, line = '';
  return {
    // The clock stopped: the time until the next frame is not that of a frame.
    rest() { last = 0; },
    // shown: whether the line is on show. Without it nothing is measured.
    begin(now, shown) {
      if (on != shown) on = shown, last = 0, hud.textContent = on ? line : '';
      if (!on) return;
      if (last) worst = Math.max(worst, now - last), frames++;
      else second = now, frames = worst = gpu = timed = 0;
      last = now;
      while (queries[0] && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = queries.shift();
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpu += gl.getQueryParameter(query, gl.QUERY_RESULT), timed++;
        spare.push(query);
      }
      if (now - second >= 1000 && frames) {
        const elapsed = now - second;
        hud.textContent = line = Math.round(frames * 1000 / elapsed) + ' fps, ' + ms(elapsed / frames) + ', worst ' + ms(worst) +
            (timed ? ', GPU ' + ms(gpu / timed / 1e6) : '');
        second = now;
        frames = worst = gpu = timed = 0;
      }
      if (timer) queries.push(spare.pop() ?? gl.createQuery()), gl.beginQuery(timer.TIME_ELAPSED_EXT, queries.at(-1));
    },
    end() { if (timer && on) gl.endQuery(timer.TIME_ELAPSED_EXT); },
  };
}
