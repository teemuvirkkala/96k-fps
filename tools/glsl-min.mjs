// A GLSL ES 3.00 minifier (ADR-0065). Standalone: it knows nothing about this
// game, has no dependencies, and any project may copy it.
//
//   minify({'a.vert': source, 'a.frag': source}) -> the same keys, minified
//
// Each source is parsed into a tree, simplified, and printed. Arithmetic is
// never reordered or regrouped, so the GPU computes the same values:
//   - uniforms, ins, outs and macros keep their names; everything else is renamed
//   - a uniform block stays whole if any of its members is used
//   - unused functions, variables and uniforms go, and so do branches on
//     literal true or false
//   - literals are respelled, and folded only where the result is exact
//   - neighbouring declarations of one type merge; spare braces and parentheses go
//   - .rgba and .stpq become .xyzw
// parse and print are exported for tools that rewrite shaders (glsl-half.mjs).
// Syntax it does not know is an error, never a guess: structs, blocks with an
// instance name, switch, conditional compilation and function-like macros.

const TYPE = /^(?:void|bool|int|uint|float|[biu]?vec[234]|mat[234](?:x[234])?|[iu]?sampler(?:2D|3D|Cube|2DArray)|sampler(?:2D|Cube|2DArray)Shadow)$/;
const QUALIFIER = /^(?:const|uniform|in|out|inout|flat|smooth|centroid|invariant|highp|mediump|lowp|layout)$/;
const UNSUPPORTED = /^(?:struct|switch|case|default)$/;
// Words that can never name a variable. Short ones matter; the rest are longer
// than any generated name.
const RESERVED = new Set(['if', 'do', 'in']);
// Built-in functions that write to an argument.
const WRITES = /^(?:modf|frexp|uaddCarry|usubBorrow|umulExtended|imulExtended)$/;
const FLOATS = /^(?:float|vec[234]|mat[234](?:x[234])?)$/;

