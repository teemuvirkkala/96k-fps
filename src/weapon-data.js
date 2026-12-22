export const tracks = {
  standard: [0,16, 4,9, 8,4, 12,1, 16,0],
  charged: [0,64, 4,36, 8,16, 12,4, 16,0],
  spread: [0,0, 4,2, 12,14, 16,16],
  sniper: [0,40, 2,34, 5,16, 10,4, 16,0],
};

// Accessories a mode may list, in bit order. Rust reports which ones the
// active mode allows; src/input.js offers only those (0 light, 1 scope).
export const accessories = ['flashlight', 'scope'];

// Duration, start/end Hz, attack/release ms, gain and noise mix.
export const cues = {
  shot: [180, 360., 68., 6., 174., 0.21, 0.19],
  charge: [3000, 68., 305., 2400., 100., 0.09, 0.],
  charged: [540, 225., 40., 9., 531., 0.27, 0.32],
  open: [670, 48., 113., 85., 160., 0.15, 0.48],
  close: [670, 98., 38., 60., 110., 0.16, 0.56],
  sniper: [420, 610., 46., 2., 416., 0.3, 0.42],
  launch: [760, 150., 30., 4., 740., 0.34, 0.6],
  // The suit's events, in the bit order of SHIELD_BROKEN and on (src/layout.rs).
  crack: [260, 1900., 140., 1., 255., 0.34, 0.75],
  hum: [900, 90., 270., 500., 380., 0.2, 0.05],
  impact: [320, 120., 32., 3., 315., 0.42, 0.35],
  restore: [380, 320., 760., 40., 300., 0.17, 0.],
  // Loops while health is low.
  breath: [2800, 150., 90., 1100., 1600., 0.13, 1.],
  // The crawler's events, in the bit order of CRAWLER_WARNS and on.
  warning: [380, 560., 820., 30., 300., 0.3, 0.05],
  rush: [1300, 70., 210., 160., 500., 0.34, 0.5],
  crash: [430, 95., 26., 2., 420., 0.42, 0.7],
  wreck: [1500, 420., 34., 4., 1450., 0.28, 0.35],
};
