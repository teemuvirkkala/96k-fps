// A client of the recipe server, for the tests.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';

// Starts the server in cwd as its .mcp.json says, or the one of an entry point there.
// Every line on stdout must be an answer. errors() is what came on stderr.
export function connect(t, cwd, env = process.env, entry) {
  const {command, args} = entry ? {command: 'node', args: [entry]} : JSON.parse(readFileSync(join(cwd, '.mcp.json'))).mcpServers.recipes;
  const server = spawn(command, args, {cwd, env, stdio: ['pipe', 'pipe', 'pipe']}), waiting = new Map();
  t.after(() => server.kill());
  let last = 0, errors = '';
  server.stderr.on('data', data => errors += data);
  createInterface({input: server.stdout}).on('line', line => {
    const message = JSON.parse(line);
    assert.equal(message.jsonrpc, '2.0');
    assert.ok(waiting.has(message.id), line.slice(0, 200));
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  });
  server.on('exit', () => waiting.forEach(done => done({error: {message: 'exited: ' + errors}})));
  const write = text => server.stdin.write(text + '\n');
  const ask = (method, params, id = ++last) => new Promise(done => {
    waiting.set(id, done);
    write(JSON.stringify({jsonrpc: '2.0', id, method, params}));
  });
  return {server, write, ask, waiting, errors: () => errors, async call(name, args) {
    const {result, error} = await ask('tools/call', {name, arguments: args});
    assert.equal(error, undefined);
    const texts = result.content.filter(c => c.type === 'text').map(c => c.text);
    if (result.isError) return {error: texts.join('\n')};
    const pictures = result.content.filter(c => c.type === 'image').map(c => {
      assert.equal(c.mimeType, 'image/png');
      return Buffer.from(c.data, 'base64');
    });
    // data: the reply as JSON, from a tool that has one.
    return {texts, pictures, ...result.structuredContent && {data: result.structuredContent}};
  }};
}
