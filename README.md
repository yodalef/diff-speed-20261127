# Diff two texts faster

A fast drop-in for makefun-diff 1.0.0: `solve.js` exports `run(input)`, which returns make.fun's own
patch of the case's input `{ old, new }` byte for byte — the same greedy Myers search with
make.fun's deletion-wins tie-break, the same prefix/suffix trim, the same patch layout — computed
with interned line ids in typed arrays and packed per-level snapshots instead of path objects, and
`main.ts` is the standard driver that answers every case in `/input/cases.json` into
`/output/answers.json`.

An entry for the make.fun bounty **Diff two texts faster, 27 November 2026**.

![Competition](https://make.fun/badge/diff-speed-01-run-20261126.svg)
![My rank](https://make.fun/badge/diff-speed-01-run-20261126/yodalef/diff-speed-20261127/rank.svg)
![Reward](https://make.fun/badge/diff-speed-01-run-20261126/yodalef/diff-speed-20261127/reward.svg)

[View the bounty on make.fun](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
