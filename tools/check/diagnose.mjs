// Turns what a compiler says about a recipe into data with a code and a JSON Pointer,
// for check_recipes. A compiler names a mistake as {file, message}: the file, and the
// field in it if it says one, as in `assets/maps/level.json: rooms[2].at`.
import {pathOf} from '../changes.mjs';

const isObject = v => v !== null && typeof v === 'object';
const keysOf = field => (field.match(/[^.[\]\s]+/g) ?? []).map(key => /^\d+$/.test(key) ? +key : key);

// Follows a field into a document as far as it goes. The first name may be the ID of
// an entry of a list there, as in `huasai.height`. Returns the keys, the first missing
// one last, and the value.
function follow(document, keys) {
  const found = [];
  let at = document;
  for (const [i, key] of keys.entries()) {
    if (!isObject(at)) break;
    if (Object.hasOwn(at, key)) {
      found.push(key);
      at = at[key];
      continue;
    }
    const [name, list] = i ? [] : Object.entries(at).find(([, value]) => Array.isArray(value) && value.some(entry => entry?.id === key)) ?? [];
    if (!list) return {keys: [...found, key], missing: true};
    const place = list.findIndex(entry => entry?.id === key);
    found.push(name, place);
    at = list[place];
  }
  return {keys: found, value: at};
}

// What a message means. The first that fits counts.
const CODES = [
  ['bad_json', /\bJSON\b|\bline \d+/],
  ['missing_document', /^cannot read|^missing file|\.json: does not exist|^does not exist$/],
  ['missing_field', /^missing field|\bis missing\b|^has no normal/],
  ['unknown_field', /^unknown field|: unknown field|\bis unknown$/],
  ['unknown_reference', /\bunknown\b|which no row makes|does not exist before|is not listed|lists no|matches no|\bdefines\b/],
  ['over_limit', /\bexceeds?\b|the limit is|\bat most\b|more than|needs more|has room|the runtime has|too many/],
  ['invalid_value', /\bis outside\b|\bmust\b|^expected|^Invalid |is not one of|is not an ID|is not a multiple/],
];

// What the message says the value should have been.
const EXPECTED = [/must be (?:one of )?(.+)$/s, /^expected (.+?)(?:, found .*)?$/s, /is outside (-?[\d.]+)\.\.=(-?[\d.]+(?: \w+)?)/, /unknown [\w ]+ (?:`[^`]*`|"[^"]*")(?:, must be one of|:) (.+)$/s];
const LONG = 300;

// mistakes: {file, message}. tree: the recipes that the compiler read. Returns {code,
// path, message} each, with `via`, the places that lead to the file, and what was
// expected and is there, if known. The same mistake in several maps comes once.
export function diagnose(mistakes, tree) {
  const seen = new Set();
  return mistakes.flatMap(({file, message}) => {
    const steps = file.split(' → ').map(step => {
      const [, path, field = ''] = /^assets\/(.+?)\.json(?:: (.*))?$/s.exec(step) ?? [];
      if (path === undefined) return {};
      let document;
      try { document = tree.read(path); } catch { return {path: '/' + path}; }
      const {keys, missing, value} = follow(document, keysOf(field));
      return {path: '/' + path + pathOf(...keys), missing, value: keys.length ? value : undefined};
    });
    const {path, missing, value} = steps.at(-1), via = steps.slice(0, -1).flatMap(({path}) => path ?? []);
    const same = path + '\0' + message;
    if (seen.has(same)) return [];
    seen.add(same);
    let code = CODES.find(([, fits]) => fits.test(message))?.[0] ?? 'invalid_recipe';
    // The weapons' compiler says only which field is wrong.
    if (code === 'invalid_value' && missing) code = 'missing_field';
    const expected = EXPECTED.map(fits => fits.exec(message)).find(Boolean)?.slice(1).filter(Boolean).join(' to '), text = JSON.stringify(value);
    return [{code, ...path && {path}, message: `${file}: ${message}`, ...expected && expected.length <= LONG && {expected}, ...text !== undefined && text.length <= LONG && {actual: value}, ...via.length && {via}}];
  });
}

// Adds `index` where a mistake is at a place that a change made, or within or around it.
// Of several, the last one counts. Without one, it is a change to what leads there, such as
// an argument of a template. touched: from tryRecipes().
export const withIndex = (diagnostics, touched) => diagnostics.map(one => {
  const near = (a, b) => a === b || a.startsWith(b + '/');
  const changeAt = path => touched.findLast(({id, keys}) => {
    const at = '/' + id + pathOf(...keys);
    // A mistake of a whole document is not one of a change somewhere in it.
    return near(path, at) || path !== '/' + id && near(at, path);
  });
  const change = one.path && [one.path, ...(one.via ?? []).toReversed()].map(changeAt).find(Boolean);
  return change ? {code: one.code, index: change.index, ...one} : one;
});

// A mistake from the first words of an error: `assets/<path>.json: <field> <message>`.
export function fromText(text, split) {
  const [, file, rest] = /^(assets\/.+?\.json): (.*)$/s.exec(text) ?? [];
  if (!file) return {file: '', message: text};
  const [field, message] = split(rest);
  return {file: field ? `${file}: ${field}` : file, message};
}
