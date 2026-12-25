import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

// Whitespace Squeezer: collapse every run of spaces/tabs to one space and
// trim both ends of every line, preserving LFs and all other bytes exactly.
//
// The output is never longer than the input, so the work is done in place
// in the input Buffer. Only three byte values are special (space 32,
// tab 9, LF 10); every other byte of the UTF-8 text, including the bytes
// of Unicode spaces, VT, FF and a BOM, is ordinary content and is copied
// unchanged. Working on bytes avoids decoding entirely.
//
// Phase 1 scans the already-clean prefix without writing: single spaces
// between content, no tabs, no blank beside an LF. A fully clean file is
// written back untouched. At the first byte that needs changing, phase 2
// takes over from that byte with the write cursor already positioned.

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inputDir)[0];
const buf = readFileSync(inputDir + '/' + name);
const n = buf.length;

// Phase 1: state 0 = line start, 1 = content, 2 = after one space.
let state = 0;
let r = 0;
for (; r < n; r++) {
  const c = buf[r];
  if (c > 32) { state = 1; continue; }
  if (c === 32) {
    if (state !== 1) break; // leading or repeated space
    state = 2;
    continue;
  }
  if (c === 10) {
    if (state === 2) break; // trailing space before LF
    state = 0;
    continue;
  }
  if (c === 9) break; // a tab always becomes a space or is trimmed
  state = 1; // VT, FF and other control bytes are ordinary content
}

let out;
if (r === n) {
  // Clean, except possibly one trailing space on the last line.
  out = state === 2 ? buf.subarray(0, n - 1) : buf;
} else {
  // Phase 2: writing pass. If phase 1 stopped after a single space, that
  // space is still pending: the write cursor sits on it and it is emitted
  // only if more content follows on the same line.
  let w = state === 2 ? r - 1 : r;
  let started = state !== 0 ? 1 : 0;
  let pending = state === 2 ? 1 : 0;
  for (; r < n; r++) {
    const c = buf[r];
    if (c > 32) {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c;
      started = 1;
    } else if (c === 32 || c === 9) {
      if (started) pending = 1;
    } else if (c === 10) {
      buf[w++] = 10;
      started = 0;
      pending = 0;
    } else {
      if (pending) { buf[w++] = 32; pending = 0; }
      buf[w++] = c;
      started = 1;
    }
  }
  out = buf.subarray(0, w);
}

const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync(outputDir + '/' + outName, out);
