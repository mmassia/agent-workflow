// Render an analyze() result: terminal, markdown, json. No colour libraries.
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const tok = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : String(Math.round(v)));
const dash = (v, f) => (v === null || v === undefined ? '-' : f(v));

const FORMAT = {
  score: (v) => v.toFixed(1),
  commits: String,
  errorRate: pct,
  toolErrorRate: pct,
  tokensPerCommit: tok,
  outputTokensPerCommit: tok,
  linesChangedCapped: String,
};
const METRIC_LABEL = {
  score: 'Score',
  commits: 'Commits',
  errorRate: 'Error rate',
  toolErrorRate: 'Tool errors',
  tokensPerCommit: 'Tokens/commit',
  outputTokensPerCommit: 'Output/commit',
  linesChangedCapped: 'Lines (capped)',
};

export const noAgentCommits = (r) => `No agent commits found in ${r.repos.map((x) => x.name).join(', ')} since ${r.period.from}`;

const coverage = (r) => `Coverage: tokens from ${r.totals.tokenCommits} of ${r.totals.agentCommits} agent commits (transcripts + cache)`;
const reattr = (r) => `${r.totals.reattributed} commits re-attributed from transcripts`;

function boardRows(b, by) {
  const f = FORMAT[b.metric] || String;
  const name = by.charAt(0).toUpperCase() + by.slice(1);
  if (b.id === 'most-output')
    return { headers: ['#', name, 'Lines (capped)', 'Lines changed', 'Commits'], rows: b.entries.map((e) => [String(e.rank), e.name, String(e.value), String(e.linesChanged), String(e.commits)]) };
  if (b.id === 'most-efficient')
    return {
      headers: ['#', name, 'Output/commit', 'Fresh input/commit', 'Cache reads/commit', 'Commits'],
      rows: b.entries.map((e) => [String(e.rank), e.name, f(e.value), dash(e.freshInputPerCommit, tok), dash(e.cacheReadPerCommit, tok), String(e.commits)]),
    };
  return { headers: ['#', name, METRIC_LABEL[b.metric] || b.metric, 'Commits'], rows: b.entries.map((e) => [String(e.rank), e.name, f(e.value), String(e.commits)]) };
}

function detail(r) {
  const headers = ['Model', 'Commits', 'Lines +/-', 'Error rate', 'Tool errors', 'Output/commit', 'Fresh input/commit', 'Cache reads/commit'];
  const rows = r.models.map((g) => [
    g.name,
    String(g.commits),
    `+${g.linesAdded}/-${g.linesDeleted}`,
    dash(g.errorRate, pct),
    dash(g.toolErrorRate, pct),
    dash(g.outputTokensPerCommit, tok),
    dash(g.freshInputPerCommit, tok),
    dash(g.cacheReadPerCommit, tok),
  ]);
  return { headers, rows };
}

const mdTable = ({ headers, rows }) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((x) => `| ${x.join(' | ')} |`)].join('\n');

function textTable({ headers, rows }) {
  const w = headers.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i].length)));
  const line = (x) => x.map((c, i) => (i === 0 && headers[0] === '#' ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ').trimEnd();
  return [line(headers), line(w.map((n) => '-'.repeat(n))), ...rows.map(line)].join('\n');
}

const notEnough = (r) =>
  r.ranking.notEnoughData.length
    ? `Not enough data (fewer than ${r.ranking.minCommits} commits): ${r.ranking.notEnoughData.map((x) => `${x.name} (${x.commits})`).join(', ')}`
    : null;

export function renderMarkdown(r) {
  const out = ['# Agent workflow report', ''];
  out.push(`Period: ${r.period.from} to ${r.period.to} (${r.period.since})`, '');
  out.push(`Repos: ${r.repos.map((x) => `${x.name} (${x.agentCommits} agent, ${x.humanCommits} human)`).join(', ')}`, '');
  out.push(`Commits: ${r.totals.agentCommits} agent, ${r.totals.humanCommits} human`, '');
  if (!r.totals.agentCommits) return [...out, noAgentCommits(r), ''].join('\n');
  if (r.transcripts) out.push(coverage(r), '', reattr(r), '');
  for (const b of r.ranking.boards) out.push(`## ${b.title}`, '', b.definition, '', mdTable(boardRows(b, r.by)), '');
  const ne = notEnough(r);
  if (ne) out.push(ne, '');
  out.push('## By model', '', mdTable(detail(r)), '');
  if (r.insights.length) out.push('## Insights', '', ...r.insights.map((i) => `- ${i}`), '');
  if (r.warnings.length) out.push(...r.warnings, '');
  return out.join('\n');
}

export const renderJson = (r) => JSON.stringify(r, null, 2) + '\n';

export function renderTerminal(r, { color = false } = {}) {
  const bold = (s) => (color ? `\x1b[1m${s}\x1b[0m` : s);
  const dim = (s) => (color ? `\x1b[2m${s}\x1b[0m` : s);
  const out = [bold(`agent-workflow stats: ${r.period.from} to ${r.period.to} (${r.period.since})`)];
  out.push(`Repos: ${r.repos.map((x) => x.name).join(', ')}`);
  out.push(`Commits: ${r.totals.agentCommits} agent, ${r.totals.humanCommits} human`);
  if (!r.totals.agentCommits) return [...out, '', noAgentCommits(r), ''].join('\n');
  if (r.transcripts) out.push(coverage(r), reattr(r));
  for (const b of r.ranking.boards) out.push('', bold(b.title), dim(b.definition), textTable(boardRows(b, r.by)));
  const ne = notEnough(r);
  if (ne) out.push('', ne);
  out.push('', bold('By model'), textTable(detail(r)));
  if (r.insights.length) out.push('', bold('Insights'), ...r.insights.map((i) => `- ${i}`));
  if (r.warnings.length) out.push('', ...r.warnings);
  return out.join('\n') + '\n';
}
