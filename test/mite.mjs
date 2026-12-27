// A kind of enemy that no level has, for tests: every operator, motion and
// option of assets/enemies/README.md that the crawler does without.
const pose = (lamp, blade, glow, red) => ({lamp, arm: 0, blade, glow, red});
export const MITE = {
  version: 1, id: 'mite', size: [40, 60, 40], hp: 20, armor: 0,
  sensor: {at: [0, 28, 30], size: [20, 10, 12], armor: 0},
  warning: {pulses: 2, every: 400}, attack: {damage: 10, speed: 500, reach: 500}, recover: 1000, forget: 2000,
  body: {grip: 2400, turn: 360, bounce: 50, scrape: 20, push: 60},
  parts: [
    {id: 'body', moves: 'fixed', detail: {source: 'room-detail', strength: 0}},
    {id: 'eye', moves: 'lamp', at: [0, 25, 30], detail: {source: 'room-detail', strength: 35}},
    {id: 'rotor', moves: 'spin', on: 'eye', at: [0, 0, 10]},
  ],
  shapes: [
    {op: 'hull', part: 'rotor', material: 'dark-metal', repeat: 4, bottom: [-1, 1, -2.5, 2.5, 5], top: [-1, 1, -2.5, 2.5, 25]},
    {op: 'hull', part: 'body', material: 'pipe', mirror: true, bottom: [10, 20, -30, 30, 0], top: [10, 15, -20, 20, 10]},
    {op: 'drum', part: 'body', material: 'cargo-container', across: [-10, 10], at: [0, 20], radius: 10},
    {op: 'hull', part: 'eye', material: 'lens', bottom: [-10, 10, -5, 5, 0], top: [-10, 10, -5, 5, 10]},
  ],
  poses: {repair: pose(20, 60, 75, 0), search: pose(0, 60, 50, 0), warning: pose(10, 300, 25, 100),
    charge: pose(0, 600, 100, 100), recover: pose(-20, 0, 20, 0), dead: pose(-45, 0, 0, 0)},
};
