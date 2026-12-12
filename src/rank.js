// Leaderboards over aggregate() groups.

/** Linear-interpolated percentile (p in 0..1) of numbers. */
export function percentile(values, p) {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/** Percent rank 0..1 of x among values (mid-rank for ties); 0.5 when only one value. */
function pctRank(x, values) {
  if (values.length < 2) return 0.5;
  const below = values.filter((v) => v < x).length;
  const equal = values.filter((v) => v === x).length;
  return (below + (equal - 1) / 2) / (values.length - 1);
}

/** x scaled against the best of values: best = 1, others in proportion; 0..1. */
function ratioToBest(x, values, lowerBetter) {
  if (lowerBetter) {
    const best = Math.min(...values);
    if (x === best) return 1;
    return best <= 0 ? 0 : best / x;
  }
  const best = Math.max(...values);
  if (x === best) return 1;
  return best <= 0 ? 1 : Math.max(0, x) / best;
}

const byNameLast = (a, b) =>
  (a.name === 'unknown') - (b.name === 'unknown') || b.commits - a.commits || a.name.localeCompare(b.name);

function board(id, title, definition, groups, metric, dir) {
  const rows = groups.filter((g) => g[metric] !== null && g[metric] !== undefined);
  if (!rows.length) return null;
  rows.sort((a, b) => (dir === 'asc' ? a[metric] - b[metric] : b[metric] - a[metric]) || byNameLast(a, b));
  return {
    id,
    title,
    definition,
    metric,
    entries: rows.map((g, i) => ({ rank: i + 1, name: g.name, value: g[metric], commits: g.commits })),
  };
}

export function rank(groups, { minCommits = 10 } = {}) {
  const eligible = groups.filter((g) => g.commits >= minCommits);
  const notEnoughData = groups
    .filter((g) => g.commits < minCommits)
    .map((g) => ({ name: g.name, commits: g.commits }))
    .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));

  const boards = [];

  // Best overall
  const metrics = [
    { get: (g) => g.errorRate, lowerBetter: true },
    { get: (g) => g.toolErrorRate, lowerBetter: true },
    { get: (g) => g.linesChangedCappedPerCommit ?? null, lowerBetter: false },
    { get: (g) => g.outputTokensPerCommit ?? null, lowerBetter: true },
  ];
  // With fewer than 3 groups a percentile rank (and plain min-max) is only ever 0 or 1, so a 2-2 split
  // of wins ties at 50. Then each metric is scaled against the best value instead (best = 1).
  const usePercentile = eligible.length >= 3;
  const scored = eligible.map((g) => {
    const parts = [];
    for (const m of metrics) {
      const x = m.get(g);
      if (x === null || x === undefined) continue;
      const all = eligible.map(m.get).filter((v) => v !== null && v !== undefined);
      if (usePercentile) {
        const p = pctRank(x, all);
        parts.push(m.lowerBetter ? 1 - p : p);
      } else parts.push(ratioToBest(x, all, m.lowerBetter));
    }
    const score = parts.length ? (100 * parts.reduce((a, b) => a + b, 0)) / parts.length : null;
    return { ...g, score };
  });
  const what =
    'error rate (lower better), tool error rate (lower better), lines changed per commit (higher better, each commit capped at the 95th percentile) and output tokens per commit (lower better). Metrics with no data are skipped.';
  const overall = board(
    'best-overall',
    'Best overall',
    usePercentile
      ? `Mean percentile rank (0-100) across ${what}`
      : `Fewer than 3 groups, so not percentiles: mean of each metric scaled to the best group (best = 100, others in proportion) across ${what}`,
    scored,
    'score',
    'desc',
  );
  if (overall) boards.push(overall);

  const output = [...eligible].sort(
    (a, b) => (b.linesChangedCapped ?? b.linesChanged) - (a.linesChangedCapped ?? a.linesChanged) || byNameLast(a, b),
  );
  if (output.length)
    boards.push({
      id: 'most-output',
      title: 'Most output',
      definition: 'Lines changed (added plus deleted), each commit capped at the 95th percentile of commit sizes so a generated file cannot win; commits shown alongside.',
      metric: 'linesChangedCapped',
      entries: output.map((g, i) => ({ rank: i + 1, name: g.name, value: g.linesChangedCapped ?? g.linesChanged, commits: g.commits, linesChanged: g.linesChanged })),
    });

  for (const b of [
    board('fewest-errors', 'Fewest errors', 'Share of commits reverted, or fixed by another session within 72 hours (lower is better).', eligible, 'errorRate', 'asc'),
    board('most-reliable-tools', 'Most reliable tools', 'Share of tool calls that returned an error, from transcripts (lower is better).', eligible, 'toolErrorRate', 'asc'),
    board(
      'most-efficient',
      'Most efficient',
      'Output tokens per commit, from transcripts (lower is better). Fresh input (input plus cache writes) and cache reads are shown, not ranked.',
      eligible,
      'outputTokensPerCommit',
      'asc',
    ),
  ])
    if (b) boards.push(b);

  // extra columns for the efficiency board
  const eff = boards.find((b) => b.id === 'most-efficient');
  if (eff) {
    const byName = new Map(eligible.map((g) => [g.name, g]));
    for (const e of eff.entries) {
      e.freshInputPerCommit = byName.get(e.name).freshInputPerCommit ?? null;
      e.cacheReadPerCommit = byName.get(e.name).cacheReadPerCommit ?? null;
    }
  }

  return { boards, notEnoughData, minCommits };
}
