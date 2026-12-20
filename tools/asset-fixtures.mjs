// Each stage applies its edits to the preceding stage. Match exactly once.
const original = `panels: vec![
                Panel {
                    side: 1,
                    z: 1600,
                    fins: 5,
                },
                Panel {
                    side: -1,
                    z: 800,
                    fins: 3,
                },
            ],`;
const empty = 'panels: vec![/* benchmark */';
const panel = (side, z, fins) => ['rooms.rs', empty,
  empty + ' Panel { side: ' + side + ', z: ' + z + ', fins: ' + fins + ' },'];
const finish = (end, program) => ['src/materials.rs', end, program + '\n  ' + end];
const cube = 'cube(3, [200, 0, 500], 120, None)';

export const fixtures = {
  'wall-panel': {
    generator: 'Bare frame keeps the prefab reachable. First fins may retain additional code.',
    baseline: [['rooms.rs', original, empty + '],']],
    reachable: [panel(1, 1600, 0)],
    first: [panel(-1, 800, 6)],
    variant: [panel(1, 1000, 4)],
    repeat: [panel(-1, 1200, 6)],
  },
  'striped-metal': {
    generator: 'Material interpreter already reachable. Existing cargo and pipe slots retain their base coats.',
    baseline: [],
    reachable: [],
    first: [finish('NORMAL, 4, 30, END,',
      'STRIPE, 0, 8, 0, PAINT, 0, 0, 20, 54, 60, 34, 132, 140,')],
    variant: [finish('NORMAL, 1, 10, END,',
      'STRIPE, 0, 12, 0, PAINT, 0, 0, 20, 54, 60, 34, 132, 140,')],
    repeat: [['rooms.rs', cube, 'Cargo { material: 3, ..' + cube + ' }']],
  },
};
