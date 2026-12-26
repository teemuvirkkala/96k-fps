export function createHud() {
  const hud = document.getElementById('h');
  // The page's size as fetched, linked to the unchanged file. Saving the page
  // from the browser re-encodes the payload as text, so a saved copy is bigger.
  const bytes = Z.toLocaleString('en');
  document.getElementById('d').textContent = bytes + ' bytes \u2193';
  window.onerror = window.onunhandledrejection = (ev) => { hud.hidden = false; hud.textContent = ev.reason || ev.message || ev; };
  // Frame statistics show with ?debug in the address or Show FPS in the menu.
  const debug = new URLSearchParams(location.search).has('debug');
  let shown = debug;
  const showStats = (on) => hud.hidden = !(shown = on || debug);
  const updateFrameStats = (frames, elapsed, worst, gpu, gpuFrames) => {
    const ms = (x) => x.toFixed(1) + ' ms';
    hud.hidden = !shown;
    hud.textContent = frames + ' fps, ' + ms(elapsed / frames) + ', worst ' + ms(worst * 1e3) +
        (gpuFrames ? ', GPU ' + ms(gpu / gpuFrames / 1e6) : '');
  };
  return {hud, bytes, updateFrameStats, showStats};
}
