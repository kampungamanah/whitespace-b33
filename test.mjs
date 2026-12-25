// Correctness tests: an independent line/word reference, deterministic
// edge cases, seeded fuzz against the bench copy of the shipped algorithm,
// and end-to-end spawns of main.ts through MAKEFUN_INPUT_DIR/OUTPUT_DIR.
// Usage: node test.mjs [kit-examples-dir]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanThenByte } from './bench.mjs';

function reference(buf) {
  return Buffer.from(
    buf.toString('utf8').split('\n')
      .map((line) => line.split(/[ \t]+/).filter((w) => w !== '').join(' '))
      .join('\n'),
    'utf8',
  );
}

let checks = 0;
function expectEqual(got, want, label) {
  checks++;
  if (!got.equals(want)) {
    throw new Error(`${label}\n got ${JSON.stringify(got.toString())}\nwant ${JSON.stringify(want.toString())}`);
  }
}

const edges = [
  '', ' ', '\t', '   \t  ', '\n', '\n\n\n', 'a', ' a ', '\ta\tb\t', 'a  b',
  'a\t\tb', 'a \t b', '  \n  \n', 'a\n\n\nb', 'a\n\n\nb\n', 'a \n b ',
  'a\n   ', '   \na', '"  "', '\\t', 'a\\tb', '\uFEFF a', '\uFEFF',
  ' \u00A0 ', '\u00A0\u00A0', 'a\u000B b', 'a\u000C\tb', ' \u2028 ', ' \u2029 ',
  ' \u0085 ', ' \u3000 ', ' \u200B ', 'café  東京\t😀', 'Ωμέγα  α',
  'x' + ' '.repeat(200000) + 'y', 'x' + ' \t'.repeat(100000) + 'y\n',
  ' '.repeat(200000), '\n'.repeat(1000), 'a '.repeat(50000),
  ' word'.repeat(20000) + '   ', '\t'.repeat(999) + 'end',
];
for (const [i, s] of edges.entries()) {
  const buf = Buffer.from(s, 'utf8');
  expectEqual(scanThenByte(Buffer.from(buf)), reference(buf), `edge ${i}`);
}

// Seeded fuzz over an alphabet mixing blanks, LFs, ordinary text and the
// characters that must NOT be treated as blanks or line ends.
let seed = 0x9e3779b9;
const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const alphabet = ['a', 'bb', ' ', '  ', '\t', '\t ', ' \t', '\n', '\n\n', 'word',
  '\u00A0', '\u000B', '\u000C', '\u2028', '\u2029', '\u0085', '\uFEFF', 'é',
  '東', '😀', '"', '\\t', 'x'.repeat(37), ' '.repeat(53), '\t'.repeat(29)];
const FUZZ = 20000;
const spawned = [];
for (let i = 0; i < FUZZ; i++) {
  const parts = [];
  const len = Math.floor(rand() * 60);
  for (let j = 0; j < len; j++) parts.push(alphabet[Math.floor(rand() * alphabet.length)]);
  const buf = Buffer.from(parts.join(''), 'utf8');
  expectEqual(scanThenByte(Buffer.from(buf)), reference(buf), `fuzz ${i}`);
  if (i % 67 === 0) spawned.push(buf);
}

// One large mixed file (~8.7 MB, the largest hidden-test size) and one
// at the brief's 50 MB bound, checked against the reference.
for (const target of [8_700_000, 50_000_000]) {
  const chunk = Buffer.from('  alpha\t beta   gamma\t\tdelta  \n\n\téclair 東京  😀 \u00A0 x\t\n');
  const big = Buffer.alloc(target);
  for (let off = 0; off < target; off += chunk.length) chunk.copy(big, off);
  expectEqual(scanThenByte(Buffer.from(big)), reference(big), `big ${target}`);
}

// End-to-end: spawn main.ts exactly as the grader does (no arguments,
// one file in the input dir, answer in the output dir).
function runMain(input, label) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-'));
  const inDir = join(dir, 'in'), outDir = join(dir, 'out');
  execFileSync('mkdir', ['-p', inDir, outDir]);
  writeFileSync(join(inDir, 'case1.in'), input);
  execFileSync(process.execPath, [new URL('./main.ts', import.meta.url).pathname], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir },
  });
  const names = readdirSync(outDir);
  if (names.length !== 1 || names[0] !== 'case1.out') throw new Error(`${label}: output names ${names}`);
  return readFileSync(join(outDir, 'case1.out'));
}
for (const [i, buf] of spawned.entries()) {
  expectEqual(runMain(buf, `spawn ${i}`), reference(buf), `spawn ${i}`);
}
for (const [i, s] of edges.entries()) {
  const buf = Buffer.from(s, 'utf8');
  expectEqual(runMain(buf, `spawn-edge ${i}`), reference(buf), `spawn-edge ${i}`);
}

// Kit public examples, when the examples directory is passed.
if (process.argv[2]) {
  const ex = process.argv[2];
  for (const f of readdirSync(join(ex, 'input')).sort()) {
    const input = readFileSync(join(ex, 'input', f));
    const want = readFileSync(join(ex, 'reference', f.replace(/\.in$/, '.out')));
    expectEqual(runMain(input, f), want, `example ${f}`);
  }
}
console.log(`all ${checks} checks passed (${FUZZ} fuzz, ${spawned.length + edges.length} spawns)`);
