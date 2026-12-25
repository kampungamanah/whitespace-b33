// Benchmarks several original implementations on synthetic mixes that
// resemble the hidden-test kinds, plus the kit practice file when present.
// Usage: node bench.mjs [practice.in]
import { readFileSync } from 'node:fs';

export function reference(buf) {
  const text = buf.toString('utf8');
  return Buffer.from(
    text.split('\n').map((line) => line.split(/[ \t]+/).filter(Boolean).join(' ')).join('\n'),
    'utf8',
  );
}

// Variant A: single byte pass, in place (output never grows).
export function byteInPlace(buf) {
  let w = 0, started = 0, pending = 0;
  const n = buf.length;
  for (let r = 0; r < n; r++) {
    const c = buf[r];
    if (c > 32) {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c; started = 1;
    } else if (c === 32 || c === 9) {
      if (started) pending = 1;
    } else if (c === 10) {
      buf[w++] = 10; started = 0; pending = 0;
    } else {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c; started = 1;
    }
  }
  return buf.subarray(0, w);
}

// Variant B: byte pass with a classification table.
const CLS = new Uint8Array(256);
CLS[9] = 1; CLS[32] = 1; CLS[10] = 2;
export function byteTable(buf) {
  const out = Buffer.allocUnsafe(buf.length);
  let w = 0, started = 0, pending = 0;
  for (let r = 0; r < buf.length; r++) {
    const c = buf[r], k = CLS[c];
    if (k === 0) {
      if (pending) { out[w++] = 32; pending = 0; }
      out[w++] = c; started = 1;
    } else if (k === 1) {
      if (started) pending = 1;
    } else {
      out[w++] = 10; started = 0; pending = 0;
    }
  }
  return out.subarray(0, w);
}

// Variant C: latin1 string + two regular expressions.
export function regexLatin1(buf) {
  let s = buf.toString('latin1');
  s = s.replace(/[ \t]{2,}|\t/g, ' ');
  s = s.replace(/ ?\n ?/g, '\n');
  if (s.charCodeAt(0) === 32) s = s.slice(1);
  if (s.charCodeAt(s.length - 1) === 32) s = s.slice(0, -1);
  return Buffer.from(s, 'latin1');
}

// Variant D: native clean-text probe, then the byte pass.
export function probeThenByte(buf) {
  const n = buf.length;
  if (n > 0 && buf[0] !== 32 && buf[n - 1] !== 32 &&
      !buf.includes(9) && !buf.includes('  ') &&
      !buf.includes(' \n') && !buf.includes('\n ')) {
    return buf;
  }
  return byteInPlace(buf);
}

// Variant E: 4-byte SWAR fast path over clean stretches, byte fallback.
export function swar4(buf) {
  const n = buf.length;
  let w = 0, started = 0, pending = 0, r = 0;
  const words = (buf.byteOffset % 4 === 0)
    ? new Uint32Array(buf.buffer, buf.byteOffset, n >> 2) : null;
  const has = (x, v) => { const y = x ^ v; return ((y - 0x01010101) & ~y & 0x80808080) !== 0; };
  while (r < n) {
    if (words && r + 4 <= n && (r & 3) === 0) {
      const x = words[r >> 2];
      if (!has(x, 0x20202020) && !has(x, 0x09090909) && !has(x, 0x0a0a0a0a)) {
        if (pending) { buf[w++] = 32; pending = 0; }
        if (w !== r) { buf[w] = buf[r]; buf[w + 1] = buf[r + 1]; buf[w + 2] = buf[r + 2]; buf[w + 3] = buf[r + 3]; }
        w += 4; r += 4; started = 1;
        continue;
      }
    }
    const c = buf[r++];
    if (c > 32 || (c !== 32 && c !== 9 && c !== 10)) {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c; started = 1;
    } else if (c === 10) {
      buf[w++] = 10; started = 0; pending = 0;
    } else if (started) pending = 1;
  }
  return buf.subarray(0, w);
}

// Variant F: lines/words split and join on the decoded string.
export function splitJoin(buf) {
  return reference(buf);
}

// Variant G: byte pass with one state variable instead of two flags.
export function byteState(buf) {
  let w = 0, state = 0; // 0 line start, 1 content, 2 pending space
  const n = buf.length;
  for (let r = 0; r < n; r++) {
    const c = buf[r];
    if (c > 32) {
      if (state === 2) buf[w++] = 32;
      buf[w++] = c; state = 1;
    } else if (c === 32 || c === 9) {
      if (state === 1) state = 2;
    } else if (c === 10) {
      buf[w++] = 10; state = 0;
    } else {
      if (state === 2) buf[w++] = 32;
      buf[w++] = c; state = 1;
    }
  }
  return buf.subarray(0, w);
}

