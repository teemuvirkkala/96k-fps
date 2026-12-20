// Measure the connected mesh in world metres. Looking down, forward (-Z)
// runs to the right and +X runs down. Keep the 50 px/m scale across builds.
export function measureLevel(wasm, layout) {
  const e = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports;
  const count = e.init();
  const stride = layout.VERTEX_STRIDE;
  const vertices = new Float32Array(e.memory.buffer, e.ptr(layout.PTR_VERTICES), count * stride);
  return measureMesh(vertices, stride);
}

export function measureMesh(vertices, stride) {
  const floors = [], doors = [];
  // Floors and slabs are emitted as pairs of triangles. Read horizontal
  // faces only, so the four sides of a door don't create extra markers.
  for (let i = 0; i < vertices.length; i += 6 * stride) {
    const material = vertices[i + 8];
    if (vertices[i + 4] !== 1 || ![0, 6, 8].includes(material)) continue;
    const axis = k => Array.from({length: 6}, (_, j) => vertices[i + j * stride + k]);
    const x = axis(0), z = axis(2);
    const near = Math.max(...z), far = Math.min(...z), half = Math.max(...x);
    if (material === 0) floors.push({near, far, half, left: Math.min(...x), right: half});
    else doors.push({z: (near + far) / 2, half, kind: material === 6 ? 'lift' : 'damaged'});
  }
  floors.sort((a, b) => b.near - a.near);
  const [rear, hall, service] = floors;
  const lift = doors.find(d => d.kind === 'lift');
  if (!lift || !service || hall.far >= 0 || hall.near <= 0) throw Error('Expected the connected spawn hall and lift');
  // The reinforced slab uses ordinary steel. It seals the rear floor join.
  doors.push({z: rear.far - .125, half: rear.half, kind: 'reinforced'});
  const length = rear.near - Math.min(...floors.map(f => f.far));
  const width = Math.round(length * 50) + 300;
  const height = Math.max(1000, Math.ceil(Math.max(...floors.flatMap(f => [Math.abs(f.left), Math.abs(f.right)])) * 100 + 300));
  const centre = rear.near - length / 2;
  const matrix = [0, -100 / height, 0, 0, 0, 0, -.2, 0,
    -100 / width, 0, 0, 0, centre * 100 / width, 0, 0, 1];
  // Diagnostics overrides the player with the capture pose. The connected
  // gameplay test checks this marker against the production spawn.
  const spawn = 10;
  return {floors, doors, length, width, height, matrix, spawn};
}

