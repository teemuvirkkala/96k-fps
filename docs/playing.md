# Playing

The game starts by itself, without a menu. While it loads you see the level come up as a simulation:
its wires first, then each material as it is made, then the light. After "LOADING COMPLETED" you can
move. Phones play in landscape: where the browser cannot lock the orientation, turn the phone to
resume. Touching the playfield goes full screen where supported.

## Controls

| | Desktop | Touch screen |
|---|---|---|
| Pause | Esc or P | Tap Pause |
| Move | W A S D or arrow keys | Drag on the left half of the screen |
| Look | Mouse (click to lock the pointer) | Drag on the right half |
| Fire | Left click | Tap or drag Fire, then release |
| High Power bolt | Hold right mouse until Ready, then release | Select High Power, hold Fire until Ready, then release |
| Scope (Longrail, Launcher) | Hold right mouse | Select Scope |
| Switch weapon | 1, 2, 3, Q or the mouse wheel | Tap a mode above Fire |
| Reload | R | Tap Reload |
| Open or close a nearby door | E | Tap Open or Close above Fire |
| Hack a lock | E, then [as below](#the-lock) | Tap Hack above Fire, then [as below](#the-lock) |
| Flashlight | F | Tap Light |
| Inspect the weapon, or return to aim | I | — |

On a touch screen:

- Drag Fire to aim while you move with your other thumb. A drag that starts elsewhere on the
  right only aims, even if it crosses Fire.
- Tap Cancel, or slide onto it and lift, to abort a shot.
- The Power switch sits between Light and Reload.

**Tap controls**, in the pause menu, replace dragging with buttons and also work with Tab and
Enter or Space. Toggle directions, press Stop to clear them and use the arrows to aim. Through a
scope each arrow step turns less. Normal fires on one press of Fire. For High Power, press Fire
once to charge and again at Ready. Resume saves the choice when storage is available. See the
[mobile control checks](mobile-controls.md) for coverage and limitations.

## Weapon

You carry one gun, the Splitrail, which reshapes into its other modes. All modes share 30 energy.
Reloading by hand or running empty takes three seconds and refills it. The readout counts the
shots left in the active mode.

| Mode | Energy | Notes |
|---|---:|---|
| Splitrail, Normal | 1 | One fast bolt per click |
| Splitrail, High Power | 10 | Three-second charge, slower and larger bolt |
| Longrail | 3 | Twice the speed of a Normal bolt, 10x scope |
| Launcher | 15 | Slow, heavy bolts, 2x scope |

While High Power charges, the rails spread, a red-orange ball grows between them and the reticle
turns from amber to red-orange. Releasing early cancels the charge at no cost, and so do pausing
and losing focus. Damage, piercing and armor are in the
[concept](spec/concept.md#one-gun-and-its-attachments).

## Health and shield

The gun's display shows both, and so does the lens while the scope is up. Nothing else on the page
does.

- **Health:** ten cells of 10 hit points. At 30 or less they turn red and you hear yourself breathe.
- **Shield:** the wider block beside them. A full one absorbs one hit of any size and empties. It is
  ready again eight seconds after the last hit, and every hit starts the wait again.
- **At zero** the view sinks, the display goes dark, and after two seconds the level starts again
  from its beginning.

## The cable crawler

A repair machine on tracks works in the cargo hall. It leaves you alone until you enter its hall
and it sees you, and it never leaves the hall. Its lamp and its sound tell what it does:

| It | You see | You hear |
|---|---|---|
| works | A white lamp, turned down | Nothing |
| warns | It turns to you, the lamp flashes red three times and the cutter spins up | A tone with each flash |
| charges | A steady red lamp | The motor |
| recovers | The lamp droops for a second and a half | The crash |
| is dead | No light. The wreck blocks nothing | The motor dying |

It aims for the last time on the third flash and charges half a second later, in a straight line:
step aside then. Each charge that touches you does 25 damage. Losing sight of you during the warning
cancels it. The lamp is its weak spot. Normal bolts do nothing to the rest, one Longrail shot into the
lamp kills it, and so does a High Power or Launcher bolt anywhere. Heavy hits push it about.

## The music

It grows tenser while the crawler hunts you, after a hit, and as long as your shield is down or your
health is low. Out of danger it calms down in two steps of eight seconds. The island has its own.

## World

- **Cargo:** High Power vaporizes an orange box and the load on top of it.
- **Lights:** a Normal hit breaks a ceiling light. High Power removes it.
- **Doors:** three High Power bolts break a fresh door, and so do two from the Launcher. Only the
  Launcher gets through a reinforced one.
- **Freight terminal:** past the cargo bay, the main route crosses the cargo hall to the vault.
  The maintenance route climbs to a tunnel above it and comes back down before the vault, out of
  the crawler's sight.
- **The airlock:** the lift at the end of the vault leads into a small room. It shuts behind you for
  good. The door ahead takes no damage and has [a lock](#the-lock).
- **The island:** behind that door lies a jungle. You can walk to every beach and up the hills,
  but not up steep rock or into water deeper than your waist. Trunks and rocks stop you, and leaves do not. Nothing lives there yet. Add `?seed=7` to the
  address for another island, with any number up to 4294967295.
- **Speed boost:** 50% faster for 20 seconds. It stands in a hidden store off the tunnel.
- **Health:** the blue cross at the end of the maintenance route restores 50 hit points, once. It
  stays where it is while you are at full health.

## The lock

The lock is a net of nodes. Start at OUT on the left and take the CORE on the right.

- **Take a node** that is linked to one of yours: tap it, or go there with the movement keys and
  press E or fire. You take one at a time, and a higher number takes longer.
- **Each try may set off a trace.** The line at the top shows the risk under the cursor, and higher
  numbers carry more. The trace starts at the core and spreads through every node. If it gets to
  OUT before you have the core, you are thrown out and find another net a moment later.
- **Hold a node** by acting on it once more: the trace takes about three times as long through it.
- **Leave** by acting on OUT. You cannot walk or shoot while you hack, and the
  weapon buttons of a touch screen are hidden.

"Opening" after that means that the island is not ready yet. It takes a few seconds from when the
door shut behind you.

## Graphics lost

"Graphics lost" means that the browser or the graphics driver stopped the game's 3D drawing. The page
loads itself again, from the start of the level, as soon as it can. If that is lost within a minute too,
the message stays until you reload. Its times say how far the start came: include them in a bug report.

## Pause menu

Pausing, leaving the page or turning a phone to portrait stops the whole game, reloads included.

- **Mute sound** silences the music and all effects.
- **Show FPS** shows frames per second, the average and worst frame time, and the GPU's time per
  frame where the browser can measure it.
- **Show HUD** hides the on-screen controls, byte counter and crosshair. Without the HUD, tap the
  top-left corner or press Esc to pause.
- **Full resolution (slower)** draws every pixel of a sharp screen, such as a phone's. Without it the
  picture has at most twice the CSS pixel size and the browser enlarges it. It is listed only where it
  makes a difference.
- **Reflections (slower)** mirrors the room you are in, in its metal, your gun and a damp deck. The game
  may stop for a moment when you first turn it on.
- **Textures (reloads)** picks the sharpness: 256 starts fastest, 512 is the default and 1024 is
  sharper. 2048 is listed on devices with 8 GB of memory and ETC2 or BC textures; elsewhere
  **About** says what is missing. Play starts with 256² textures, and the sharper ones replace them
  when they are ready.
- **About** shows the page size and how long the start took. Compare **Ready** across reloads.
  **Generation** covers materials, geometry, lighting and the pictures of them on the loading screen,
  and **Wait** the time before the first frame of the game. **Frame submitted** is when that frame was
  sent to the GPU, which may finish it later, and **Playable** when the controls went on. See [startup measurements](adr/0041-startup.md).