// Variant H: scan the already-clean prefix without writing; switch to the
// writing byte pass at the first byte that needs changing. A fully clean
// file is written back untouched.
export function scanThenByte(buf) {
  const n = buf.length;
  let state = 0, r = 0; // 0 line start, 1 content, 2 after one space
  for (; r < n; r++) {
    const c = buf[r];
    if (c > 32) { state = 1; continue; }
    if (c === 32) {
      if (state !== 1) break;
      state = 2; continue;
    }
    if (c === 10) {
      if (state === 2) break;
      state = 0; continue;
    }
    if (c === 9) break;
    state = 1; // VT, FF and any other control byte are ordinary text
  }
  if (r === n) return state === 2 ? buf.subarray(0, n - 1) : buf;
  let w = state === 2 ? r - 1 : r;
  let started = state !== 0 ? 1 : 0;
  let pending = state === 2 ? 1 : 0;
  for (; r < n; r++) {
    const c = buf[r];
    if (c > 32) {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c; started = 1;
    } else if (c === 32 || c === 9) {
      if (started) pending = 1;
    } else if (c === 10) {
      buf[w++] = 10; started = 0; pending = 0;
    } else {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c; started = 1;
    }
  }
  return buf.subarray(0, w);
}

function corpus() {
  const parts = [];
  const rep = (s, bytes) => Buffer.from(s.repeat(Math.ceil(bytes / Buffer.byteLength(s))));
  parts.push(['clean', rep('the quick brown fox jumps over a lazy dog near the river bank\n', 2e6)]);
  parts.push(['tabs', rep('alpha\tbeta\tgamma\tdelta\tepsilon\tzeta\ttheta\ttheta\n', 2e6)]);
  parts.push(['tables', rep('name          count     price      total   \nitem-042      17        1299       22083   \n', 2e6)]);
  parts.push(['blank-lines', rep('\n   \n\t\nword one  \n\n  two words here\t \n', 2e6)]);
  parts.push(['short-words', rep('a bb c dd e ff g hh i jj k ll m nn o pp\n', 2e6)]);
  parts.push(['unicode', rep('café naïve — 東京 テスト Ωμέγα 😀 \u00a0 mot  suivant\tfin\n', 2e6)]);
  parts.push(['code', rep('\t\tconst value = compute(alpha,  beta);\n    return value +  offset;   \n', 2e6)]);
  parts.push(['long-runs', rep('start' + ' '.repeat(5000) + 'middle' + ' \t'.repeat(2500) + 'end\n', 2e6)]);
  if (process.argv[2]) parts.push(['practice', readFileSync(process.argv[2])]);
  return parts;
}

const variants = [
  ['byte-in-place', byteInPlace],
  ['byte-state', byteState],
  ['scan+byte', scanThenByte],
  ['probe+byte', probeThenByte],
  ['byte-table', byteTable],
  ['regex-latin1', regexLatin1],
  ['swar4', swar4],
  ['split-join', splitJoin],
];

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
const data = corpus();
for (const [name, buf] of data) {
  const want = reference(buf);
  for (const [vname, fn] of variants) {
    const got = fn(Buffer.from(buf));
    if (!got.equals(want)) throw new Error(`${vname} wrong on ${name}`);
  }
}
console.log('all variants correct on', data.map(([n, b]) => `${n}=${b.length}B`).join(' '));

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
// Interleave variants within each corpus and rotate order per round so
// machine noise is shared; report per-corpus medians and their sum.
const sums = new Map(variants.map(([n]) => [n, 0]));
for (const [name, buf] of data) {
  const ts = new Map(variants.map(([n]) => [n, []]));
  for (let round = 0; round < 11; round++) {
    const order = variants.map((_, i) => variants[(i + round) % variants.length]);
    for (const [vname, fn] of order) {
      const copy = Buffer.from(buf);
      const t0 = process.hrtime.bigint();
      fn(copy);
      ts.get(vname).push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
  }
  const row = [];
  for (const [vname] of variants) {
    const m = median(ts.get(vname));
    sums.set(vname, sums.get(vname) + m);
    row.push(`${vname}=${m.toFixed(1)}`);
  }
  console.log(name.padEnd(12), row.join(' '));
}
for (const [vname] of variants) console.log(`TOTAL ${vname.padEnd(14)} ${sums.get(vname).toFixed(1)} ms (sum of per-corpus medians)`);
}
