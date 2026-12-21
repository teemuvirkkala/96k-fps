// The context-mixing model and the unpacker that a page would ship.
// The packer runs the same model, so the two cannot drift apart.
//
// Every engine must predict the same bits. Use only + - * / and typed array
// stores, which IEEE 754 fixes exactly: no Math.exp, Math.log or Math.pow.

// Predict n bytes one bit at a time. bit(p) takes the probability of a 1 and
// returns the actual bit. Bit j of a context mask picks the byte j + 1 back.
export function model(n, masks, rate, limit, offset, weight, bit) {
  const N = masks.length, out = new Uint8Array(n),
    P = new Float32Array(N << 18).fill(.5), seen = new Uint8Array(N << 18),
    W = new Float64Array(N << 8).fill(weight),
    S = new Float64Array(N), I = new Int32Array(N), H = new Int32Array(N), L = new Float64Array(4096);
  // ln(p / (1 - p)) by summing its slope outwards from p = 1/2.
  for (let i = 2048, v = 0; i < 4095; L[4096 - i] = -v) {
    v += 4096 / ((i + .5) * (4095.5 - i));
    L[++i] = v;
  }
  for (let at = 0; at < n; at++) {
    for (let k = 0; k < N; k++) {
      let h = 0;
      for (let j = 0; j < 8; j++) if (masks[k] >> j & 1) {
        h = Math.imul(h ^ out[at - j - 1] + 1, 0x2c1b3c6d + j * 2);
        h ^= h >>> 15;
      }
      H[k] = h;
    }
    let c = 1;
    while (c < 256) {
      let sum = 0;
      for (let k = 0; k < N; k++) {
        const h = Math.imul(H[k] + Math.imul(c, 0x9e3779b1), 0x85ebca6b);
        const i = I[k] = k << 18 | (h ^ h >>> 13) & 262143;
        sum += W[c * N + k] * (S[k] = L[P[i] * 4096 | 0]);
      }
      // e^-sum as (1 - sum / 1024)^1024.
      let e = 1 - sum / 1024;
      for (let k = 0; k < 10; k++) e *= e;
      let p = 1 / (1 + e);
      p = p < .0002 ? .0002 : p > .9998 ? .9998 : p;
      const b = bit(p);
      for (let k = 0; k < N; k++) {
        const i = I[k];
        W[c * N + k] += (b - p) * rate * S[k];
        const q = P[i] + (b - P[i]) / (seen[i] + offset);
        P[i] = q < .001 ? .001 : q > .999 ? .999 : q;
        if (seen[i] < limit) seen[i]++;
      }
      c += c + b;
    }
    out[at] = c;
  }
  return out;
}

// Read n bytes from the arithmetic-coded stream in b that starts at i.
export function unpack(b, i, n, ...settings) {
  let low = 0, high = 0, x = 0;
  return model(n, ...settings, p => {
    // Shift in whole bytes once both ends agree on them. Starts with four.
    while (!((low ^ high) >>> 24)) {
      low = low << 8 >>> 0;
      high = (high << 8 | 255) >>> 0;
      x = (x << 8 | b[i++]) >>> 0;
    }
    const mid = low + Math.floor((high - low) * p);
    if (x <= mid) { high = mid; return 1; }
    low = mid + 1;
    return 0;
  });
}
