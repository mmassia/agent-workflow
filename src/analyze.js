// The stats pipeline: commits -> transcripts (live + cache) -> attribution -> metrics -> ranking.
import { basename, resolve } from 'node:path';
import { readCommits, repoRoot } from './git.js';
import { aggregate } from './metrics.js';
import { rank } from './rank.js';
import { summarizeSessions, attributeCommits, commitEventsOf } from './transcripts.js';
import { loadCache, saveCache, cacheKey } from './cache.js';
import { UserError } from './errors.js';

const DAY = 86400000;
export const BY = ['provider', 'model', 'tool', 'effort'];

/** Pure. "30d", "12w" or "2026-01-01" -> {from, prevFrom, label, days}; previous period is the equal span before. */
export function parseSince(spec, now = Date.now()) {
  let from;
  let m;
  if ((m = /^(\d+)([dw])$/.exec(spec)) && Number(m[1]) > 0) from = now - Number(m[1]) * (m[2] === 'w' ? 7 : 1) * DAY;
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(spec))) from = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  if (!Number.isFinite(from) || from >= now) throw new UserError(`Invalid --since "${spec}": use 30d, 12w or a past date like 2026-01-01`);
  return { from, prevFrom: from - (now - from), label: spec, days: Math.max(1, Math.round((now - from) / DAY)) };
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const tok = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : String(Math.round(v)));

/** Pure. Up to three plain-English insights from model groups (current and previous period). */
export function insights(models, prevModels, minCommits, days) {
  const out = [];
  const real = models.filter((g) => g.commits >= minCommits && g.name !== 'unknown');
  const withErr = real.filter((g) => g.errorRate !== null);
  if (withErr.length >= 2) {
    const s = [...withErr].sort((a, b) => a.errorRate - b.errorRate || a.name.localeCompare(b.name));
    const lo = s[0];
    const hi = s[s.length - 1];
    if (hi.errorRate > lo.errorRate)
      out.push(`${hi.name} had an error rate of ${pct(hi.errorRate)} (${hi.commits} commits) against ${pct(lo.errorRate)} for ${lo.name} (${lo.commits} commits).`);
  }
  const withTok = real.filter((g) => g.outputTokensPerCommit !== null && g.outputTokensPerCommit !== undefined);
  if (withTok.length) {
    const c = [...withTok].sort((a, b) => a.outputTokensPerCommit - b.outputTokensPerCommit || a.name.localeCompare(b.name))[0];
    const fresh = c.freshInputPerCommit != null ? ` and ${tok(c.freshInputPerCommit)} fresh input` : '';
    out.push(`${c.name} wrote the fewest output tokens per commit: ${tok(c.outputTokensPerCommit)}${fresh}.`);
  }
  const prev = new Map(prevModels.map((g) => [g.name, g]));
  let best = null;
  for (const g of real) {
    const p = prev.get(g.name);
    if (!p || p.commits < minCommits || p.errorRate === null || g.errorRate === null) continue;
    const d = g.errorRate - p.errorRate;
    if (d > 0 && (!best || d > best.d)) best = { g, p, d };
  }
  if (best) out.push(`${best.g.name}'s error rate rose from ${pct(best.p.errorRate)} to ${pct(best.g.errorRate)} compared with the previous ${days} days.`);
  return out;
}

/**
 * Run the pipeline. cacheFile null = no cache read or write. Returns a plain,
 * JSON-safe result for report.js. Throws UserError for bad input.
 */
export async function analyze({ repos, since = '90d', by = 'model', minCommits = 10, transcripts = true, cacheFile = null, now = Date.now() }) {
  if (!BY.includes(by)) throw new UserError(`Unknown --by "${by}": use ${BY.join(', ')}`);
  const { from, prevFrom, label, days } = parseSince(since, now);

  const roots = new Map();
  for (const r of repos) {
    const root = repoRoot(resolve(r));
    if (!roots.has(root)) roots.set(root, basename(root));
  }
  const seen = new Set();
  const all = [];
  const repoStats = [];
  for (const [root, name] of roots) {
    let agent = 0;
    let human = 0;
    let commits;
    try {
      commits = readCommits(root, { since: new Date(prevFrom).toISOString() });
    } catch (e) {
      throw new UserError(e.message);
    }
    for (const c of commits) {
      if (seen.has(c.sha)) continue;
      seen.add(c.sha);
      all.push(c);
      if (c.time >= from) c.human ? human++ : agent++;
    }
    repoStats.push({ name, agentCommits: agent, humanCommits: human });
  }
  let current = all.filter((c) => c.time >= from);
  const previous = all.filter((c) => c.time < from);

  const trailerModel = new Map(current.map((c) => [c.sha, c.model]));
  let summaries = [];
  let cacheWarning = null;
  if (transcripts) {
    const ids = [...new Set(current.filter((c) => !c.human && c.session).map((c) => c.session))];
    const live = await summarizeSessions(ids);
    const byKey = new Map();
    let cached = { sessions: {}, attributions: {} };
    if (cacheFile) {
      cached = loadCache(cacheFile);
      const want = new Set(ids);
      for (const s of Object.values(cached.sessions)) if (want.has(s.session)) byKey.set(cacheKey(s.session, s.transcript), s);
    }
    for (const s of live) byKey.set(cacheKey(s.session, s.transcript), s);
    summaries = [...byKey.values()];

    current = attributeCommits(current, commitEventsOf(summaries));
    if (cacheFile) {
      // events are gone with the transcript: fall back to the attribution remembered by sha
      current = current.map((c) => {
        const a = !c.attributed && !c.human ? cached.attributions[c.sha] : null;
        return a ? { ...c, model: a.model, agent: a.agent, attributed: true } : c;
      });
      const attributions = {};
      for (const c of current) if (c.attributed) attributions[c.sha] = { model: c.model, agent: c.agent };
      if (live.length || Object.keys(attributions).length) {
        const r = saveCache(cacheFile, live, attributions);
        if (!r.ok) cacheWarning = `Could not write the session cache (${r.error}); results are unaffected.`;
      }
    }
  }

  const groups = aggregate(current, summaries, { by });
  const models = by === 'model' ? groups : aggregate(current, summaries, { by: 'model' });
  const prevModels = aggregate(previous, [], { by: 'model' });
  const agentCommits = current.filter((c) => !c.human).length;
  const reattributed = current.filter((c) => c.attributed && c.model !== trailerModel.get(c.sha)).length;
  return {
    generatedAt: new Date(now).toISOString(),
    period: { since: label, from: new Date(from).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10), days },
    repos: repoStats,
    by,
    minCommits,
    totals: {
      commits: current.length,
      agentCommits,
      humanCommits: current.length - agentCommits,
      reattributed,
      tokenCommits: models.reduce((a, g) => a + g.tokenCommits, 0),
    },
    transcripts,
    groups,
    models,
    ranking: rank(groups, { minCommits }),
    insights: insights(models, prevModels, minCommits, days),
    warnings: cacheWarning ? [cacheWarning] : [],
  };
}
