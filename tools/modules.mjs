// The optional modules in src/modules/ (ADR-0111, ADR-0114), each with the modules it needs.
// A page names the ones it wants in tools/build.mjs and gets these with them. Every module may
// also use src/core/. test/boundary.test.mjs holds each module to its line here.
export const NEEDS = {
  collision: [],
  movement: ['collision'],
  environment: [],
  materials: [],
  lighting: ['environment'],
  shadows: ['lighting'],
  targets: [],
  post: ['lighting', 'targets'],
  input: [],
  animation: ['collision', 'movement'],
  level: ['collision', 'movement', 'environment', 'materials', 'lighting', 'animation'],
  audio: [],
};

// The modules `names` and all that they need, each after what it needs. Throws at a name
// that is no module and at modules that need each other.
export function withNeeds(names, needs = NEEDS) {
  const found = new Set();
  const visit = (name, path) => {
    if (path.includes(name)) throw Error(`Modules need each other: ${[...path.slice(path.indexOf(name)), name].join(' -> ')}`);
    if (!Object.hasOwn(needs, name)) throw Error(`No module is named ${name}${path.length ? `, which ${path.at(-1)} needs` : ''}`);
    if (found.has(name)) return;
    for (const other of needs[name]) visit(other, [...path, name]);
    found.add(name);
  };
  for (const name of names) visit(name, []);
  return [...found];
}
