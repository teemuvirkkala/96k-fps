export const tracks = {
  standard: [0,16, 4,9, 8,4, 12,1, 16,0],
  charged: [0,64, 4,36, 8,16, 12,4, 16,0],
  spread: [0,0, 4,2, 12,14, 16,16],
  sniper: [0,40, 2,34, 5,16, 10,4, 16,0],
};

// Accessories a mode may list, in bit order. Rust reports which ones the
// active mode allows; src/applications/game/input.js offers only those (0 light, 1 scope).
export const accessories = ['flashlight', 'scope'];
