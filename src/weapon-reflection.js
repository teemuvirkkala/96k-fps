// Extract horizontal camera forward from the fourth row of the column-major
// view-projection matrix. Its length includes pitch, so discard that here.
export function corridorForward(frame, out = [0, -1]) {
  const x = frame[12], z = frame[14], length = Math.hypot(x, z);
  out[0] = length ? x / length : 0;
  out[1] = length ? z / length : -1;
  return out;
}

// Weapon space is X-forward/Y-up/Z-right. The corridor is world X/Y-up/Z.
export function corridorVector([x, y, z], [fx, fz]) {
  return [fx * x - fz * z, y, fz * x + fx * z];
}
