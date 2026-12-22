// Annotated plans of the freight terminal (#156), drawn from its part of the
// compiled listing that build.rs writes for assets/maps/level.json (#234).
//
//   npm run plan                 write docs/adr/0050-freight-terminal-plan.svg
//   npm run plan -- <file.svg>   write it elsewhere
//
// Floor plans at Z=0 and Z=400 cm and a developed section along the
// maintenance route, all in the assembly's own frame: the entry doorway is the
// origin and the level places it at the first bay's far doorway.
// Development only: nothing here reaches the page.
import {readFileSync, writeFileSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileMaps} from './maps.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Rooms, connectors, entry and objects from a map listing, in centimetres. */
export function parseListing(text) {
  const point = s => s.slice(1, -1).split(',').map(Number);
  const rooms = [], links = [], objects = [];
  for (const [, index, id, at, size] of text.matchAll(/^ROOM +(\d+) +id=(\S+) .*?at=(\(\S+\)) .*?size=(\(\S+\))/gm))
    rooms[+index] = {id, at: point(at), size: point(size)};
  for (const [, kind, from, to, start, dir, rest] of
    text.matchAll(/^(CORRIDOR|STAIRS|RAMP|BRIDGE|JOIN) +from=(\d+)\.\S+ +to=(\d+)\.\S+ +(?:start|at)=(\(\S+\))(?: +dir=(\(\S+\)))?([^]*?)(?=^\S)/gm)) {
    if (kind === 'JOIN') continue;
    const s = point(start), d = point(dir);
    const width = +rest.match(/width=(\d+)/)[1], run = +rest.match(/run=(\d+)/)?.[1];
    const end = rest.match(/end=(\(\S+\))/)?.[1];
    const e = end ? point(end) : [s[0] + d[0] * run, s[1] + d[1] * run, s[2]];
    const steps = +rest.match(/count=(\d+)/)?.[1] || 0;
    links.push({kind, from: rooms[+from].id, to: rooms[+to].id, start: s, end: e, dir: d, width, steps});
  }
  const entry = text.match(/^ENTRY +\S+ +face=\S+ +center=(\(\S+\)) +width=(\d+) +height=(\d+)/m);
  for (const [, kind, id, room, at] of text.matchAll(/^(BOOST|CARGO) +id=(\S+) +room=(\d+) +at=(\(\S+\))/gm))
    objects.push({kind, id, room: rooms[+room].id, at: point(at), size: point(text.match(new RegExp(`id=${id} .*?size=(\\(\\S+\\))`))[1])});
  return {rooms, links, objects, entry: entry && {at: point(entry[1]), width: +entry[2], height: +entry[3]}};
}

/** The part of a map one assembly instance places, back in its own frame. */
export function instance(map, name, [x, y, z]) {
  const own = s => s.startsWith(name + '/'), local = s => s.slice(name.length + 1);
  const move = p => [p[0] - x, p[1] - y, p[2] - z];
  return {
    rooms: map.rooms.filter(r => own(r.id)).map(r => ({...r, id: local(r.id), at: move(r.at)})),
    links: map.links.filter(l => own(l.from) && own(l.to))
        .map(l => ({...l, from: local(l.from), to: local(l.to), start: move(l.start), end: move(l.end)})),
    objects: map.objects.filter(o => own(o.room)).map(o => ({...o, id: o.id.replace(name + '-', ''), room: local(o.room), at: move(o.at)})),
    entry: {at: [0, 0, 0], width: 300, height: 370},
  };
}

const box = r => [r.at[0] - r.size[0] / 2, r.at[1] - r.size[1] / 2, r.at[0] + r.size[0] / 2, r.at[1] + r.size[1] / 2];
const linkBox = l => {
  const side = [Math.abs(l.dir[1]) * l.width / 2, Math.abs(l.dir[0]) * l.width / 2];
  return [Math.min(l.start[0], l.end[0]) - side[0], Math.min(l.start[1], l.end[1]) - side[1],
    Math.max(l.start[0], l.end[0]) + side[0], Math.max(l.start[1], l.end[1]) + side[1]];
};

