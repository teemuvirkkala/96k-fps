// Taking hold of a curtain or the light switch and dragging it. Rust decides what is in reach and moves it: this
// only says where on the screen the pointer took it and where it goes.
//   A locked mouse     holds the button. The hand is in the middle of the picture, so
//                      looking around drags along what it holds
//   A free mouse       holds the button on the curtain or the switch and drags
//   A finger           drags the curtain or the switch it touches. The lowest part of the screen is always
//                      for walking and looking, or a curtain in front of the player would
//                      leave no room for either
const LOW = .7;

// `c` has the handlers of walkOnly already, and gets what this does not take. `sign` is the element with
// the ring that shows when one of them is in reach of a locked mouse. A free one gets a cursor.
export function createHand(c, e, sign) {
  const {onpointerdown, onpointermove, onpointerup} = c;
  let holder = null, mouse = null, said = '';
  const locked = () => !!document.pointerLockElement;
  const place = (ev) => locked() ? [0, 0] : [2 * ev.clientX / innerWidth - 1, 1 - 2 * ev.clientY / innerHeight];
  const release = () => {
    if (holder != null) e.letGo(performance.now());
    show(false);
  };
  c.onpointerdown = (ev) => {
    const mine = ev.pointerType == 'mouse' ? !ev.button : ev.clientY < LOW * innerHeight;
    if (holder == null && mine && e.grab(...place(ev), performance.now())) {
      holder = ev.pointerId;
      // A check dispatches synthetic events with no active pointer.
      if (ev.isTrusted !== false && !locked()) c.setPointerCapture(holder);
      return;
    }
    if (ev.pointerId != holder) onpointerdown(ev);
  };
  c.onpointermove = (ev) => {
    if (ev.pointerType == 'mouse') mouse = place(ev);
    if (ev.pointerId != holder) onpointermove(ev);
    else if (!locked()) e.drag(...place(ev), performance.now());
  };
  c.onpointerup = c.onpointercancel = (ev) => {
    if (ev.pointerId == holder) release();
    else onpointerup(ev);
  };
  // Esc frees the mouse, and with it what the hand holds. The menu hears of it too.
  const change = document.onpointerlockchange;
  document.onpointerlockchange = (ev) => {
    release();
    change?.(ev);
  };
  // Once a frame, and when the page stops. `holds`: whether Rust still has something in the hand.
  function show(holds) {
    if (!holds) holder = null;
    const middle = locked(), at = middle ? [0, 0] : mouse, near = holds || !!at && !!e.near(...at);
    const look = [near && 'n', middle && 'r', holds && 'h'].filter(Boolean).join(' ');
    if (said == look) return;
    said = look;
    sign.className = look;
    c.style.cursor = holds ? 'grabbing' : near ? 'grab' : '';
  }
  return {release, show};
}
