import { providerOf } from './models.js';

// "review" is deliberately absent: a planned review commit is an expected follow-up, not evidence of an error.
export const FIXUP_RE = /\b(fix|fixes|fixed|bug|bugs|broken|revert|reverts|reverted|hotfix|regression)\b/i;
const FIXUP_WINDOW_MS = 72 * 3600 * 1000;

/**
 * Mark error signals. Returns new commit objects with `reverted` and `fixedUp`.
 * - reverted: a later revert commit names this commit (direct target only).
 * - fixedUp (HEURISTIC): a later commit within 72h whose subject matches
 *   FIXUP_RE and shares a file with an earlier agent commit marks the nearest
 *   earlier agent commit per shared file, unless both carry the same AI-Session
 *   (a session finishing its own work). It can misfire on unrelated "fix"
 *   commits and miss fixes that don't say so; see docs/metrics.md.
 */
export function markErrors(commits) {
  const out = commits.map((c, i) => ({ ...c, reverted: false, fixedUp: false, _i: i }));
  const bySha = new Map(out.map((c) => [c.sha, c]));
  for (const c of out) {
    if (!c.revertsSha) continue;
    let target = bySha.get(c.revertsSha);
    if (!target) target = out.find((x) => x.sha.startsWith(c.revertsSha));
    if (target && target !== c) target.reverted = true;
  }
  // chronological; git log is newest first so for equal times later index = older
  const chron = [...out].sort((a, b) => a.time - b.time || b._i - a._i);
  const lastAgentByFile = new Map();
  for (const c of chron) {
    if (FIXUP_RE.test(c.subject)) {
      const hit = new Set();
      for (const f of new Set(c.files)) {
        const prev = lastAgentByFile.get(f);
        if (!prev || prev === c || c.time - prev.time > FIXUP_WINDOW_MS) continue;
        if (c.session && prev.session === c.session) continue; // same session finishing its own work
        hit.add(prev);
      }
      for (const p of hit) p.fixedUp = true;
    }
    if (!c.human) for (const f of c.files) lastAgentByFile.set(f, c);
  }
  return out.map(({ _i, ...c }) => c);
}

const rate = (n, d) => (d > 0 ? n / d : null);

/** Nearest-rank 95th percentile of numbers; Infinity (no cap) when empty. */
function percentile95(values) {
  if (!values.length) return Infinity;
  const v = [...values].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.ceil(0.95 * v.length) - 1)];
}

const keyOf = {
  provider: (c) => providerOf(c.model),
  model: (c) => c.model,
  tool: (c) => c.tool,
  effort: (c) => c.effort,
};

const sessionKey = (session, transcript) => `${session}/${transcript}`;
// attributed commit -> its own transcript (subagent or main only); otherwise the whole session
const transcriptName = (c) => c.agent || (c.attributed ? 'main' : 'all');

/**
 * Group agent commits (human ones are excluded) and compute metrics.
 * sessions: summaries from transcripts ({session, transcript, byModel, toolCalls, ...}).
 * Tokens are per session, split across that session's agent commits. A commit with an
 * commit attributed to a subagent (see attributeCommits) uses that subagent's transcript only. When grouping by
 * model/provider, a session's tokens are taken per assistant line's own model.
 */
export function aggregate(commits, sessions = [], { by = 'model' } = {}) {
  if (!keyOf[by]) throw new Error(`Unknown grouping: ${by}`);
  const agentCommits = markErrors(commits).filter((c) => !c.human);
  // per-commit cap: the 95th percentile of agent commit sizes, so one generated lockfile can't win on lines
  const lineCap = percentile95(agentCommits.map((c) => c.added + c.deleted));
  const tr = new Map(sessions.map((s) => [sessionKey(s.session, s.transcript ?? 'all'), s]));
  const transcriptOf = (c) => (c.session ? tr.get(sessionKey(c.session, transcriptName(c))) : undefined);

  // commits per transcript key, across all groups
  const perTranscript = new Map();
  for (const c of agentCommits) {
    const s = transcriptOf(c);
    if (s) perTranscript.set(s, (perTranscript.get(s) || 0) + 1);
  }

  const groups = new Map();
  for (const c of agentCommits) {
    const name = keyOf[by](c);
    let g = groups.get(name);
    if (!g) {
      g = { name, commits: [], sessionIds: new Set(), files: new Set(), days: new Set(), byTranscript: new Map() };
      groups.set(name, g);
    }
    g.commits.push(c);
    if (c.session) g.sessionIds.add(c.session);
    c.files.forEach((f) => g.files.add(f));
    g.days.add(new Date(c.time).toISOString().slice(0, 10));
    const s = transcriptOf(c);
    if (s) g.byTranscript.set(s, (g.byTranscript.get(s) || 0) + 1);
  }

  const result = [];
  for (const g of groups.values()) {
    const n = g.commits.length;
    const sum = (f) => g.commits.reduce((a, c) => a + f(c), 0);
    let tokens = 0;
    let outTokens = 0;
    let freshIn = 0;
    let cacheRead = 0;
    let calls = 0;
    let errs = 0;
    let tokenCommits = 0;
    for (const [s, k] of g.byTranscript) {
      tokenCommits += k;
      const share = k / perTranscript.get(s);
      calls += s.toolCalls * share;
      errs += s.toolErrors * share;
      if (by === 'model' || by === 'provider') {
        // the group's own assistant lines, spread over the group's commits in this session
        for (const [m, t] of Object.entries(s.byModel || {})) {
          if ((by === 'model' ? m : providerOf(m)) !== g.name) continue;
          tokens += t.inputTokens + t.outputTokens + t.cacheRead + t.cacheWrite;
          outTokens += t.outputTokens;
          freshIn += t.inputTokens + t.cacheWrite;
          cacheRead += t.cacheRead;
        }
      } else {
        tokens += (s.inputTokens + s.outputTokens + s.cacheRead + s.cacheWrite) * share;
        outTokens += s.outputTokens * share;
        freshIn += (s.inputTokens + s.cacheWrite) * share;
        cacheRead += s.cacheRead * share;
      }
    }
    const reverted = sum((c) => (c.reverted ? 1 : 0));
    const fixedUp = sum((c) => (c.fixedUp ? 1 : 0));
    const bad = sum((c) => (c.reverted || c.fixedUp ? 1 : 0));
    const linesAdded = sum((c) => c.added);
    const linesDeleted = sum((c) => c.deleted);
    const linesChangedCapped = sum((c) => Math.min(c.added + c.deleted, lineCap));
    result.push({
      name: g.name,
      commits: n,
      sessions: g.sessionIds.size,
      linesAdded,
      linesDeleted,
      linesChanged: linesAdded + linesDeleted,
      linesChangedPerCommit: rate(linesAdded + linesDeleted, n),
      linesChangedCapped,
      linesChangedCappedPerCommit: rate(linesChangedCapped, n),
      filesTouched: g.files.size,
      revertRate: rate(reverted, n),
      fixUpRate: rate(fixedUp, n),
      errorRate: rate(bad, n),
      toolErrorRate: rate(errs, calls),
      outputTokensPerCommit: rate(outTokens, tokenCommits),
      freshInputPerCommit: rate(freshIn, tokenCommits),
      cacheReadPerCommit: rate(cacheRead, tokenCommits),
      tokensPerCommit: rate(tokens, tokenCommits),
      tokenCommits,
      activeDays: g.days.size,
    });
  }
  return result.sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
}
