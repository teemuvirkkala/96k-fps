// The documentation rules in CLAUDE.md (#236): the README stays one page without
// numbers that change, and links, commands, versions and the ADR list stay true.
// Each check takes its input as arguments and returns the mistakes it found.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {posix} from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const read = path => readFileSync(root + path, 'utf8');
const README_LINES = 45, README_WORDS = 230;
// Decisions before this one are longer and stay as they are.
const ADR_WORDS = 300, FIRST_SHORT_ADR = 87;

// Line number of an offset in a text.
const line = (text, at) => text.slice(0, at).split('\n').length;
const blank = part => part.replace(/[^\n]/g, ' ');
const withoutFences = text => text.replace(/^( *)(```+|~~~+)[^]*?^ *\2 *$/gm, blank);
const withoutCode = text => withoutFences(text).replace(/(`+)(?!`)[^]*?[^`]\1(?!`)/g, blank);

export function readmeLength(text) {
  const lines = text.trimEnd().split('\n').length, words = text.split(/\s+/).filter(Boolean).length;
  return [
    ...lines > README_LINES ? [`README.md has ${lines} lines, the limit is ${README_LINES}`] : [],
    ...words > README_WORDS ? [`README.md has ${words} words, the limit is ${README_WORDS}`] : [],
  ];
}

// Versions, sizes, percentages and vertex counts. The budget itself may stay.
export function readmeNumbers(text) {
  const changing = /\bv?\d+\.\d+\.\d+(?:-[\w.]+)?|\d[\d,.]*\s*(?:%|(?:percent|bytes|[KM]i?B|vertices|triangles)\b)/gi;
  return [...text.matchAll(changing)].filter(([found]) => !/^(?:98,304\s+bytes|96\s+KiB)$/.test(found))
      .map(({0: found, index}) => `README.md:${line(text, index)} has "${found}", which changes`);
}

// The anchors GitHub gives a file's headings.
export function anchors(text) {
  const seen = new Map();
  return new Set([...withoutFences(text).matchAll(/^#{1,6} +(.+?) *#*$/gm)].map(([, heading]) => {
    const slug = heading.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replaceAll(' ', '-');
    const copies = seen.get(slug) ?? 0;
    seen.set(slug, copies + 1);
    return copies ? `${slug}-${copies}` : slug;
  }));
}

// files: Markdown path -> text. exists: whether the repository has a path.
export function brokenLinks(files, exists) {
  const broken = [];
  for (const [file, text] of Object.entries(files)) {
    const prose = withoutCode(text);
    const links = [
      ...prose.matchAll(/\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^)]*)?\)/g),
      ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm),
      ...prose.matchAll(/<(?:img|a)\b[^>]*?\s(?:src|href)=["']?([^"'\s>]+)/g),
    ];
    for (const {1: link, index} of links) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link)) continue;
      const [path, anchor] = decodeURI(link).split('#');
      const target = path ? posix.join(path[0] == '/' ? '' : posix.dirname(file), path) : file;
      const found = exists(target) && (!anchor || !(target in files) || anchors(files[target]).has(anchor));
      if (!found) broken.push(`${file}:${line(text, index)} links to ${link}, which does not exist`);
    }
  }
  return broken;
}

export function missingScripts(files, scripts) {
  return Object.entries(files).flatMap(([file, text]) =>
    [...text.matchAll(/\bnpm run\s+([a-z][\w:.-]*)/g)].map(([, name]) => name.replace(/[.:-]+$/, ''))
        .filter(name => !Object.hasOwn(scripts, name)).map(name => `${file} runs "npm run ${name}", which does not exist`));
}

export function versionMismatch(pkg, lock, changelog) {
  const newest = /^## (\S+)/m.exec(changelog)?.[1];
  const versions = {'package.json': pkg.version, 'package-lock.json': lock.version,
    'package-lock.json packages': lock.packages[''].version, 'CHANGELOG.md': newest};
  return new Set(Object.values(versions)).size == 1 ? [] :
    ['Versions differ: ' + Object.entries(versions).map(([file, version]) => `${file} ${version}`).join(', ')];
}

export function unlistedAdrs(names, index) {
  return names.filter(name => /^\d{4}-.*\.md$/.test(name))
      .filter(name => !index.split('\n').some(row => row.startsWith('|') && row.includes(`](${name})`)))
      .map(name => `docs/adr/${name} has no row in docs/adr/README.md`);
}

// files: Markdown path -> text.
export function longAdrs(files) {
  return Object.entries(files).flatMap(([file, text]) => {
    const number = /^docs\/adr\/(\d{4})-.*\.md$/.exec(file)?.[1], words = text.split(/\s+/).filter(Boolean).length;
    return number >= FIRST_SHORT_ADR && words > ADR_WORDS ? [`${file} has ${words} words, the limit is ${ADR_WORDS}`] : [];
  });
}

// Tracked files and new ones, without build output and dependencies.
const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'], {cwd: root, encoding: 'utf8'})
    .split('\0').filter(path => path && existsSync(root + path));
const markdown = Object.fromEntries(paths.map(path => [path, read(path)]));
const {scripts, version} = JSON.parse(read('package.json'));
const none = mistakes => assert.deepEqual(mistakes, []);

test('the README fits on one page', () => {
  none(readmeLength(markdown['README.md']));
  assert.deepEqual(readmeLength('word\n'.repeat(46)), ['README.md has 46 lines, the limit is 45']);
  assert.deepEqual(readmeLength('word '.repeat(231)), ['README.md has 231 words, the limit is 230']);
  none(readmeLength('word '.repeat(5).trim().concat('\n').repeat(45)));
});

test('the README has no versions, sizes or counts', () => {
  none(readmeNumbers(markdown['README.md']));
  none(readmeNumbers('At most 96 KiB (98,304 bytes). Needs Node.js 22. See http://localhost:8000.'));
  assert.deepEqual(readmeNumbers('# Title\n\nVersion 0.38.0-alpha is out.'), ['README.md:3 has "0.38.0-alpha", which changes']);
  assert.deepEqual(readmeNumbers('A page of 57,120 bytes.'), ['README.md:1 has "57,120 bytes", which changes']);
  assert.equal(readmeNumbers('62.5% used\n13,422 vertices\n55.8 KiB').length, 3);
});

test('links in Markdown lead to files and headings that exist', () => {
  none(brokenLinks(markdown, path => existsSync(root + path)));
  const files = {
    'docs/a.md': '# One `thing`: two\n\n[ok](b.md#same-1) ![ok](../pic.webp) [ok](#one-thing-two) [ok](https://example.com/x)\n' +
        '`[code](no.md)`\n```\n[code](no.md)\n# Not a heading\n```\n[gone](c.md)\n[no heading](b.md#other)\n<img src="no.png">\n[here](#not-a-heading)\n',
    'docs/b.md': '## Same\n## Same\n',
  };
  assert.deepEqual(brokenLinks(files, path => path in files || path == 'pic.webp'), [
    'docs/a.md:9 links to c.md, which does not exist',
    'docs/a.md:10 links to b.md#other, which does not exist',
    'docs/a.md:12 links to #not-a-heading, which does not exist',
    'docs/a.md:11 links to no.png, which does not exist',
  ]);
});

