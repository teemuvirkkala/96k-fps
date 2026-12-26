// World units are metres. Only the charged plasma expands after launch.
// Uncharged bolts keep the firing mode's caliber.
export function boltRadius(power, distance, caliber = .00762) {
  return power ? .52 * Math.min(1, (distance + .4) / 2) : caliber / 2;
}

// Target IDs 0/1 drive normal/charged kick, 2 drives the shader rail groups,
// 3 the Longrail's kick. A weapon in src/applications/game/weapons.js names its kick row.
// Alternating time and displacement in sixteenths, linearly interpolated.
import {tracks as namedTracks} from './weapon-data.js';
const tracks = typeof BUNDLED === 'undefined' ? Object.values(namedTracks) : RECOIL_TRACKS;

function sample(id, phase) {
  const keys = tracks[id], t = 16 * Math.max(0, phase);
  for (let i = 2; i < keys.length; i += 2) {
    if (t <= keys[i]) {
      const f = (t - keys[i-2]) / (keys[i] - keys[i-2]);
      return (keys[i-1] + f * (keys[i+1] - keys[i-1])) / 16;
    }
  }
  return keys[keys.length-1] / 16;
}

// kick is the weapon's [track, milliseconds] for an uncharged shot.
export function recoilAt(elapsed, power, reduced, [track, ms] = [0, 120]) {
  return reduced ? 0 : power ? sample(1, elapsed / 280) : sample(track, elapsed / ms);
}

export function spreadAt(charge) {
  return sample(2, charge);
}

// Convert the launch camera in place to the ray used by both advance and draw.
// The overlay measures 600 units along the short edge with Y pointing down.
/* global FOCAL */
export function launchRay(f, muzzle, range, eye) {
  const axis = i => muzzle[i] / (300 * FOCAL * Math.hypot(f[i], f[i+4], f[i+8]));
  const right = axis(0), up = -axis(1);
  // Pull the barrel back for targets closer than the normal muzzle depth.
  const depth = Math.min(.4, range / 2);
  const direction = [0,1,2].map(j => {
    const k = j * 4, forward = f[k+3];
    const offset = depth * (forward + right * f[k] + up * f[k+1]);
    f[eye+j] += offset;
    return range * forward - offset;
  });
  const length = Math.hypot(...direction);
  for (let j = 0; j < 3; j++) f[j*4+3] = direction[j] / length;

  // Project the transverse rows perpendicular to flight so that every
  // point along the bolt has x=y=0 in the triangle intersection test.
  const dot = (i,x,y,z) => f[i]*x + f[i+4]*y + f[i+8]*z;
  for (const i of [0,1,3]) {
    if (i != 3) {
      const along = dot(i,f[3],f[7],f[11]);
      for (let k = 0; k < 12; k += 4) f[k+i] -= along * f[k+3];
    }
    f[12+i] = -dot(i,f[eye],f[eye+1],f[eye+2]);
  }
}
