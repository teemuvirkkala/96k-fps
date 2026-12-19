// Convert the launch camera in place to the ray used by both advance and draw.
// The overlay measures 600 units along the short edge with Y pointing down.
export function launchRay(f, muzzle, range, eye) {
  const axis = i => muzzle[i] / (300 * 1.43 * Math.hypot(f[i], f[i+4], f[i+8]));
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
