export const tracks = {
  standard: [0,16, 4,9, 8,4, 12,1, 16,0],
  charged: [0,64, 4,36, 8,16, 12,4, 16,0],
  spread: [0,0, 4,2, 12,14, 16,16],
  sniper: [0,40, 2,34, 5,16, 10,4, 16,0],
};

// Impact capabilities of an uncharged shot, weakest first. A target in
// src/lib.rs states the capability it resists: a heavy hit breaches a
// reinforced door that a charged bolt cannot.
export const impacts = ['standard', 'heavy'];

// Duration, start/end Hz, attack/release ms, gain and noise mix.
export const cues = {
  shot: [180, 360., 68., 6., 174., 0.21, 0.19],
  charge: [3000, 68., 305., 2400., 100., 0.09, 0.],
  charged: [540, 225., 40., 9., 531., 0.27, 0.32],
  open: [670, 48., 113., 85., 160., 0.15, 0.48],
  close: [670, 98., 38., 60., 110., 0.16, 0.56],
  sniper: [420, 610., 46., 2., 416., 0.3, 0.42],
  launch: [760, 150., 30., 4., 740., 0.34, 0.6],
};
