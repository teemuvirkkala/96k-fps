// A clone of the sources as they are now, for tests of tools that build revisions, and
// the recipe server in it.
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';

// As if npm test ran in a git hook, whose variables must not reach the clone.
const {GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, ...env} = process.env;
export {env};

export const gitIn = cwd => (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {cwd, env, encoding: 'utf8'}).trim();

// more: files to copy too, besides what a build needs. It has one commit on main.
export function clone(t, name, more = []) {
  const cwd = mkdtempSync(join(tmpdir(), name + '-')), git = gitIn(cwd);
  t.after(() => rmSync(cwd, {recursive: true, force: true}));
  for (const path of ['.mcp.json', '.gitignore', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'rooms.rs', 'recipes', '.cargo', 'rust-toolchain.toml', 'package.json', 'package-lock.json',
    'src', 'tools', 'assets', 'bench/frame', ...more]) cpSync(path, join(cwd, path), {recursive: true, filter: file => !file.startsWith('recipes/target')});
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
  git('init', '-q', '-b', 'main');
  writeFileSync(join(cwd, '.git/info/exclude'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  return cwd;
}

// What no tool may change: the branches, the index, and every file outside target/.
export function state(cwd) {
  const git = gitIn(cwd);
  return [
    git('rev-parse', 'HEAD', 'refs/heads/main'), git('symbolic-ref', 'HEAD'), git('--no-optional-locks', 'status', '--porcelain'), git('worktree', 'list'),
    ...readdirSync(cwd, {recursive: true}).filter(name => !/^(target|node_modules)(\/|$)/.test(name) && statSync(join(cwd, name)).isFile()).sort()
      .map(name => name + createHash('sha256').update(readFileSync(join(cwd, name))).digest('hex')),
  ];
}

// Calls a tool of a server in the clone, which ends with its last answer: {text, pictures, error}.
export const ask = (cwd, name) => args => new Promise((done, fail) => {
  const server = spawn('node', ['tools/mcp.mjs'], {cwd, env, stdio: ['pipe', 'pipe', 'ignore']});
  server.on('error', fail);
  server.on('exit', () => fail(new Error('the server stopped without an answer')));
  createInterface({input: server.stdout}).on('line', line => {
    const {result, error} = JSON.parse(line);
    if (error) return fail(new Error(error.message));
    const of = type => result.content.filter(part => part.type === type);
    done({text: of('text').map(({text}) => text).join('\n'), pictures: of('image').map(({data}) => Buffer.from(data, 'base64')), error: !!result.isError});
  });
  server.stdin.end(JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}) + '\n');
});
