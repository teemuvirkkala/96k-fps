// Frames per second and frame times once a second, as the game shows them: how many frames, the
// average and the worst time of one, and the GPU's time for one where the browser can tell.
export function createStats(gl, hud) {
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'), queries = [], spare = [];
  const ms = (x) => x.toFixed(1) + ' ms';
  let last = 0, second = 0, frames = 0, worst = 0, gpu = 0, timed = 0;
  return {
    // The clock stopped: the time until the next frame is not that of a frame.
    rest() { last = 0; },
    begin(now) {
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
        hud.textContent = Math.round(frames * 1000 / elapsed) + ' fps, ' + ms(elapsed / frames) + ', worst ' + ms(worst) +
            (timed ? ', GPU ' + ms(gpu / timed / 1e6) : '');
        second = now;
        frames = worst = gpu = timed = 0;
      }
      if (timer) queries.push(spare.pop() ?? gl.createQuery()), gl.beginQuery(timer.TIME_ELAPSED_EXT, queries.at(-1));
    },
    end() { if (timer) gl.endQuery(timer.TIME_ELAPSED_EXT); },
  };
}
