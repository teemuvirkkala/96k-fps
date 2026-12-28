// Taking hold of a curtain, the star, a piece of the puzzle or a switch and dragging it. Rust decides what is in reach and moves it: this
// only says where on the screen the pointer took it and where it goes.
//   A locked mouse     holds the button. The hand is in the middle of the picture, so
//                      looking around drags along what it holds. The star turns instead of the player
//   A free mouse       holds the button on it and drags
//   A finger           drags what it touches. The lowest part of the screen is always
//                      for walking and looking, or a curtain in front of the player would
//                      leave no room for either. The star is small, so it can be taken there too, and
//                      as far as FINGER pixels beside it
const LOW = .7, FINGER = 48;
// What e.near() says for the star.
const STAR = 2;

// `c` has the handlers of walkOnly already, and gets what this does not take. `sign` is the element with
// the ring that shows when something is in reach of a locked mouse. A free one gets a cursor.
export function createHand(c, e, sign) {
  const {onpointerdown, onpointermove, onpointerup} = c;
  let holder = null, mouse = null, said = '';
  const locked = () => !!document.pointerLockElement;
  const place = (ev) => locked() ? [0, 0] : [2 * ev.clientX / innerWidth - 1, 1 - 2 * ev.clientY / innerHeight];
  // What a finger covers, as Rust measures the screen.
  const finger = (ev) => ev.pointerType == 'mouse' ? 0 : 2 * FINGER / Math.min(innerWidth, innerHeight);
  const release = () => {
    if (holder != null) e.letGo(performance.now());
    show(false);
  };
  c.onpointerdown = (ev) => {
    const mine = ev.pointerType == 'mouse' ? !ev.button : ev.clientY < LOW * innerHeight || e.near(...place(ev), finger(ev)) == STAR;
    if (holder == null && mine && e.grab(...place(ev), finger(ev), performance.now())) {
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
    const middle = locked(), at = middle ? [0, 0] : mouse, near = holds || !!at && !!e.near(...at, 0);
    const look = [near && 'n', middle && 'r', holds && 'h'].filter(Boolean).join(' ');
    if (said == look) return;
    said = look;
    sign.className = look;
    c.style.cursor = holds ? 'grabbing' : near ? 'grab' : '';
  }
  return {release, show};
}