const BINARY = [['||'], ['^^'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='],
  ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const PRECEDENCE = new Map(BINARY.flatMap((ops, i) => ops.map((op) => [op, i + 3])));
const COMMA = 0, ASSIGN = 1, TERNARY = 2, UNARY = 14, POSTFIX = 15, ATOM = 16;

const TOKEN = /\s+|\/\/.*|\/\*[^]*?\*\/|(0[xX][\da-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?[fF]?|\d+[eE][-+]?\d+[fF]?|\d+[uU]?)|([A-Za-z_]\w*)|(<<=|>>=|\+\+|--|&&|\|\||\^\^|<<|>>|[-+*\/%&|^<>=!]=|[-+*\/%&|^<>=!~?:;,.(){}\[\]])/y;

function tokenize(text) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const start = TOKEN.lastIndex, m = TOKEN.exec(text);
    if (!m) throw new Error('unexpected "' + text.slice(start, start + 20) + '"');
    const kind = m[1] ? 'number' : m[2] ? 'word' : m[3] ? 'op' : null;
    // "1.x" and "2abc" would otherwise split into two tokens.
    if (kind == 'number' && /\w/.test(text[TOKEN.lastIndex] ?? '')) throw new Error('bad number near "' + text.slice(start, start + 20) + '"');
    if (kind) tokens.push({kind, text: m[0]});
  }
  return tokens;
}

// Directives stay as they are, so they must come first: moving one past code
// could change what it applies to.
export function splitDirectives(source) {
  const lines = source.replace(/\r\n?/g, '\n').replace(/\/\*[^]*?\*\//g, (c) => ' ' + c.replace(/[^\n]/g, ''))
      .replace(/\/\/.*/g, '').split('\n').map((l) => l.trim());
  const directives = [], body = [], macros = new Set();
  for (const line of lines) {
    if (line[0] != '#') {
      if (line) body.push(line);
      continue;
    }
    if (body.length) throw new Error('directive after code: ' + line);
    const define = /^#\s*define\s+(\w+)(\(?)\s*(.*)$/.exec(line);
    if (define) {
      const [, name, call, value] = define;
      if (call) throw new Error('function-like macro ' + name);
      // Parentheses around a use may be dropped, so the value must hold together.
      if (tokenize(value).length != 1) throw new Error(`macro ${name} must be a single token`);
      macros.add(name);
      // A name inside the value is used wherever the macro is: never rename it.
      if (/^[A-Za-z_]/.test(value)) macros.add(value);
      directives.push(`#define ${name} ${value}`);
    } else if (/^#\s*(version|extension|pragma)\b/.test(line)) directives.push(line.replace(/\s+/g, ' '));
    else throw new Error('unsupported directive: ' + line);
  }
  return {directives, macros, body: body.join('\n')};
}

// --- Parser: tokens to a tree whose names are symbols -----------------------

// A symbol is one variable, or one function with all its overloads.
class Scope {
  constructor(parent) {
    this.parent = parent;
    this.names = new Map();
    this.symbols = [];
  }
  find(name) {
    return this.names.get(name) ?? this.parent?.find(name);
  }
}

export function parse(body, macros) {
  const tokens = tokenize(body);
  let at = 0, scope = new Scope(null), inside = '';
  const nth = new Map();
  const root = scope;
  const peek = (n = 0) => tokens[at + n]?.text;
  const fail = (what) => {
    throw new Error(`${what} near "${tokens.slice(Math.max(0, at - 6), at + 6).map((t) => t.text).join(' ')}"`);
  };
  const next = () => tokens[at++]?.text ?? fail('unexpected end');
  const accept = (text) => peek() === text && !!++at;
  const expect = (text) => accept(text) || fail(`expected "${text}"`);
  const inScope = (fn) => {
    const outer = scope;
    scope = new Scope(outer);
    try { return fn(); } finally { scope = outer; }
  };

  function declare(name, fixed) {
    if (!/^[A-Za-z_]\w*$/.test(name) || TYPE.test(name) || QUALIFIER.test(name)) fail(`bad name "${name}"`);
    if (macros.has(name)) fixed = true;
    let symbol = scope.names.get(name);
    if (symbol) fail(`"${name}" declared twice`);
    // The path tells the same variable in the same function of two shaders.
    const path = inside + '/' + name, count = nth.get(path) ?? 0;
    nth.set(path, count + 1);
    symbol = {name, fixed, scope, path: path + '/' + count};
    scope.names.set(name, symbol);
    scope.symbols.push(symbol);
    return symbol;
  }

  function primary() {
    const token = tokens[at] ?? fail('unexpected end');
    if (accept('(')) {
      const e = expression();
      expect(')');
      return e;
    }
    at++;
    if (token.kind == 'number') return {k: 'number', text: token.text};
    if (token.kind != 'word' || QUALIFIER.test(token.text) || UNSUPPORTED.test(token.text)) {
      at--;
      fail('expected an expression');
    }
    const {text} = token;
    if (text == 'true' || text == 'false') return {k: 'bool', value: text == 'true'};
    let callee = scope.find(text);
    if (TYPE.test(text)) {
      callee = text;
      while (accept('[')) {
        callee += '[' + (peek() == ']' ? '' : next()) + ']';
        expect(']');
      }
      if (peek() != '(') fail('expected a constructor');
    }
    if (accept('(')) {
      const args = [];
      if (peek() == 'void' && peek(1) == ')') at++;
      if (!accept(')')) {
        do args.push(assignment()); while (accept(','));
        expect(')');
      }
      return {k: 'call', callee: callee ?? text, args};
    }
    // Not declared here: a macro or a gl_ variable.
    if (!callee && !macros.has(text) && !text.startsWith('gl_')) fail(`unknown name "${text}"`);
    return {k: 'name', symbol: callee ?? text};
  }

  function postfix() {
    let e = primary();
    for (;;) {
      if (accept('[')) {
        e = {k: 'index', object: e, index: expression()};
        expect(']');
      } else if (accept('.')) {
        const field = next();
        if (field == 'length') {
          expect('(');
          expect(')');
          e = {k: 'field', object: e, field: 'length()'};
        } else {
          const set = ['xyzw', 'rgba', 'stpq'].find((s) => [...field].every((c) => s.includes(c)));
          if (!set || field.length > 4) fail(`unknown field "${field}"`);
          e = {k: 'field', object: e, field: [...field].map((c) => 'xyzw'[set.indexOf(c)]).join('')};
        }
      } else if (peek() == '++' || peek() == '--') e = {k: 'post', op: next(), value: e};
      else return e;
    }
  }

  function unary() {
    if (['+', '-', '!', '~', '++', '--'].includes(peek())) return {k: 'unary', op: next(), value: unary()};
    return postfix();
  }

  function binary(level) {
    if (level == BINARY.length) return unary();
    let e = binary(level + 1);
    while (BINARY[level].includes(peek())) e = {k: 'binary', op: next(), left: e, right: binary(level + 1)};
    return e;
  }

  function assignment() {
    const left = binary(0);
    if (accept('?')) {
      const yes = expression();
      expect(':');
      return {k: 'ternary', test: left, yes, no: assignment()};
    }
    if (/^(?:<<|>>|[-+*\/%&|^])?=$/.test(peek() ?? '')) return {k: 'assign', op: next(), left, right: assignment()};
    return left;
  }

  function expression() {
    let e = assignment();
    while (accept(',')) e = {k: 'comma', left: e, right: assignment()};
    return e;
  }

  // Qualifiers and a type, or null with nothing consumed.
  function typed() {
    const start = at, qualifiers = [];
    while (QUALIFIER.test(peek() ?? '')) {
      let q = next();
      if (q == 'layout') {
        expect('(');
        while (peek() != ')') q += (q == 'layout' ? '(' : '') + next();
        expect(')');
        q += ')';
      }
      qualifiers.push(q);
    }
    if (UNSUPPORTED.test(peek() ?? '')) fail(`unsupported "${peek()}"`);
    // A type followed by "(" is a constructor.
    let end = 1;
    while (peek(end) == '[') {
      while (peek(end) && peek(end) != ']') end++;
      end++;
    }
    if (!TYPE.test(peek() ?? '') || peek(end) == '(') {
      if (qualifiers.length) fail('expected a type');
      at = start;
      return null;
    }
    const type = next();
    return {qualifiers, type, dims: dimensions()};
  }

  function dimensions() {
    const dims = [];
    while (accept('[')) {
      dims.push(peek() == ']' ? null : expression());
      expect(']');
    }
    return dims;
  }

  function declaration(head, fixed = head.qualifiers.some((q) => /^(?:uniform|in|out)$/.test(q))) {
    const list = [];
    if (peek() == '{') fail('unsupported block');
    do {
      const name = next(), dims = dimensions();
      // The initializer cannot see the new name.
      const init = accept('=') ? assignment() : null;
      list.push({symbol: declare(name, fixed), dims, init});
    } while (accept(','));
    expect(';');
    return {k: 'declare', ...head, list};
  }

  function block() {
    const body = [];
    expect('{');
    while (!accept('}')) body.push(statement());
    return {k: 'block', body, scope};
  }

  // The body of a loop or branch. `shared`: a loop's variable and its body
  // may not reuse a name, so they are one scope.
  const nested = (shared) => shared && peek() == '{' ? block() : inScope(statement);

  function statement() {
    if (peek() == '{') return inScope(block);
    if (accept(';')) return {k: 'block', body: [], scope};
    if (accept('if')) {
      expect('(');
      const test = expression();
      expect(')');
      const yes = nested();
      return {k: 'if', test, yes, no: accept('else') ? nested() : null};
    }
    if (accept('for')) return inScope(() => {
      expect('(');
      const init = accept(';') ? null : simple();
      const test = accept(';') ? null : expression();
      if (test) expect(';');
      const step = peek() == ')' ? null : expression();
      expect(')');
      return {k: 'for', init, test, step, body: nested(true)};
    });
    if (accept('while')) {
      expect('(');
      const test = expression();
      expect(')');
      return {k: 'for', init: null, test, step: null, body: nested()};
    }
    if (accept('do')) {
      const body = nested();
      expect('while');
      expect('(');
      const test = expression();
      expect(')');
      expect(';');
      return {k: 'do', test, body};
    }
    if (accept('return')) {
      const value = peek() == ';' ? null : expression();
      expect(';');
      return {k: 'return', value};
    }
    for (const word of ['break', 'continue', 'discard']) {
      if (accept(word)) {
        expect(';');
        return {k: 'jump', word};
      }
    }
    return simple();
  }

  function simple() {
    const head = typed();
    if (head) return declaration(head);
    const value = expression();
    expect(';');
    return {k: 'expression', value};
  }

  // layout(std140) uniform Name {members}; whose members are globals.
  function uniformBlock() {
    let n = 0;
    if (peek() == 'layout') while (tokens[at + n] && peek(n++) != ')');
    if (peek(n) != 'uniform' || peek(n + 2) != '{') return null;
    const text = tokens.slice(at, at + n + 2).map((t) => t.text), members = [];
    at += n + 3;
    while (!accept('}')) {
      const head = typed() ?? fail('expected a member');
      members.push(declaration(head, true));
    }
    expect(';');
    return {k: 'uniforms', text, members};
  }

  function external() {
    if (accept('precision')) {
      const text = `precision ${next()} ${next()}`;
      expect(';');
      return {k: 'precision', text};
    }
    // A built-in keeps its name, so the statement passes through like precision.
    if (peek() == 'invariant' && peek(1)?.startsWith('gl_')) {
      const text = `${next()} ${next()}`;
      expect(';');
      return {k: 'precision', text};
    }
    const uniforms = uniformBlock();
    if (uniforms) return uniforms;
    const head = typed() ?? fail('expected a declaration');
    if (peek(1) != '(') return declaration(head);
    const name = next();
    let symbol = scope.names.get(name);
    if (symbol && !symbol.function) fail(`"${name}" declared twice`);
    symbol ??= Object.assign(declare(name, name == 'main'), {function: true});
    expect('(');
    inside = name;
    return inScope(() => {
      const params = [];
      if (peek() == 'void' && peek(1) == ')') at++;
      if (!accept(')')) {
        do {
          const type = typed() ?? fail('expected a parameter');
          const named = peek() != ',' && peek() != ')';
          params.push({...type, symbol: named ? declare(next()) : null, after: dimensions()});
        } while (accept(','));
        expect(')');
      }
      // Parameters and the function's body are one scope.
      const body = accept(';') ? null : block();
      inside = '';
      return {k: 'function', ...head, symbol, params, body};
    });
  }

  const program = [];
  while (at < tokens.length) program.push(external());
  return {program, root};
}

// --- Simplification ---------------------------------------------------------

// Replaces every expression under a node, innermost first.
function mapExpressions(node, fn) {
  if (!node) return node;
  const visit = (e) => {
    if (!e) return e;
    for (const key of ['object', 'index', 'value', 'left', 'right', 'test', 'yes', 'no']) {
      if (e[key] && typeof e[key] == 'object') e[key] = visit(e[key]);
    }
    if (e.args) e.args = e.args.map(visit);
    return fn(e);
  };
  const dims = (d) => d.dims = d.dims.map(visit);
  switch (node.k) {
    case 'function':
      dims(node);
      for (const p of node.params) {
        dims(p);
        p.after = p.after.map(visit);
      }
      mapExpressions(node.body, fn);
      break;
    case 'declare':
      dims(node);
      for (const d of node.list) {
        dims(d);
        d.init = visit(d.init);
      }
      break;
    case 'block': node.body.forEach((s) => mapExpressions(s, fn)); break;
    case 'uniforms': node.members.forEach((s) => mapExpressions(s, fn)); break;
    case 'if':
      node.test = visit(node.test);
      mapExpressions(node.yes, fn);
      mapExpressions(node.no, fn);
      break;
    case 'for':
      mapExpressions(node.init, fn);
      node.test = visit(node.test);
      node.step = visit(node.step);
      mapExpressions(node.body, fn);
      break;
    case 'do':
      mapExpressions(node.body, fn);
      node.test = visit(node.test);
      break;
    case 'return': case 'expression': node.value = visit(node.value); break;
  }
  return node;
}

const isFloat = (text) => !/^0x/i.test(text) && /[.eE]/.test(text);
// The value of a literal, signed or not. Floats must be exact in 32 bits:
// folding others could round differently from the GPU's compiler.
function literal(e) {
  if (e.k == 'unary' && e.op == '-') {
    const v = literal(e.value);
    return v && {...v, value: -v.value};
  }
  // Unsigned and octal literals are left alone.
  if (e.k != 'number' || /u$/i.test(e.text) || /^0\d+$/.test(e.text)) return null;
  const float = isFloat(e.text), value = Number(e.text.replace(float ? /f$/i : '', ''));
  return !float || Math.fround(value) === value ? {float, value} : null;
}

function shortest(text) {
  if (!isFloat(text)) {
    const unsigned = /u$/i.test(text) ? 'u' : '';
    const digits = unsigned ? text.slice(0, -1) : text;
    if (/^0\d/.test(digits)) return text; // octal
    // Above the signed range only a hexadecimal int is legal.
    if (!unsigned && Number(digits) > 0x7fffffff) return text;
    const decimal = String(Number(digits));
    return (decimal.length <= digits.length ? decimal : digits) + unsigned;
  }
  const value = Number(text.replace(/f$/i, ''));
  if (value == 0) return '0.';
  // JavaScript's shortest digits that give this value, as digits x 10^exponent.
  const [, whole, part = '', power] = /^(\d)(?:\.(\d+))?e([-+]\d+)$/.exec(value.toExponential());
  const digits = whole + part, exponent = Number(power) - part.length;
  const forms = [`${digits}e${exponent}`, `${whole}.${part}e${Number(power)}`];
  if (exponent >= 0) forms.unshift(digits + '0'.repeat(exponent) + '.');
  else if (-exponent < digits.length) forms.unshift(digits.slice(0, exponent) + '.' + digits.slice(exponent));
  else forms.unshift('.' + '0'.repeat(-exponent - digits.length) + digits);
  return forms.reduce((a, b) => b.length < a.length ? b : a);
}

function number(value, float) {
  const text = float ? shortest(Math.abs(value) + '.0'.slice(0, Number.isInteger(value) ? 2 : 0)) : String(Math.abs(value));
  const e = {k: 'number', text};
  return value < 0 || Object.is(value, -0) ? {k: 'unary', op: '-', value: e} : e;
}

function fold(e) {
  if (e.k == 'number') return {...e, text: shortest(e.text)};
  // Parentheses are gone from the tree, so -(-x) is two signs in a row.
  if (e.k == 'unary' && e.op == '-' && e.value.k == 'unary' && e.value.op == '-') return e.value.value;
  if (e.k == 'unary' && e.op == '!' && e.value.k == 'bool') return {k: 'bool', value: !e.value.value};
  if (e.k == 'ternary' && e.test.k == 'bool') return e.test.value ? e.yes : e.no;
  if (e.k == 'binary') {
    // Only the left side decides: the right one is not evaluated then.
    if (e.left.k == 'bool' && e.op == '&&') return e.left.value ? e.right : e.left;
    if (e.left.k == 'bool' && e.op == '||') return e.left.value ? e.left : e.right;
    const a = literal(e.left), b = literal(e.right);
    if (a && b && a.float == b.float) {
      const v = e.op == '+' ? a.value + b.value : e.op == '-' ? a.value - b.value : e.op == '*' ? a.value * b.value : NaN;
      const back = e.op == '+' ? v - b.value == a.value && v - a.value == b.value :
        e.op == '-' ? v + b.value == a.value && a.value - v == b.value : true;
      const exact = a.float ? Math.fround(v) === v && v != 0 : Math.abs(v) <= 0x7fffffff;
      if (exact && back) return number(v, a.float);
    }
  }
  if (e.k == 'call' && typeof e.callee == 'string' && FLOATS.test(e.callee)) {
    // Float constructors convert ints, so vec3(1.) is vec3(1).
    e.args = e.args.map((arg) => {
      const v = literal(arg);
      return v?.float && Number.isInteger(v.value) && !Object.is(v.value, -0) && Math.abs(v.value) < 1e6 ? number(v.value, false) : arg;
    });
    const size = /^vec(\d)$/.exec(e.callee)?.[1];
    if (size == e.args.length && e.args.every((a) => a.k == 'number' && a.text == e.args[0].text)) e.args.length = 1;
  }
  return e;
}

// No assignment and no call that could write something.
function pure(e) {
  let ok = true;
  mapExpressions({k: 'return', value: e}, (x) => {
    if (x.k == 'assign' || x.k == 'post' || x.k == 'unary' && /\+\+|--/.test(x.op) ||
        x.k == 'call' && (typeof x.callee != 'string' || WRITES.test(x.callee))) ok = false;
    return x;
  });
  return ok;
}

const declares = (s) => s.k == 'declare';

// Splices constant branches and needless blocks into a statement list, drops
// unused variables and merges neighbouring declarations.
function tidy(list, used) {
  const out = [];
  for (let s of list) {
    s = tidyStatement(s, used);
    if (s.k == 'block' && !s.body.some(declares)) out.push(...s.body);
    else out.push(s);
  }
  return merge(out);
}

function tidyStatement(s, used) {
  const branch = (b) => b && tidyStatement(b, used);
  switch (s.k) {
    case 'block': s.body = tidy(s.body, used); break;
    case 'declare':
      s.list = s.list.filter((d) => used.has(d.symbol) || d.init && !pure(d.init));
      if (!s.list.length) return {k: 'block', body: []};
      break;
    case 'if':
      if (s.test.k == 'bool') return branch(s.test.value ? s.yes : s.no) ?? {k: 'block', body: []};
      s.yes = branch(s.yes);
      s.no = branch(s.no);
      if (s.no?.k == 'block' && !s.no.body.length) s.no = null;
      break;
    case 'for': case 'do': s.body = branch(s.body); break;
  }
  return s;
}

const sameType = (a, b) => a.type == b.type && !a.dims.length && !b.dims.length &&
  a.qualifiers.join(' ') == b.qualifiers.join(' ') && !a.qualifiers.some((q) => q.startsWith('layout'));

function merge(list) {
  const out = [];
  for (const s of list) {
    const last = out.at(-1);
    if (s.k == 'declare' && last?.k == 'declare' && sameType(s, last)) last.list.push(...s.list);
    else out.push(s);
  }
  return out;
}

// Brings uniforms, ins and outs of one type together. Their order means
// nothing, but a precision statement in between, or a size that is not a
// literal, could.
function gather(program) {
  const out = [];
  let open = [];
  for (const s of program) {
    if (s.k == 'precision') open = [];
    const movable = s.k == 'declare' && s.list.every((d) => d.symbol.fixed && !d.init && d.dims.every((n) => n?.k == 'number'));
    const first = movable && open.find((o) => sameType(o, s));
    if (first) first.list.push(...s.list);
    else {
      out.push(s);
      if (movable) open.push(s);
    }
  }
  return out;
}

function usedSymbols(program, inMacros) {
  const used = new Set(inMacros), functions = new Map();
  const collect = (node) => {
    const found = new Set();
    mapExpressions(node, (e) => {
      const s = e.k == 'name' ? e.symbol : e.k == 'call' ? e.callee : null;
      if (s && typeof s == 'object') found.add(s);
      return e;
    });
    return found;
  };
  for (const s of program) {
    if (s.k == 'function') {
      const all = functions.get(s.symbol) ?? new Set();
      collect(s).forEach((x) => all.add(x));
      functions.set(s.symbol, all);
    } else collect(s).forEach((x) => used.add(x));
  }
  // Follow the calls from main and from global initializers.
  const queue = [...used, ...[...functions.keys()].filter((f) => f.name == 'main')];
  const seen = new Set();
  for (const s of queue) {
    if (seen.has(s)) continue;
    seen.add(s);
    used.add(s);
    functions.get(s)?.forEach((x) => queue.push(x));
  }
  return used;
}

function simplify({program, root}, macros) {
  // A macro's value may name a global: its uses do not show in the tree.
  const inMacros = root.symbols.filter((s) => macros.has(s.name));
  program.forEach((s) => mapExpressions(s, fold));
  for (let before = Infinity; ;) {
    const used = usedSymbols(program, inMacros);
    if (used.size == before) break;
    before = used.size;
    program = program.filter((s) => {
      if (s.k == 'function') {
        if (!used.has(s.symbol)) return false;
        if (s.body) s.body = tidyStatement(s.body, used);
      } else if (s.k == 'declare') {
        // Ins and outs are the interface with the other stage and the page.
        s.list = s.list.filter((d) => used.has(d.symbol) || s.qualifiers.some((q) => q == 'in' || q == 'out') || d.init && !pure(d.init));
        return s.list.length;
      } else if (s.k == 'uniforms') return s.members.some((m) => m.list.some((d) => used.has(d.symbol)));
      return true;
    });
  }
  return merge(gather(program));
}

// --- Printer: the tree to strings and symbols -------------------------------

export function print(program) {
  const out = [];
  const put = (...parts) => out.push(...parts);

  function expression(e, minimum) {
    const wrap = (own, fn) => {
      if (own < minimum) put('(');
      fn();
      if (own < minimum) put(')');
    };
    const list = (args) => args.forEach((a, i) => {
      if (i) put(',');
      expression(a, ASSIGN);
    });
    switch (e.k) {
      case 'number': put(e.text); break;
      case 'bool': put(String(e.value)); break;
      case 'name': put(e.symbol); break;
      case 'call': put(e.callee, '('); list(e.args); put(')'); break;
      case 'index': expression(e.object, POSTFIX); put('['); expression(e.index, COMMA); put(']'); break;
      case 'field': expression(e.object, POSTFIX); put('.' + e.field); break;
      case 'post': wrap(POSTFIX, () => { expression(e.value, POSTFIX); put(e.op); }); break;
      case 'unary': wrap(UNARY, () => { put(e.op); expression(e.value, UNARY); }); break;
      case 'binary': {
        // Left to right, as parsed: a+(b+c) keeps its parentheses.
        const own = PRECEDENCE.get(e.op);
        wrap(own, () => { expression(e.left, own); put(e.op); expression(e.right, own + 1); });
        break;
      }
      case 'ternary': wrap(TERNARY, () => {
        expression(e.test, TERNARY + 1);
        put('?');
        expression(e.yes, ASSIGN);
        put(':');
        expression(e.no, ASSIGN);
      }); break;
      case 'assign': wrap(ASSIGN, () => { expression(e.left, UNARY); put(e.op); expression(e.right, ASSIGN); }); break;
      case 'comma': wrap(COMMA, () => { expression(e.left, COMMA); put(','); expression(e.right, ASSIGN); }); break;
      default: throw new Error('cannot print ' + e.k);
    }
  }

  const dims = (list) => list.forEach((d) => {
    put('[');
    if (d) expression(d, COMMA);
    put(']');
  });
  const type = (t) => { put(...t.qualifiers, t.type); dims(t.dims); };

  // Would an else after this statement attach to an if inside it?
  function openIf(s) {
    if (s.k == 'if') return !s.no || openIf(only(s.no));
    return s.k == 'for' && openIf(only(s.body));
  }
  const only = (s) => s.k == 'block' && s.body.length == 1 && !declares(s.body[0]) ? only(s.body[0]) : s;

  function body(s, beforeElse) {
    s = only(s);
    if (s.k == 'block' && !s.body.length) put(';');
    else if (beforeElse && openIf(s) || declares(s)) {
      put('{');
      statement(s);
      put('}');
    } else statement(s);
  }

  function statement(s) {
    switch (s.k) {
      case 'precision': put(s.text, ';'); break;
      case 'uniforms': put(...s.text, '{'); s.members.forEach(statement); put('}', ';'); break;
      case 'block': put('{'); s.body.forEach(statement); put('}'); break;
      case 'expression': expression(s.value, COMMA); put(';'); break;
      case 'jump': put(s.word, ';'); break;
      case 'return': put('return'); if (s.value) expression(s.value, COMMA); put(';'); break;
      case 'declare':
        type(s);
        s.list.forEach((d, i) => {
          if (i) put(',');
          put(d.symbol);
          dims(d.dims);
          if (d.init) { put('='); expression(d.init, ASSIGN); }
        });
        put(';');
        break;
      case 'if':
        put('if', '(');
        expression(s.test, COMMA);
        put(')');
        body(s.yes, !!s.no);
        if (s.no) { put('else'); body(s.no); }
        break;
      case 'for':
        put('for', '(');
        if (s.init) statement(s.init); else put(';');
        if (s.test) expression(s.test, COMMA);
        put(';');
        if (s.step) expression(s.step, COMMA);
        put(')');
        body(s.body);
        break;
      case 'do': put('do'); body(s.body); put('while', '('); expression(s.test, COMMA); put(')', ';'); break;
      case 'function':
        type(s);
        put(s.symbol, '(');
        s.params.forEach((p, i) => {
          if (i) put(',');
          type(p);
          if (p.symbol) put(p.symbol);
          dims(p.after);
        });
        put(')');
        if (s.body) statement(s.body); else put(';');
        break;
      default: throw new Error('cannot print ' + s.k);
    }
  }
  program.forEach(statement);
  return out;
}

// Joins the parts with a space only where two would otherwise run together.
export function join(parts) {
  let text = '';
  for (const part of parts) {
    const p = typeof part == 'string' ? part : part.short ?? part.name;
    const a = text.at(-1) ?? '', b = p[0];
    if (/\w/.test(a) && /\w/.test(b) || (a == '+' || a == '-') && a == b) text += ' ';
    text += p;
  }
  return text;
}

// --- Names ------------------------------------------------------------------

const LETTERS = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];

function* candidates() {
  yield* LETTERS;
  for (const a of LETTERS) for (const b of LETTERS) if (!RESERVED.has(a + b)) yield a + b;
  throw new Error('too many names');
}

// Records which scopes mention each symbol. An inner variable may take an
// outer one's name only if its scope never mentions the outer one.
function mentions(program) {
  const scopes = new Map();
  let chain = [];
  const mention = (e) => {
    const s = e.k == 'name' ? e.symbol : e.k == 'call' ? e.callee : null;
    if (s && typeof s == 'object') {
      if (!scopes.has(s)) scopes.set(s, new Set());
      chain.forEach((c) => scopes.get(s).add(c));
    }
    return e;
  };
  const within = (scope, fn) => {
    const outer = chain;
    if (scope) chain = [...chain, scope];
    fn();
    chain = outer;
  };
  const expressions = (...list) => list.forEach((e) => e && mapExpressions({k: 'return', value: e}, mention));
  // A scope is found through the symbols it declares, wherever they sit.
  const visit = (s) => {
    if (!s) return;
    const own = s.k == 'function' ? s.params.find((p) => p.symbol)?.symbol.scope ?? s.body?.scope :
      s.k == 'block' ? s.scope : s.k == 'declare' ? s.list[0].symbol.scope :
      s.k == 'for' && s.init?.k == 'declare' ? s.init.list[0].symbol.scope : null;
    within(chain.includes(own) ? null : own, () => {
      switch (s.k) {
        case 'function': expressions(...s.dims, ...s.params.flatMap((p) => [...p.dims, ...p.after])); visit(s.body); break;
        case 'block': s.body.forEach(visit); break;
        case 'uniforms': s.members.forEach(visit); break;
        case 'if': expressions(s.test); visit(s.yes); visit(s.no); break;
        case 'for': visit(s.init); expressions(s.test, s.step); visit(s.body); break;
        case 'do': visit(s.body); expressions(s.test); break;
        case 'declare': expressions(...s.dims, ...s.list.flatMap((d) => [...d.dims, d.init])); break;
        case 'return': case 'expression': expressions(s.value); break;
      }
    });
  };
  program.forEach(visit);
  return scopes;
}

const encloses = (outer, inner) => {
  for (let s = inner; s; s = s.parent) if (s === outer) return true;
  return false;
};

// Gives the most used names out first. Each takes the letter that most often
// already has the same neighbours, here and in the shaders before, so that
// the packer sees repeats.
function rename(program, parts, macros, {context, earlier, fixed, common}) {
  const scopes = mentions(program), counts = new Map();
  for (const p of parts) if (typeof p == 'object') counts.set(p, (counts.get(p) ?? 0) + 1);
  const all = [...counts.keys()];
  const clash = (a, b) => a.scope === b.scope ||
    encloses(a.scope, b.scope) && !!scopes.get(a)?.has(b.scope) ||
    encloses(b.scope, a.scope) && !!scopes.get(b)?.has(a.scope);
  const text = (p) => typeof p == 'string' ? p : p.short;
  const neighbours = new Map(all.map((s) => [s, []]));
  parts.forEach((p, i) => { if (typeof p == 'object') neighbours.get(p).push(i); });
  const pairs = (i) => [i > 1 && [text(parts[i - 2]), text(parts[i - 1]), ''], i && ['', text(parts[i - 1]), ''],
    i + 1 < parts.length && ['', '', text(parts[i + 1])]].filter((k) => k && !k.includes(undefined)).map((k) => k.join('\0'));
  const learn = (symbol) => neighbours.get(symbol).forEach((i) => pairs(i).forEach((k) => {
    const key = k + '\0' + symbol.short;
    context.set(key, (context.get(key) ?? 0) + 1);
  }));
  for (const s of all) if (s.fixed) s.short = s.name;
  for (const s of all) if (s.fixed) learn(s);
  const order = all.filter((s) => !s.fixed).sort((a, b) => common(b) - common(a) || counts.get(b) - counts.get(a));
  const takenFor = (s) => new Set(all.filter((o) => o.short && clash(o, s)).map((o) => o.short));
  // Code that two shaders share packs to almost nothing if it stays the same,
  // so what an earlier shader named already gets the same letters here. Globals go
  // first: the shared functions mention them, and a local may want the same letter.
  for (const s of [...order].sort((a, b) => !!a.scope.parent - !!b.scope.parent)) {
    const short = earlier.get(s.path);
    if (!short || macros.has(short) || takenFor(s).has(short)) continue;
    s.short = short;
    learn(s);
  }
  for (const s of order) {
    if (s.short) continue;
    const taken = takenFor(s);
    let best, score = -1;
    for (const c of candidates()) {
      if (c.length > 1 && best) break;
      if (macros.has(c) || taken.has(c) || c.length == 1 && common(s) && fixed.has(c)) continue;
      let n = 0;
      for (const i of neighbours.get(s)) for (const k of pairs(i)) n += Math.min(2, context.get(k + '\0' + c) ?? 0);
      if (n > score) [best, score] = [c, n];
    }
    s.short = best;
    learn(s);
  }
  for (const s of order) if (!earlier.has(s.path)) earlier.set(s.path, s.short);
}

export function minify(sources) {
  const files = Object.entries(sources).map(([file, source]) => {
    try {
      const {directives, macros, body} = splitDirectives(source);
      const program = simplify(parse(body, macros), macros);
      return {file, directives, macros, program, parts: print(program)};
    } catch (error) {
      throw new Error(`${file}: ${error.message}`, {cause: error});
    }
  });
  // Variables that several shaders share, and names that at least one keeps.
  const seen = new Map(), fixed = new Set();
  for (const {parts, macros} of files) {
    const symbols = new Set(parts.filter((p) => typeof p == 'object'));
    macros.forEach((m) => fixed.add(m));
    symbols.forEach((s) => s.fixed && fixed.add(s.name));
    symbols.forEach((s) => s.fixed || seen.set(s.path, (seen.get(s.path) ?? 0) + 1));
  }
  const shared = {context: new Map(), earlier: new Map(), fixed, common: (s) => seen.get(s.path) > 1};
  return Object.fromEntries(files.map(({file, directives, macros, program, parts}) => {
    rename(program, parts, macros, shared);
    return [file, directives.map((d) => d + '\n').join('') + join(parts)];
  }));
}
