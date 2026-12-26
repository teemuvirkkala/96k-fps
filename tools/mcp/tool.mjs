// What the modules of tools share: the parts of a reply and a line of the instructions.
export const text = value => ({type: 'text', text: value});
export const image = picture => ({type: 'image', data: picture.toString('base64'), mimeType: 'image/png'});
export const number = value => value.toLocaleString('en-US');

// A count that a change moved.
export const step = (from, to) => from === to ? number(to) : `${number(from)} → ${number(to)} (${to > from ? '+' : ''}${number(to - from)})`;

// Sections of a listing in at most `room` bytes and a line for each. The short ones
// come first in line for it, so only the longest loses records, and says how many.
// more(name): how to see the rest of one.
export function shortened(sections, room, more) {
  const size = records => records.reduce((sum, record) => sum + Buffer.byteLength(record) + 1, 0);
  const lists = new Map();
  for (const {name, records} of sections.toSorted((a, b) => size(a.records) - size(b.records))) {
    const kept = records.filter(record => (room -= size([record])) >= 0), left = records.length - kept.length;
    if (left) kept.push(`(${left} of ${records.length} left out: ${more(name)})`);
    lists.set(name, kept);
  }
  return sections.map(({name}) => ({name, records: lists.get(name)}));
}

// When to use a preview, for `guide` of each.
export const TRY = 'Before an edit, try the change and show the picture';