// Serialized by Playwright. Keep the drawing code self-contained.
export async function annotate({src, floors, doors, length, width, height, spawn}) {
  const img = new Image();
  img.src = 'data:image/png;base64,' + src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height + 240;
  const g = canvas.getContext('2d');
  const ice = '#8be4f3', white = '#eff6fa', muted = '#a3bacc';
  const px = z => 150 + (floors[0].near - z) * 50;
  const mid = height / 2;
  function line(x, y, end, bottom, color, weight = 2) {
    g.strokeStyle = color;
    g.lineWidth = weight;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(end, bottom);
    g.stroke();
  }
  function text(label, x, y, size, color = white, align = 'center', mono = false, limit = width) {
    g.textAlign = align;
    g.fillStyle = color;
    g.font = '600 ' + size + 'px ' + (mono ? 'monospace' : 'Arial');
    g.fillText(label, x, y, limit);
  }
  g.fillStyle = '#09121b';
  g.fillRect(0, 0, width, canvas.height);
  for (let x = 0; x <= width; x += 50) line(x, 170, x, height + 70, '#11212e', 1);
  for (let y = 170; y <= height + 70; y += 50) line(0, y, width, y, '#11212e', 1);
  text('96K FPS', 100, 98, 49, ice, 'left', true);
  text('Connected level', 396, 98, 50, white, 'left');
  text(+length.toFixed(2) + ' m', width - 105, 93, 33, white, 'right', true);
  text('TOTAL LENGTH', width - 285, 92, 24, muted, 'right', true);
  line(100, 147, width - 100, 147, '#395369');
  g.translate(0, 120);

  // The vaulted hall extends a metre on either side of the walking deck.
  // Show the narrow lift throat between the hall and service bay.
  const lift = doors.find(d => d.kind === 'lift');
  const rooms = [];
  for (const [i, floor] of floors.entries()) {
    const {near, far, half, left, right} = floor;
    const name = ['Rear corridor', 'Spawn hall', 'Service bay'][i] ?? (left >= 0 ? 'Hidden store' : half > 4 ? 'Freight terminal' : half <= 1.5 ? 'Passage' : near < -40 ? 'Cargo vault' : 'Cargo bay');
    const previous = rooms.at(-1);
    if (previous?.name === name && previous.half === half) previous.far = far;
    else rooms.push({near, far, half: i === 1 ? half + 1 : half, left: i === 1 ? left - 1 : left, right: i === 1 ? right + 1 : right, name});
  }
  rooms[2].near = lift.z - .2;
  rooms.splice(2, 0, {near: rooms[1].far, far: rooms[2].near, half: lift.half, left: -lift.half, right: lift.half});
  const path = new Path2D();
  for (const r of rooms) path.rect(px(r.near), mid + r.left * 50, (r.near - r.far) * 50, (r.right - r.left) * 50);
  g.strokeStyle = '#4b677b';
  g.lineWidth = 19;
  g.stroke(path);
  g.strokeStyle = '#b4c8d6';
  g.lineWidth = 4;
  g.stroke(path);
  g.save();
  g.clip(path);
  g.filter = 'brightness(135%)';
  g.drawImage(img, 0, 0);
  g.restore();

  for (const {near, far, half, left, name} of rooms) {
    if (!name) continue;
    const x = px((near + far) / 2) - (near > 0 && far > 0 ? 22 : 0);
    const top = mid + left * 50;
    const y = near > 0 ? 145 : top - 78;
    text(name, x, y, 35, white, 'center', false, (near - far) * 50 + (near > 0 ? 45 : -10));
    line(x, y + 21, x, top - 24, muted);
  }
  const styles = {
    reinforced: ['#ff6969', 'REINFORCED'],
    lift: ['#72e7ba', 'WORKING LIFT'],
    damaged: ['#ffb358', 'DAMAGED'],
  };
  for (const {z, half, kind} of doors) {
    const [color, label] = styles[kind];
    const x = px(z), h = half * 50;
    const tx = kind === 'reinforced' ? x - 90 : x;
    line(x, mid - h, x, mid + h, '#060d14', 22);
    line(x, mid - h + 1, x, mid + h - 1, color, 10);
    line(x, mid + h + 12, x, height - 174, color);
    line(x, height - 174, tx, height - 174, color);
    text(label, tx, height - 126, 29, color, 'center', true);
  }
  g.save();
  g.translate(px(spawn), mid);
  g.fillStyle = ice;
  g.beginPath();
  g.arc(0, 0, 31, 0, 2 * Math.PI);
  g.fill();
  g.fillStyle = '#0a1a29';
  g.fill(new Path2D('M-13 -17L22 0L-13 17L-8 0Z'));
  text('START', 0, 65, 24, ice, 'center', true);
  g.restore();
  line(100, height - 24, width - 100, height - 24, '#395369');
  text('PLAY DIRECTION   →', 100, height + 51, 27, ice, 'left', true);
  for (let x = 0; x < 5; x++) {
    const left = width - 450 + x * 50;
    line(left, height + 40, left + 50, height + 40, x % 2 ? '#50697f' : white, 11);
  }
  text('5 m', width - 100, height + 51, 28, white, 'right', true);
  return canvas.toDataURL().split(',')[1];
}
