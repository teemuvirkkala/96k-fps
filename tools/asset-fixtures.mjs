// Each stage applies its edits to the preceding stage. Match exactly once.
const theme = 'assets/maps/themes/echo-corridor.json';
const east = `{"op":"prefab","id":"vent-5","anchor":[1,0,-1],"at":[100,-410,0],"turn":2},
    `;
const west = `{"op":"prefab","id":"vent-3","anchor":[-1,0,-1],"at":[-100,390,0]},
    `;
const next = '{"op":"prefab","id":"rack-pipes"';
const vent = (side, y, fins) => [theme, next, `{"op":"prefab","id":"vent-${fins}","anchor":[${side},0,-1],"at":[${side * 100},${y},0],"turn":${1 + side}},
    ` + next];
const stripes = (material, normal, kx) => [`assets/materials/${material}.json`, normal,
  `{"id":"stripes","op":"stripe","kx":${kx},"ky":0},
  {"op":"paint","in":"stripes","mask":"stripes","from":[20,54,60],"to":[34,132,140]},
  ` + normal];

export const fixtures = {
  'wall-panel': {
    generator: 'Panels are boxes of a map fixture, so they need no code of their own.',
    baseline: [[theme, east, ''], [theme, west, '']],
    reachable: [vent(1, -410, 3)],
    first: [vent(-1, 390, 5)],
    variant: [vent(1, 190, 3)],
    repeat: [vent(-1, -210, 5)],
  },
  'striped-metal': {
    generator: 'Material interpreter already reachable. Existing cargo and pipe slots retain their base coats.',
    baseline: [],
    reachable: [],
    first: [stripes('cargo-container', '{"op":"normal","in":"height","strength":30}', 8)],
    variant: [stripes('pipe', '{"op":"normal","in":"joints","strength":10}', 12)],
    repeat: [['assets/maps/fixtures/pipe-bracket.json', '"material":"trim"', '"material":"pipe"']],
  },
};
