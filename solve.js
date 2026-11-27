// A fast drop-in for makefun-diff 1.0.0: run(input) returns make.fun's own patch of { old, new },
// byte for byte, by the same rule the reference states in its header — the common prefix of lines
// kept, then the common suffix of the lines left, and between them Myers's greedy search exactly as
// the reference runs it (furthest point into the old text per diagonal, the deletion winning a tie,
// no move past either text's end, no edge diagonal pruned, every run of equal lines followed as far
// as it goes, the first path to reach both ends the script), and the same patch layout after it.
//
// The speed comes from the machinery, not the rule: the middle lines are interned to small integers
// in typed arrays, the search keeps only the furthest old position per diagonal per level (packed
// Int32Array snapshots, -1 where the reference holds no path), and the winning path's components are
// recovered by replaying the reference's own choice rule backwards over the snapshots. No path
// objects, no linked lists, no per-step allocation in the hot loop.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * The edit runs of the middle slices a[a0..a1) into b[b0..b1), as a flat [kind, count, ...] list in
 * order. The two slices' lines are interned through one map so equality is an integer compare.
 */
function editRuns(a, a0, a1, b, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  const ids = new Map();
  let nextId = 0;
  const A = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const line = a[a0 + i];
    let id = ids.get(line);
    if (id === undefined) { id = nextId++; ids.set(line, id); }
    A[i] = id;
  }
  const B = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const line = b[b0 + i];
    let id = ids.get(line);
    if (id === undefined) { id = nextId++; ids.set(line, id); }
    B[i] = id;
  }

  // Forward pass. levels[d] is an Int32Array of length 2d + 5 holding, at index k + d + 2 for each
  // diagonal k of level d, the furthest count of old lines a path of d edits reaches on k after its
  // run of equal lines, or -1 where the reference holds no path on that diagonal. The two padding
  // slots at each end read as -1, which is exactly the reference's "no path" for the diagonals one
  // step out of a level's range.
  const levels = [];
  const first = new Int32Array(5).fill(-1);
  let x0 = 0;
  while (x0 < n && x0 < m && A[x0] === B[x0]) x0++;
  first[2] = x0;
  levels.push(first);
  let winD = 0;
  let winK = 0;
  if (!(x0 >= n && x0 >= m)) {
    let found = false;
    for (let d = 1; d <= n + m && !found; d++) {
      const prev = levels[d - 1];
      const cur = new Int32Array(2 * d + 5).fill(-1);
      levels.push(cur);
      for (let pos = 2; pos <= 2 * d + 2; pos += 2) {
        const k = pos - d - 2;
        const pxDel = prev[pos - 2];
        const pxIns = prev[pos];
        const delOK = pxDel !== -1 && pxDel < n;
        const insOK = pxIns !== -1 && pxIns - k <= m;
        if (!delOK && !insOK) continue;
        // The choice between the two candidate paths, in consumed-old-line counts: pxDel + 1 is
        // where the deletion lands, pxIns is where the insertion leaves the path, and the deletion
        // is taken whenever its landing point is at least as far — the reference's rule that the
        // path reaching furthest into the old text wins, the deletion winning an exact tie.
        let cx = delOK && (!insOK || pxDel + 1 >= pxIns) ? pxDel + 1 : pxIns;
        let cy = cx - k;
        while (cx < n && cy < m && A[cx] === B[cy]) { cx++; cy++; }
        cur[pos] = cx;
        if (cx >= n && cy >= m) { winD = d; winK = k; found = true; break; }
      }
    }
    if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');
  }

  // Backtrack: walk the winning path down from level winD, replaying the reference's choice rule on
  // the snapshots to learn each level's edit, and each level's run of kept lines from the distance
  // the path travelled along its diagonal. Ops are collected in reverse as flat [kind, count] pairs.
  const ops = [];
  let k = winK;
  let x = n;
  for (let d = winD; d >= 1; d--) {
    const prev = levels[d - 1];
    const pos = k + d + 2;
    const pxDel = prev[pos - 2];
    const pxIns = prev[pos];
    const delOK = pxDel !== -1 && pxDel < n;
    const insOK = pxIns !== -1 && pxIns - k <= m;
    let xPre;
    let isDel;
    if (delOK && (!insOK || pxDel + 1 >= pxIns)) { xPre = pxDel + 1; isDel = true; }
    else { xPre = pxIns; isDel = false; }
    const snake = x - xPre;
    if (snake > 0) ops.push(KEEP, snake);
    if (isDel) { ops.push(DEL, 1); x = xPre - 1; k -= 1; }
    else { ops.push(INS, 1); x = xPre; k += 1; }
  }
  if (x > 0) ops.push(KEEP, x);

  // Reverse the ops into script order, merging neighbours of one kind into a single run.
  const runs = [];
  for (let i = ops.length - 2; i >= 0; i -= 2) {
    const kind = ops[i];
    const count = ops[i + 1];
    if (runs.length >= 2 && runs[runs.length - 2] === kind) runs[runs.length - 1] += count;
    else runs.push(kind, count);
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }: its patch, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push(KEEP, prefix);
  const mid = editRuns(a, prefix, n - suffix, b, prefix, m - suffix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const count = runs[i + 1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it: its op, the line, and "%" on a line of its own when it had no
  // newline — only a text's last line can lack one.
  const aBare = n > 0 && !a[n - 1].endsWith('\n');
  const bBare = m > 0 && !b[m - 1].endsWith('\n');
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const firstC = h[0];
    const lastC = h[h.length - 1];
    const oldStart = Math.max(0, firstC.o - CONTEXT);
    const newStart = firstC.p - (firstC.o - oldStart);
    const after = Math.min(CONTEXT, n - (lastC.o + lastC.dels));
    const oldEnd = lastC.o + lastC.dels + after;
    const newEnd = lastC.p + lastC.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(at === n - 1 && aBare ? `=${a[at]}\n%\n` : `=${a[at]}`);
      for (let i = 0; i < c.dels; i++) { const idx = c.o + i; out.push(idx === n - 1 && aBare ? `-${a[idx]}\n%\n` : `-${a[idx]}`); }
      for (let i = 0; i < c.ins; i++) { const idx = c.p + i; out.push(idx === m - 1 && bBare ? `+${b[idx]}\n%\n` : `+${b[idx]}`); }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(at === n - 1 && aBare ? `=${a[at]}\n%\n` : `=${a[at]}`);
  }
  return out.join('');
}
