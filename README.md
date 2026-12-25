[![make.fun](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36) [![rank](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36/kampungamanah/whitespace-b33/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36) [![reward](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36/kampungamanah/whitespace-b33/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36)

# Whitespace Squeezer

Fastest Node 22 whitespace normalizer for the make.fun bounty above.
`main.ts` (run as `node main.ts`, no arguments) reads the single file in
`MAKEFUN_INPUT_DIR` (fallback `/input`) and writes the normalized bytes to
the same id with a `.out` suffix in `MAKEFUN_OUTPUT_DIR` (fallback
`/output`). Every run of spaces/tabs collapses to one space, each line is
trimmed, LFs and all other bytes are preserved exactly, and no trailing
newline is added.

## Approach

Byte-level, no decoding: only space (32), tab (9) and LF (10) are special
(named `SPACE`/`TAB`/`LF` in `main.ts`, with the invariant that every
other byte is ordinary content), so Unicode spaces, VT, FF, U+2028/U+2029
and a BOM pass through untouched as ordinary content. The output is never longer than the input, so the
transform runs in place in the input `Buffer` with no second allocation.

Two phases in one pass. Phase 1 scans the already-clean prefix without
writing (single spaces between content, no tabs, no blank beside an LF);
a fully clean file is written back untouched, and a lone trailing space
on the last line is handled by shortening the buffer by one. At the first
byte that needs changing, phase 2 takes over from that byte with the
write cursor already positioned, carrying a pending-space state so a run
is emitted as one space only when more content follows on the same line.
Long blank runs cost one cheap iteration per byte, never quadratic work.

## Verification

`node test.mjs <kit>/examples` — 20,389 checks passed: 20,000 seeded fuzz
cases against an independent line/word reference (alphabet includes tabs,
mixed runs, empty lines, NBSP, VT, FF, U+0085, U+2028, U+2029, BOM,
accents, CJK, emoji), 40 deterministic edge cases (empty file, blanks
only, no trailing LF, 200,000-blank runs, BOM at start, quoted blanks,
literal `\t`), 8.7 MB and 50 MB files, 340 end-to-end spawns of `main.ts`
through the input/output directories, and all 6 kit public examples
byte-for-byte.

## Benchmark

`node bench.mjs <kit>/examples/input/p1-practice.in` compares 8 original
variants on eight 2 MB synthetic mixes (clean, tabs, tables, blank lines,
short words, unicode, code, long runs) plus the 2.8 MB practice file,
interleaved with rotating order; figures are sums of per-corpus medians
on a shared, noisy machine, so read them as relative:

| variant | total median |
|---|---|
| byte pass in place | 74.4 ms |
| **scan clean prefix + byte pass (shipped)** | **74.7 ms** |
| byte pass, one state variable | 123.0 ms |
| classification table | 148.7 ms |
| 4-byte SWAR fast path | 244.0 ms |
| native `includes` probe + byte pass | 261.3 ms |
| latin1 string + two regexes | 429.8 ms |
| split lines/words and join | 1238.8 ms |

The shipped variant ties the plain byte pass overall and wins where the
hidden tests lean clean (clean text 4.0 ms vs 10.6 ms, short words 3.2 ms
vs 6.8 ms per 2 MB), because a clean prefix is scanned without stores.
The `includes` probe was rejected: native substring search over the whole
file cost far more than the byte pass it tried to skip. Standard library
only, deterministic, no network.
