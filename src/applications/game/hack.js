// Draws the lock's net of nodes over the view and tells Rust which one was
// touched. Rust owns the rules, the cursor and the keys (src/applications/game/hack.rs): rows are
// its nodes [rating, taken, traced, bits], then [open, cursor, chance, traced].
export function createHack(before, rows, touch) {
  const net = document.createElement('canvas'), g = net.getContext('2d'), nodes = HACK_COLS * HACK_ROWS, core = HACK_COLS * (HACK_ROWS + 1 >> 1) - 1;
  net.width = 1000;
  net.height = 700;
  // src/applications/game/input.js hides the weapon buttons beside an open net.
  net.className = 'hack';
  net.style.cssText = 'z-index:1;inset:4vh 0 auto;margin:auto;width:min(94vw,88vh);height:auto;border-radius:8px';
  before.after(net);
  const x = (i) => 100 + 200 * (i % HACK_COLS), y = (i) => 130 + 190 * (i / HACK_COLS | 0);
  net.onpointerdown = (ev) => {
    ev.preventDefault();
    const box = net.getBoundingClientRect();
    const col = (ev.clientX - box.left) / box.width * HACK_COLS | 0, row = Math.floor(((ev.clientY - box.top) / box.height * 700 - 35) / 190);
    if (row >= 0 && row < HACK_ROWS) touch(row * HACK_COLS + Math.min(col, HACK_COLS - 1));
  };
  const line = (colour, width, draw) => {
    g.beginPath();
    draw();
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.stroke();
  };
  return () => {
    const [open, cursor, chance, traced] = rows.subarray(nodes * 4);
    if (net.hidden = !open) return;
    const at = (i, k) => rows[i * 4 + k], ours = '#6fd', red = '#f54';
    g.clearRect(0, 0, 1000, 700);
    g.fillStyle = '#020c10e6';
    g.fillRect(0, 0, 1000, 700);
    g.textAlign = 'center';
    for (let i = 0; i < nodes; i++)
      for (const [bit, j] of [[HACK_RIGHT, i + 1], [HACK_DOWN, i + HACK_COLS]])
        if (at(i, 3) & bit) line(at(i, 2) >= 1 && at(j, 2) || at(j, 2) >= 1 && at(i, 2) ? red : at(i, 1) >= 1 && at(j, 1) >= 1 ? ours : '#357', 6, () => {
          g.moveTo(x(i), y(i));
          g.lineTo(x(j), y(j));
        });
    for (let i = 0; i < nodes; i++) {
      const [rating, taken, trace, bits] = rows.subarray(i * 4), px = x(i), py = y(i);
      // From the top, clockwise.
      const ring = (share, colour, r, width) => share && line(colour, width, () => g.arc(px, py, r, -Math.PI / 2, Math.PI * (2 * share - .5)));
      g.beginPath();
      g.arc(px, py, 44, 0, 7);
      g.fillStyle = taken >= 1 ? '#0a5a55' : '#0b2230';
      g.fill();
      ring(1, '#357', 44, 4);
      ring(taken, ours, 44, 8);
      ring(trace, red, 54, 8);
      if (bits & HACK_HELD) ring(1, ours, 34, 4);
      g.fillStyle = '#fff';
      g.font = 'bold 30px monospace';
      g.fillText(i == core ? 'CORE' : rating || 'OUT', px, py + 10);
      if (i == cursor) line('#fff', 4, () => g.rect(px - 64, py - 64, 128, 128));
    }
    g.font = '30px monospace';
    g.fillStyle = traced ? red : ours;
    g.fillText(traced ? 'TRACED: reach the core first' : chance < 0 ? 'Reach the core on the right' : 'Risk of a trace: ' + Math.round(chance * 100) + '%', 500, 40);
    g.fillStyle = '#9bc';
    g.font = '24px monospace';
    g.fillText(navigator.maxTouchPoints ? 'Tap a node beside yours. Tap it again to slow a trace.' : 'WASD: move. E: take a node, then slow a trace there.', 500, 676);
  };
}