const NAMES = {fork: 'Fork', cargo: 'Cargo hall', join: 'Join', vault: 'Cargo vault', a: 'Bend A', node: 'Tunnel node',
  store: 'Hidden store', b: 'Bend B'};
const INK = '#d9e6ef', MUTED = '#8aa2b4', MAIN = '#f0a45a', SERVICE = '#6fc3ff', BG = '#0b141c';

export function plan(map) {
  const out = [];
  const S = .12; // px per cm: 1 m is 12 px
  const all = [...map.rooms.map(box), ...map.links.map(linkBox)];
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map(k => (k < 2 ? Math.min : Math.max)(...all.map(b => b[k])));
  const pad = 320, pw = (x1 - x0) * S, ph = (y1 - y0) * S;
  const panelW = pw + 2 * pad * S + 260, width = Math.max(2 * panelW + 40, 130 + 6500 * .1 + 60);
  const sectionH = 260, height = ph + 2 * pad * S + 160 + sectionH;
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const text = (x, y, s, {size = 12, color = INK, anchor = 'middle', weight = 400} = {}) =>
    out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`);
  const rect = (b, px, fill, stroke, dash = '') => {
    const [a, c] = [px(b[0], b[3]), px(b[2], b[1])];
    out.push(`<rect x="${a[0].toFixed(1)}" y="${a[1].toFixed(1)}" width="${(c[0] - a[0]).toFixed(1)}" height="${(c[1] - a[1]).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash && ` stroke-dasharray="${dash}"`}/>`);
  };
  const line = (a, b, color, w = 2, extra = '') =>
    out.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${color}" stroke-width="${w}"${extra}/>`);
  const arrow = (a, b, color) => line(a, b, color, 2.5, ' marker-end="url(#arrow)"');
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, sans-serif">`);
  out.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker>`,
    `<pattern id="steps" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 3H6" stroke="${MUTED}" stroke-width="1"/></pattern></defs>`);
  out.push(`<rect width="${width}" height="${height}" fill="${BG}"/>`);
  text(20, 30, 'Freight terminal: assets/maps/assemblies/terminal.json', {size: 18, anchor: 'start', weight: 700});
  text(20, 50, 'Map frame in metres; +Y north, Z up. The entry doorway is the origin and meets the cargo bay at Y = 30.5 m in the level.', {size: 12, color: MUTED, anchor: 'start'});

  const routeOf = id => ['a', 'node', 'b', 'store'].includes(id) ? SERVICE : MAIN;
  for (const [k, level] of [[0, 0], [1, 400]].map(([k, z]) => [k, z])) {
    const ox = 20 + k * (panelW + 40) + 110, oy = 80;
    const px = (x, y) => [ox + (x - x0 + pad) * S, oy + (y1 - y + pad) * S];
    text(ox - 90 + panelW / 2, oy - 8, `Plan at Z = ${level / 100} m`, {size: 15, weight: 700});
    // Everything else, faint, for reference.
    for (const r of map.rooms) if (r.at[2] !== level) rect(box(r), px, 'none', '#24394a', '4 4');
    for (const l of map.links) {
      const zs = [l.start[2], l.end[2]];
      const here = zs.includes(level);
      if (!here) { rect(linkBox(l), px, 'none', '#24394a', '4 4'); continue; }
      const sloped = l.kind !== 'CORRIDOR';
      const color = routeOf(l.from) === SERVICE || routeOf(l.to) === SERVICE ? SERVICE : MAIN;
      rect(linkBox(l), px, sloped ? 'url(#steps)' : color + '22', color);
      if (sloped) {
        const up = l.end[2] > l.start[2] ? [l.start, l.end] : [l.end, l.start];
        const [a, b] = [px(up[0][0], up[0][1]), px(up[1][0], up[1][1])];
        arrow(a, b, color);
        const label = l.kind === 'STAIRS' ? `${l.steps} steps up` : 'ramp up';
        text((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + (l.kind === 'STAIRS' ? 34 : -26), `${label} ${up[0][2] / 100}→${up[1][2] / 100} m, ${Math.abs(l.end[0] - l.start[0] + l.end[1] - l.start[1]) / 100} m`, {size: 11, color});
      } else {
        const len = Math.abs(l.end[0] - l.start[0] + l.end[1] - l.start[1]) / 100;
        const m = px((l.start[0] + l.end[0]) / 2, (l.start[1] + l.end[1]) / 2);
        text(m[0] + 24, m[1] + 4, `${len} m`, {size: 10, color: MUTED});
      }
    }
    for (const r of map.rooms.filter(r => r.at[2] === level)) {
      const color = routeOf(r.id);
      rect(box(r), px, color + '33', color);
      // The store sits west of the node: label it outside, to the west.
      const west = r.id === 'store';
      const c = west ? px(r.at[0] - r.size[0] / 2 - 10, r.at[1]) : px(r.at[0], r.at[1]);
      const anchor = west ? 'end' : 'middle';
      text(c[0], c[1] - 2, NAMES[r.id] ?? r.id, {size: 12, weight: 700, anchor});
      text(c[0], c[1] + 12, `${r.size[0] / 100} × ${r.size[1] / 100} m`, {size: 10, color: MUTED, anchor});
    }
    for (const o of map.objects.filter(o => o.at[2] === level)) {
      const c = px(o.at[0], o.at[1]);
      if (o.kind === 'BOOST') {
        out.push(`<circle cx="${c[0].toFixed(1)}" cy="${(c[1] + 24).toFixed(1)}" r="6" fill="#7dff8a"/>`);
        text(c[0], c[1] + 42, 'speed boost', {size: 10, color: '#7dff8a'});
      } else rect([o.at[0] - o.size[0] / 2, o.at[1] - o.size[1] / 2, o.at[0] + o.size[0] / 2, o.at[1] + o.size[1] / 2], px, '#a0642c', 'none');
    }
    if (level === 0 && map.entry) {
      const c = px(map.entry.at[0], map.entry.at[1]);
      arrow([c[0], c[1] + 40], [c[0], c[1] + 2], INK);
      text(c[0], c[1] + 54, 'from the cargo bay (entry)', {size: 11});
      const j = map.rooms.find(r => r.id === 'join'), v = map.rooms.find(r => r.id === 'vault');
      const jc = px(j.at[0] + j.size[0] / 2 + 60, j.at[1]);
      text(jc[0], jc[1], '← rejoin', {size: 11, anchor: 'start', color: SERVICE});
      const vc = px(v.at[0] + v.size[0] / 2 + 60, v.at[1]);
      text(vc[0], vc[1], '← exit', {size: 11, anchor: 'start'});
    }
    if (level === 400) {
      const a = map.rooms.find(r => r.id === 'a'), b = map.rooms.find(r => r.id === 'b');
      for (const [r, label] of [[a, 'turn north'], [b, 'turn east']]) {
        const c = px(r.at[0] - r.size[0] / 2 - 40, r.at[1] + (r.id === 'a' ? -200 : 200));
        text(c[0], c[1], label, {size: 11, anchor: 'end', color: SERVICE});
      }
      const n = map.rooms.find(r => r.id === 'node'), h = map.rooms.find(r => r.id === 'cargo');
      const [p, q] = [px(n.at[0], n.at[1] - n.size[1] / 2 - 160), px(h.at[0], n.at[1] - n.size[1] / 2 - 160)];
      line(p, q, MUTED, 1, ' stroke-dasharray="3 3"');
      text((p[0] + q[0]) / 2, p[1] - 6, `${(h.at[0] - n.at[0]) / 100} m between centrelines, solid walls, no opening`, {size: 10, color: MUTED});
    }
    // A 5 m scale bar.
    const s0 = px(x0 - pad + 40, y0 - pad + 40);
    line(s0, [s0[0] + 500 * S, s0[1]], INK, 3);
    text(s0[0] + 250 * S, s0[1] - 6, '5 m', {size: 10});
  }

  // Developed section along the maintenance route, the main route below for
  // reference. Distance along each route against height.
  const top = ph + 2 * pad * S + 150, base = top + sectionH - 70, Z = .2, X = .1, left = 130;
  text(width / 2, top - 6, 'Developed section along each route (distance travelled from the entry, height ×4)', {size: 15, weight: 700});
  const route = (ids, color, label, dy) => {
    let d = 0;
    const pts = [];
    const id2 = Object.fromEntries(map.rooms.map(r => [r.id, r]));
    const room = r => {
      const len = (r.id === 'fork' ? r.size[1] / 2 : 0) || (['a', 'b', 'join'].includes(r.id) ? r.size[0] / 2 + r.size[1] / 2 : r.size[1]);
      return len;
    };
    for (let i = 0; i < ids.length; i++) {
      const r = id2[ids[i]];
      const len = i === 0 ? r.size[1] / 2 + r.size[0] / 2 : i === ids.length - 1 ? r.size[1] : room(r);
      pts.push({d, z: r.at[2], name: NAMES[r.id], len, h: r.size[2]});
      d += len;
      const l = map.links.find(l => (l.from === ids[i] && l.to === ids[i + 1]) || (l.to === ids[i] && l.from === ids[i + 1]));
      if (l) {
        const run = Math.abs(l.end[0] - l.start[0] + l.end[1] - l.start[1]);
        const [z0, z1] = l.from === ids[i] ? [l.start[2], l.end[2]] : [l.end[2], l.start[2]];
        pts.push({d, z: z0, z1, link: l.kind, len: run, steps: l.steps});
        d += run;
      }
    }
    const P = (d, z) => [left + d * X, base - z * Z + dy];
    text(left - 10, P(0, 0)[1] + 4, label, {size: 12, color, anchor: 'end', weight: 700});
    for (const p of pts) {
      if (p.link) {
        if (p.link === 'STAIRS') {
          const n = p.steps, path = [P(p.d, p.z)];
          for (let k = 0; k < n; k++) {
            const z = p.z + (p.z1 - p.z) * (k + 1) / n;
            path.push(P(p.d + p.len * k / n, z), P(p.d + p.len * (k + 1) / n, z));
          }
          out.push(`<polyline points="${path.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="2"/>`);
        } else line(P(p.d, p.z), P(p.d + p.len, p.z1 ?? p.z), color, 3);
        if (p.link !== 'CORRIDOR') {
          // Beside the slope: left of a climb, right of a descent.
          const up = p.z1 > p.z, m = P(p.d + p.len / 2, (p.z + p.z1) / 2);
          text(m[0] + (up ? -14 : 14), m[1], p.link === 'STAIRS' ? `stairs: ${p.steps} × 20 cm over ${p.len / 100} m` : `ramp: ${(p.z1 - p.z) / 100} m over ${p.len / 100} m`, {size: 10, color, anchor: up ? 'end' : 'start'});
        } else {
          const m = P(p.d + p.len / 2, p.z);
          text(m[0], m[1] + 14, `corridor ${p.len / 100} m`, {size: 9, color: MUTED});
        }
      } else {
        line(P(p.d, p.z), P(p.d + p.len, p.z), color, 5);
        const m = P(p.d + p.len / 2, p.z);
        text(m[0], m[1] - 8, p.name, {size: 10});
      }
    }
    return d;
  };
  route(['fork', 'a', 'node', 'b', 'join', 'vault'], SERVICE, 'Maintenance', -40);
  route(['fork', 'cargo', 'join', 'vault'], MAIN, 'Main', 60);
  out.push('</svg>');
  return out.join('\n') + '\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dest = process.argv[2] ?? join(root, 'docs/adr/0050-freight-terminal-plan.svg');
  const {out_dir} = compileMaps();
  const {at} = JSON.parse(readFileSync(join(root, 'assets/maps/level.json'), 'utf8')).assemblies.find(a => a.id === 'terminal');
  writeFileSync(dest, plan(instance(parseListing(readFileSync(join(out_dir, 'level.txt'), 'utf8')), 'terminal', at)));
  console.log(dest);
}
