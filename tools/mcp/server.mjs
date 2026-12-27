// An MCP server for the tools that an entry point chooses, such as tools/mcp.mjs. It
// speaks JSON-RPC over stdio, one message a line, uses no npm packages and knows no
// tool. See docs/adr/0112-authoring-modules.md.
//
// A module of tools is an object with a tool under each name:
//   description, properties, required   as tools/list gives them
//   cargo     whether run() may start Cargo
//   guide     {when, say, last}: the line of the instructions that names the tool. Tools
//             with the same `when` share a line, and `last` puts one behind the others
//   run(args, kinds) returns the parts of the reply, from tool.mjs, or {content, structuredContent}
//             with the same as data too, or throws what is wrong. kinds: as the entry point gives them
//
// Each call runs in a Worker of its own, which starts the same entry point. That reads
// every source and module afresh, keeps the server answering during a build, and
// leaves stdout to it.
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {text} from './tool.mjs';

const ROOT = new URL('../../', import.meta.url);

// All tools of the modules by name, in order.
export function compose(modules) {
  const tools = new Map();
  for (const [name, tool] of modules.flatMap(Object.entries)) {
    if (tools.has(name)) throw new Error(`Two modules have a tool ${name}`);
    if (typeof tool.cargo !== 'boolean') throw new Error(`${name}: must say whether it needs cargo`);
    tools.set(name, tool);
  }
  return tools;
}

// What a client shows before anyone looks a tool up, so it names every one of them.
export function instructions(tools) {
  const lines = Map.groupBy([...tools.values()].flatMap(({guide}) => guide ?? []), ({when}) => when);
  const list = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return ['Use these tools in place of scripts and builds of your own. They change no source file.',
    ...[...lines].map(([when, guides]) => `- ${when}: ${list([...guides.filter(({last}) => !last), ...guides.filter(({last}) => last)].map(({say}) => say))}.`),
    ...[...tools.values()].some(({cargo}) => cargo) ? ['The first call that builds can take a minute in a fresh container.'] : []].join('\n');
}

// The part of JSON Schema that the tools use. Returns the first mistake.
function mistake(value, schema, path) {
  const is = {integer: Number.isInteger, number: Number.isFinite, boolean: v => typeof v === 'boolean', string: v => typeof v === 'string', array: Array.isArray,
    object: v => v !== null && typeof v === 'object' && !Array.isArray(v)};
  if (!is[schema.type](value)) return `${path}: must be ${/^[aeiou]/.test(schema.type) ? 'an' : 'a'} ${schema.type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${path}: is ${JSON.stringify(value)}, must be one of ${schema.enum.join(', ')}`;
  if (value < schema.minimum || value > schema.maximum) return `${path}: is ${value}, must be ${schema.minimum} to ${schema.maximum}`;
  if (schema.minItems !== undefined && !(value.length >= schema.minItems && value.length <= schema.maxItems)) return `${path}: must have ${schema.minItems === schema.maxItems ? '' : `${schema.minItems} to `}${schema.maxItems} values`;
  // Rows and changes name their own mistakes.
  if (schema.items && schema.items.type !== 'object') return value.map((item, i) => mistake(item, schema.items, `${path}[${i}]`)).find(Boolean);
}

function badArguments(args, {properties, required = []}) {
  const wrong = mistake(args, {type: 'object'}, 'arguments');
  if (wrong) return wrong;
  const unknown = Object.keys(args).find(key => !Object.hasOwn(properties, key));
  if (unknown !== undefined) return `${unknown}: unknown argument, must be one of ${Object.keys(properties).join(', ') || 'none'}`;
  const missing = required.find(key => !Object.hasOwn(args, key));
  if (missing) return `${missing}: missing`;
  return Object.keys(args).map(key => mistake(args[key], properties[key], key)).find(Boolean);
}

const failed = message => ({content: [text(message)], isError: true});

// In a fresh container the first cargo of all makes rustup download the pinned
// toolchain, and a second one that starts meanwhile breaks both. So one runs
// alone before any Worker that builds. If it fails, the Worker's own run says why.
let toolchain;
const installToolchain = () => toolchain ??= new Promise(done => {
  const cargo = spawn('cargo', ['--version'], {cwd: fileURLToPath(ROOT), stdio: ['ignore', 'ignore', 'inherit']});
  const finish = ok => { if (!ok) toolchain = undefined; done(); };
  cargo.on('error', () => finish(false));
  cargo.on('exit', code => finish(code === 0));
});

// entry: the URL of the module that called serve(), which the Worker starts again.
async function call(entry, name, tool, args) {
  const wrong = badArguments(args, tool);
  if (wrong) return failed(wrong);
  if (tool.cargo) await installToolchain();
  return new Promise(done => {
    const worker = new Worker(new URL(entry), {workerData: {name, args}, stdout: true});
    worker.stdout.on('data', data => process.stderr.write(data));
    worker.on('message', done);
    worker.on('error', error => done(failed(String(error?.message ?? error))));
    worker.on('exit', () => done(failed(`${name} stopped without an answer`)));
  });
}

// Newest first. A client that asks for another version gets the newest.
const VERSIONS = ['2025-11-25', '2025-06-18', '2024-11-05'];

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// What each method answers.
function methodsOf(entry, tools) {
  const {name, version} = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
  return {
    initialize: ({protocolVersion}) => ({
      protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
      capabilities: {tools: {}},
      serverInfo: {name: name + '-recipes', version},
      instructions: instructions(tools),
    }),
    ping: () => ({}),
    'tools/list': () => ({tools: [...tools].map(([name, {description, properties, required = []}]) =>
      ({name, description, inputSchema: {type: 'object', properties, required, additionalProperties: false}, annotations: {readOnlyHint: true}}))}),
    'tools/call': ({name, arguments: args = {}}) => {
      if (!tools.has(name)) throw new RpcError(-32602, `Unknown tool: ${name}`);
      return call(entry, name, tools.get(name), args);
    },
  };
}

const send = message => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');

async function receive(methods, line) {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return send({id: null, error: {code: -32700, message: 'Parse error'}});
  }
  const {id, method, params} = message ?? {};
  if (typeof method !== 'string') return send({id: id ?? null, error: {code: -32600, message: 'Invalid request'}});
  if (id === undefined) return; // A notification takes no answer.
  try {
    if (!Object.hasOwn(methods, method)) throw new RpcError(-32601, `Method not found: ${method}`);
    send({id, result: await methods[method](params ?? {})});
  } catch (error) {
    send({id, error: {code: error.code ?? -32603, message: error.message}});
  }
}

// Serves the modules' tools. entry: import.meta.url of the caller, which must do nothing
// else, since every call runs it again. kinds: the descriptors of all recipes that its
// tools may change, as for discovery() in recipes.mjs, so that all take the same
// changes. Without them, a preview takes those of its own kind.
export async function serve(entry, modules, kinds) {
  const tools = compose(modules);
  if (isMainThread) {
    const methods = methodsOf(entry, tools);
    process.stdout.on('error', () => process.exit()); // The client is gone.
    // Calls in progress still get their answer when stdin closes.
    createInterface({input: process.stdin}).on('line', line => receive(methods, line));
    return;
  }
  try {
    const reply = await tools.get(workerData.name).run(workerData.args, kinds);
    parentPort.postMessage(Array.isArray(reply) ? {content: reply} : reply);
  } catch (error) {
    parentPort.postMessage(failed(error.message));
  }
}
