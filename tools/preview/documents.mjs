// The arguments that name recipes, for every kind of preview.

// One value or a list of them, from two arguments of which a call has one.
export function listOf(one, many, name) {
  if (one !== undefined && many) throw new Error(`${name}s: not together with ${name}`);
  if (many && !many.length) throw new Error(`${name}s: must have at least one`);
  return many ? [...new Set(many)] : [one];
}

export function needsChanges({source, changes = []}) {
  if (!changes.length && !Object.keys(source ?? {}).length) throw new Error('before: needs changes or source');
}

const ID = /^[a-z][a-z0-9_-]{0,31}$/;

// Refuses an ID that a new recipe cannot have, or that no file of the tree has.
export function checkId(kind, id, known, isNew) {
  if (isNew ? !ID.test(id) : !known.includes(id))
    throw new Error(isNew ? `${kind}: ${JSON.stringify(id)} is not an ID` : `${kind}: unknown ${JSON.stringify(id)}, must be one of ${known.join(', ')}`);
}

// The ids of a kind that has all its recipes in one folder.
export const idsOf = (tree, kind) => tree.paths(kind).map(path => path.slice(kind.length + 1));

// Whole recipes that stand in for files or are new, by kind and ID, as a call gives them
// in place of changes.
export function standIns(trees, recipes, changes = []) {
  const documents = Object.fromEntries(Object.entries(recipes).filter(([, document]) => document));
  if (!Object.keys(documents).length) return trees;
  if (changes.length) throw new Error('changes: not together with source or meshes. Put the whole document in changes: {"op":"add","path":"/<kind>/<id>","value":{...}}');
  return {...trees, tried: trees.tried.with(documents)};
}
