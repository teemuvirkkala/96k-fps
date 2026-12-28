// The options: how fine the textures are, whether every pixel of a sharp screen is drawn, whether
// the floor and the table mirror the room, whether the HUD and the texts are on show, and fullscreen. A gear in the top-left corner
// leads to them, and is all of the HUD. As in the game, hiding that only makes the button transparent. Esc opens them too.
const SIZES = [WOOD_LONG / 2, WOOD_LONG, WOOD_MOST];
// Eight teeth around a ring.
const GEAR = `<svg viewBox="-12 -12 24 24" aria-hidden=true>${[0, 45, 90, 135].map((turn) => `<rect x=-2.2 y=-11 width=4.4 height=22 rx=1 transform=rotate(${turn}) mask=url(#o) />`).join('')}<mask id=o maskUnits=userSpaceOnUse x=-12 y=-12 width=24 height=24><path fill=#fff d="M-12-12h24v24h-24z"/><circle r=3.4 fill=#000 /></mask><circle r=7.8 mask=url(#o) /></svg>`;

// walk() returns the page's walk, which stops while the menu is open. paint(long) makes the textures
// again for boards `long` texels long, and ends with painted(). `hint` is the element that says how to walk.
export function createMenu(gl, walk, paint, hint) {
  const add = (tag, parent = document.body) => parent.appendChild(document.createElement(tag));
  add('style').textContent = `
    dialog{color:white;padding:8px 16px;border-radius:8px}
    dialog,dialog :is(button,select){background:#1C1A18;border:1px solid #8f8;font:14px/1.4 monospace}
    dialog :is(button,select){color:#8f8;min-width:72px;min-height:44px;border-radius:8px}
    dialog::backdrop{background:#0004}
    label{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:48px}
    label[hidden]{display:none}
    @media (max-height:400px){dialog[open]{display:grid;grid-template-columns:auto auto;column-gap:32px}}
    input{width:24px;height:24px;accent-color:#8f8}
    body>button{position:fixed;left:0;top:0;width:calc(72px + env(safe-area-inset-left));height:calc(72px + env(safe-area-inset-top));opacity:0;touch-action:manipulation;border:0;padding:0;background:none;cursor:pointer}
    body>button svg{position:absolute;left:calc(10px + env(safe-area-inset-left));top:10px;width:28px;fill:#8f8;filter:drop-shadow(0 0 2px #000)}
    .hud>button{opacity:1}
    .hud>#h{padding:16px 0 0 48px}`;
  const corner = add('button'), dialog = add('dialog');
  corner.setAttribute('aria-label', 'Options');
  corner.innerHTML = GEAR;
  dialog.setAttribute('aria-label', 'Options');
  const row = (text, tag) => {
    const label = add('label', dialog);
    label.textContent = text;
    return add(tag, label);
  };
  const tick = (text) => {
    const input = row(text, 'input');
    input.type = 'checkbox';
    return input;
  };
  const long = row('Textures', 'select'), full = tick('Full resolution (slower)'), mirror = tick('Reflections (slower)'),
    fps = tick('Show FPS'), hud = tick('Show HUD'), help = tick('Show help'), wide = tick('Fullscreen'), close = add('button', dialog);
  close.textContent = 'Close';
  // The boards are twice as wide as long.
  for (const size of SIZES) if (2 * size <= gl.getParameter(gl.MAX_TEXTURE_SIZE)) add('option', long).textContent = size;
  // Only where the page would otherwise draw fewer pixels.
  full.parentNode.hidden = !(devicePixelRatio > 2);

  // An iPhone has fullscreen only for videos.
  wide.parentNode.hidden = !document.fullscreenEnabled;

  // Saved as [textures, full resolution, reflections, FPS, help, HUD]. A browser enters fullscreen only
  // when the player asks for it, so that is not kept.
  const menu = {long: WOOD_LONG, full: false, mirror: true, fps: true, help: true, hud: true, changed: false, get open() { return dialog.open; }};
  try {
    const saved = JSON.parse(localStorage.interior);
    if ([...long.options].some(({value}) => value == saved[0])) menu.long = saved[0];
    [, menu.full = false, menu.mirror = true, menu.fps = true, menu.help = true, menu.hud = true] = saved;
  } catch {}
  long.value = menu.long;
  full.checked = menu.full;
  mirror.checked = menu.mirror;
  fps.checked = menu.fps;
  help.checked = menu.help;
  hud.checked = menu.hud;
  const texts = () => {
    hint.hidden = !menu.help;
    document.body.className = menu.hud ? 'hud' : '';
  };
  texts();
  // One painting at a time, and the first is under way.
  long.disabled = true;
  menu.painted = () => {
    long.disabled = false;
    menu.changed = true;
  };
  long.onchange = full.onchange = mirror.onchange = fps.onchange = help.onchange = hud.onchange = () => {
    const size = +long.value;
    menu.full = full.checked;
    menu.mirror = mirror.checked;
    menu.fps = fps.checked;
    menu.help = help.checked;
    menu.hud = hud.checked;
    texts();
    menu.changed = true;
    if (size != menu.long) long.disabled = true, paint(menu.long = size);
    try { localStorage.interior = JSON.stringify([menu.long, menu.full, menu.mirror, menu.fps, menu.help, menu.hud]); } catch {}
  };
  // The browser can refuse fullscreen, and leaves it on Esc without the menu.
  const widened = document.onfullscreenchange = () => { wide.checked = !!document.fullscreenElement; };
  wide.onchange = () => (wide.checked ? document.documentElement.requestFullscreen() : document.exitFullscreen()).catch(widened);
  // The picture behind the menu fits the new size.
  window.onresize = () => { menu.changed = true; };

  const show = () => {
    if (dialog.open) return;
    walk().release();
    if (document.pointerLockElement) document.exitPointerLock();
    dialog.showModal();
    walk().sync();
  };
  corner.onclick = show;
  close.onclick = () => dialog.close();
  dialog.onclose = () => walk().back();
  // Esc lets go of the mouse without a key press that the page hears of.
  document.onpointerlockchange = () => { if (!document.pointerLockElement) show(); };
  // The page's keys. The browser closes the menu itself on Esc.
  menu.press = (ev) => {
    if (dialog.open) return;
    if (ev.code == 'Escape') ev.preventDefault(), show();
    else walk().press(ev);
  };
  return menu;
}
