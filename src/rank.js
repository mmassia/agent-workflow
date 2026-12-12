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
  const capLines = percentile(
    eligible.map((g) => g.linesChangedPerCommit).filter((v) => v !== null),
    0.95,
  );
  const capped = (g) => (g.linesChangedPerCommit === null ? null : Math.min(g.linesChangedPerCommit, capLines));
  const metrics = [
    { get: (g) => g.errorRate, lowerBetter: true },
    { get: (g) => g.toolErrorRate, lowerBetter: true },
    { get: capped, lowerBetter: false },
    { get: (g) => g.tokensPerCommit, lowerBetter: true },
  ];
  const scored = eligible.map((g) => {
    const parts = [];
    for (const m of metrics) {
      const x = m.get(g);
      if (x === null || x === undefined) continue;
      const all = eligible.map(m.get).filter((v) => v !== null && v !== undefined);
      const p = pctRank(x, all);
      parts.push(m.lowerBetter ? 1 - p : p);
    }
    const score = parts.length ? (100 * parts.reduce((a, b) => a + b, 0)) / parts.length : null;
    return { ...g, score };
  });
  const overall = board(
    'best-overall',
    'Best overall',
    'Mean percentile (0-100) across error rate (lower better), tool error rate (lower better), lines changed per commit (higher better, capped at the 95th percentile) and tokens per commit (lower better). Metrics with no data are skipped.',
    scored,
    'score',
    'desc',
  );
  if (overall) boards.push(overall);

  const output = [...eligible].sort(
    (a, b) => b.commits - a.commits || b.linesChanged - a.linesChanged || byNameLast(a, b),
  );
  if (output.length)
    boards.push({
      id: 'most-output',
      title: 'Most output',
      definition: 'Commits, then lines changed (added plus deleted).',
      metric: 'commits',
      entries: output.map((g, i) => ({ rank: i + 1, name: g.name, value: g.commits, commits: g.commits, linesChanged: g.linesChanged })),
    });

  for (const b of [
    board('fewest-errors', 'Fewest errors', 'Share of commits that were reverted or fixed up soon after (lower is better).', eligible, 'errorRate', 'asc'),
    board('most-reliable-tools', 'Most reliable tools', 'Share of tool calls that returned an error, from transcripts (lower is better).', eligible, 'toolErrorRate', 'asc'),
    board('most-efficient', 'Most efficient', 'Tokens (input, output and cache) per commit, from transcripts (lower is better).', eligible, 'tokensPerCommit', 'asc'),
  ])
    if (b) boards.push(b);

  return { boards, notEnoughData, minCommits };
}