test('commands in Markdown name scripts that exist', () => {
  none(missingScripts(markdown, scripts));
  assert.deepEqual(missingScripts({'a.md': 'Run `npm run build`, `npm run\nshot:gone` or `npm run gone -- --x`.'}, {build: ''}),
    ['a.md runs "npm run shot:gone", which does not exist', 'a.md runs "npm run gone", which does not exist']);
});

test('package.json, the lock file and the changelog have the same version', () => {
  none(versionMismatch({version}, JSON.parse(read('package-lock.json')), markdown['CHANGELOG.md']));
  const lock = {version: '1.0.0', packages: {'': {version: '1.0.0'}}};
  none(versionMismatch({version: '1.0.0'}, lock, '# Changelog\n\n## 1.0.0\n\n## 0.9.0\n'));
  assert.deepEqual(versionMismatch({version: '1.1.0'}, lock, '# Changelog\n\n## 1.2.0\n'),
    ['Versions differ: package.json 1.1.0, package-lock.json 1.0.0, package-lock.json packages 1.0.0, CHANGELOG.md 1.2.0']);
});

test('every ADR has a row in the list', () => {
  none(unlistedAdrs(readdirSync(root + 'docs/adr'), markdown['docs/adr/README.md']));
  assert.deepEqual(unlistedAdrs(['0001-a.md', '0002-b.md', 'README.md'], '| [ADR-0001](0001-a.md) | A | Accepted |'),
    ['docs/adr/0002-b.md has no row in docs/adr/README.md']);
});

test('new ADRs are short', () => {
  none(longAdrs(markdown));
  const text = 'word '.repeat(301);
  assert.deepEqual(longAdrs({'docs/adr/0086-a.md': text, 'docs/adr/0087-b.md': text, 'docs/adr/0100-c.md': 'word '.repeat(300), 'docs/adr/README.md': text}),
    ['docs/adr/0087-b.md has 301 words, the limit is 300']);
});
