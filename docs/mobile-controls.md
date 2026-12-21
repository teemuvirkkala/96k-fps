# Mobile control checks for #82

Run `npm test` to exercise the input handlers and the packed game. The input
fixtures use a controlled clock, pointer IDs including zero, capture loss,
final release coordinates and interleaved movement and aiming. The weapon
tests use the production Wasm and cover early release, the last ten units,
low-ammo taps, reset and refill. Each look delta reaches Rust with its timestamp,
and Rust divides it by the scope's zoom at that time ([ADR-0040](adr/0040-rust-scope.md)).

## Browser walkthrough

Use a fresh origin or clear the saved trigger preference to repeat onboarding.
The checks below used headless Chromium 156 on Linux with software WebGL2
and emulated touch. They do not measure performance on a phone.

1. At 568 × 320, read the trigger choices and resume. Hold the left stick,
   press Fire with a second contact and drag across the center. Check that the
   camera turns and the stick stays visible. At Ready, release. Repeat with
   Normal and reload to verify the preference. Check the HTML download.
2. At 320 × 568, enable Tap controls in Pause. Activate Charged and Fire
   charged, wait for Ready and press Enter on Fire charged. Check ammo and
   the absence of a WebGL error. For a keyboard-only pass, Tab through
   the controls, use Space to latch movement, nudge aim, Stop and press
   Escape to pause or resume. Confirm focus returns to the playfield.
3. On desktop click the canvas, fire with the left button, hold the right
   button to Ready and release. Pause with P and resume with Escape.
4. At 915 × 412, clear Show HUD in Pause and resume. Check that the buttons,
   byte counter, status line, stick and crosshair are gone and the rifle and
   its readout remain. Tap the empty top-left corner: Pause opens. Set Show
   FPS and check the counter under that corner. Reload: both choices persist.

## Accessibility review

- Tap controls give alternatives to dragging, simultaneous gestures and timed
  presses. Release or explicit activation commits a shot. Slide to Cancel or
  activate Cancel to discard it. Losing focus clears held actions.
- With Show HUD cleared, the other controls are hidden and inactive, so touch
  players can look and move but not fire until they show the HUD again. The
  pause button stays in place, transparent, and the menu says where it is.
- The trigger selector, checkbox, dialog and buttons are native controls.
  Pressed states and status text supplement color. The double focus outline
  uses white and black. The charge ring gains a square center at Ready.
- Calculated sRGB contrast on #10242d is 13.6:1 for #88ffff, 16.0:1 for
  white and 9.8:1 for #ffbf56. Dark text on selected amber is 11.0:1.
  The controls target 44 CSS pixels including the checkbox label.
- Reduced motion suppresses recoil and the moving charge effect. The repeated
  muzzle flash was removed. The page permits zoom and both orientations.

Physical devices, display cutouts, TalkBack and other screen readers, flash
analysis of the whole game and a complete WCAG 2.2 AA audit remain unverified.
The rendered world still requires visual aiming. These checks cover the
changed controls and cannot establish page-wide conformance.

## Observations

Chromium entered fullscreen during the two-contact gesture. Ready appeared
with the stick still active. Normal survived reload and the download was
named `96k-fps.html`. At 320 CSS pixels, doubling the dialog font from 14 to
28 px produced no horizontal overflow. A tap and a full charged release took
ammo from 30 to 29 to 19. WebGL reported no error. Desktop pointer lock,
right-button Ready and focus returning to the canvas after resume worked.

![Two contacts with a full charge and the left stick active](mobile-ready.webp)

![Portrait tap controls with the remaining ammo above the playfield](mobile-tap.webp)
