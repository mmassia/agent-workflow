// Claude Code transcripts, numbers only.
// PRIVACY: this module reads exactly these fields and nothing else:
//   timestamp; on assistant lines message.model, message.id (opaque, only to
//   drop streamed duplicates, never stored), message.usage.{input_tokens,
//   output_tokens, cache_read_input_tokens, cache_creation_input_tokens};
//   on user lines the `type`, `tool_use_id` and `is_error` of tool_result blocks;
//   on assistant lines the `name` of tool_use blocks and, for Bash only, whether
//   `input.command` matches COMMIT_RE (the command itself is never stored or returned;
//   a tool_use id is held only until its tool_result arrives, to pair commit events).
// No text, tool input, path or other field is read, stored, logged or returned.
import { createReadStream } from 'node:fs';
import { readdirSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { normalizeModel } from './models.js';

const COMMIT_RE = /\bgit\b[^\n]*\bcommit\b/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
// A model id is an identifier, never prose: anything else collapses to unknown.
const MODEL_RE = /^[A-Za-z0-9._:/\[\]-]{1,80}$/;

export function createSummarizer(session = null, transcript = 'all') {
  const byId = new Map(); // message id -> {model, usage}; last line wins (streamed duplicates)
  const anon = []; // assistant lines without an id
  const pendingCommit = new Map(); // tool_use id -> model
  const commitEvents = [];
  let toolCalls = 0;
  let toolErrors = 0;
  let turns = 0;
  let skippedLines = 0;
  let first = Infinity;
  let last = -Infinity;

  function add(line) {
    if (typeof line !== 'string' || !line.trim()) return;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      skippedLines++;
      return;
    }
    if (!o || typeof o !== 'object') {
      skippedLines++;
      return;
    }
    const ts = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
    if (Number.isFinite(ts)) {
      if (ts < first) first = ts;
      if (ts > last) last = ts;
    }
    const msg = o.message;
    if (o.type === 'assistant' && msg && typeof msg === 'object' && msg.usage && typeof msg.usage === 'object') {
      const u = msg.usage;
      const rec = {
        model: typeof msg.model === 'string' && MODEL_RE.test(msg.model) ? normalizeModel(msg.model) : 'unknown',
        inputTokens: num(u.input_tokens),
        outputTokens: num(u.output_tokens),
        cacheRead: num(u.cache_read_input_tokens),
        cacheWrite: num(u.cache_creation_input_tokens),
      };
      if (typeof msg.id === 'string' && msg.id.length <= 200) byId.set(msg.id, rec);
      else anon.push(rec);
    }
    if (o.type === 'assistant' && msg && typeof msg === 'object' && Array.isArray(msg.content)) {
      const model = typeof msg.model === 'string' && MODEL_RE.test(msg.model) ? normalizeModel(msg.model) : 'unknown';
      for (const b of msg.content) {
        if (b && b.type === 'tool_use' && b.name === 'Bash' && typeof b.id === 'string' && b.id.length <= 200 &&
            b.input && typeof b.input.command === 'string' && COMMIT_RE.test(b.input.command.slice(0, 20000))) {
          pendingCommit.set(b.id, model);
        }
      }
    }
    if (o.type === 'user' && msg && typeof msg === 'object' && Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (b && typeof b === 'object' && b.type === 'tool_result') {
          toolCalls++;
          if (typeof b.tool_use_id === 'string' && pendingCommit.has(b.tool_use_id) && Number.isFinite(ts)) {
            commitEvents.push({ session, transcript, model: pendingCommit.get(b.tool_use_id), at: ts });
            pendingCommit.delete(b.tool_use_id);
          }
          if (b.is_error === true) toolErrors++;
        }
      }
    }
  }

  function result() {
    const byModel = {};
    const total = { inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0 };
    for (const r of [...byId.values(), ...anon]) {
      turns++;
      const g = (byModel[r.model] ??= { inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
      g.turns++;
      for (const k of Object.keys(total)) {
        g[k] += r[k];
        total[k] += r[k];
      }
    }
    return {
      session,
      transcript,
      commitEvents,
      models: Object.keys(byModel).sort(),
      byModel,
      ...total,
      toolCalls,
      toolErrors,
      turns,
      firstAt: Number.isFinite(first) ? new Date(first).toISOString() : null,
      lastAt: Number.isFinite(last) ? new Date(last).toISOString() : null,
      skippedLines,
    };
  }
  return { add, result };
}

/** Pure: summarise an iterable of JSONL lines (strings). */
export function summarizeLines(lines, session = null) {
  const s = createSummarizer(session);
  for (const l of lines) s.add(l);
  return s.result();
}

/** Stream one transcript file. Session id comes from the file name. */
export async function summarizeFile(file, session = null) {
  const s = createSummarizer(session);
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of rl) s.add(line);
  } catch {
    // unreadable file: return what we have
  }
  return s.result();
}

export function projectsDir() {
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Map session id -> {main, agents: {agentId: path}} for the given ids.
 * Subagent transcripts live at <proj>/<session>/subagents/agent-<id>.jsonl.
 * A session with only subagent files (main missing) is still returned.
 */
export function findSessionFiles(sessionIds, { dir = projectsDir() } = {}) {
  const found = new Map();
  let dirs;
  try {
    dirs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return found;
  }
  for (const id of new Set(sessionIds)) {
    if (!SAFE_ID.test(id)) continue;
    const entry = { main: null, agents: {} };
    for (const d of dirs) {
      const main = join(dir, d.name, `${id}.jsonl`);
      if (existsSync(main)) entry.main = main;
      const sub = join(dir, d.name, id, 'subagents');
      let names = [];
      try {
        names = readdirSync(sub);
      } catch {
        // no subagents here
      }
      for (const f of names) {
        const m = f.match(/^agent-([A-Za-z0-9_-]{1,100})\.jsonl$/);
        if (m) entry.agents[m[1]] = join(sub, f);
      }
    }
    if (entry.main || Object.keys(entry.agents).length) found.set(id, entry);
  }
  return found;
}

/** Session ids whose transcripts live in the project folder of a repo (folder name, no content read). */
export function findRepoSessionIds(repoPath, { dir = projectsDir() } = {}) {
  const folder = repoPath.replace(/[^A-Za-z0-9]/g, '-');
  try {
    return readdirSync(join(dir, folder))
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => f.slice(0, -6))
      .filter((id) => SAFE_ID.test(id));
  } catch {
    return [];
  }
}

async function feed(summarizer, file) {
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of rl) summarizer.add(line);
  } catch {
    // unreadable file: keep what we have
  }
}

const SUM_KEYS = ['inputTokens', 'outputTokens', 'cacheRead', 'cacheWrite', 'toolCalls', 'toolErrors', 'turns', 'skippedLines'];

/** Pure: combine per-file summaries of one session into the `all` summary. */
export function mergeSummaries(session, parts) {
  const out = { session, transcript: 'all', commitEvents: [], byModel: {}, firstAt: null, lastAt: null };
  for (const k of SUM_KEYS) out[k] = 0;
  for (const p of parts) {
    for (const k of SUM_KEYS) out[k] += p[k];
    out.commitEvents.push(...p.commitEvents);
    for (const [m, t] of Object.entries(p.byModel)) {
      const g = (out.byModel[m] ??= { inputTokens: 0, outputTokens: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
      for (const k of Object.keys(g)) g[k] += t[k];
    }
    if (p.firstAt && (!out.firstAt || p.firstAt < out.firstAt)) out.firstAt = p.firstAt;
    if (p.lastAt && (!out.lastAt || p.lastAt > out.lastAt)) out.lastAt = p.lastAt;
  }
  out.models = Object.keys(out.byModel).sort();
  return out;
}

/**
 * Summaries for the given session ids, three kinds per session, told apart by
 * `transcript`: 'all' (main plus every subagent), 'main' (main file only) and
 * one per subagent (its id). Sessions with no transcript here are absent.
 */
export async function summarizeSessions(sessionIds, opts) {
  const out = [];
  for (const [id, { main, agents }] of findSessionFiles(sessionIds, opts)) {
    const parts = [];
    if (main) {
      const s = createSummarizer(id, 'main');
      await feed(s, main);
      parts.push(s.result());
    }
    for (const [agentId, file] of Object.entries(agents)) {
      const s = createSummarizer(id, agentId);
      await feed(s, file);
      parts.push(s.result());
    }
    out.push(mergeSummaries(id, parts), ...parts);
  }
  return out;
}

const BEFORE_MS = 2000;
const AFTER_MS = 60000;

/**
 * Pure. events: [{session, transcript, model, at}] (at in ms). A commit with a
 * session matches the nearest unused event of that session with
 * at in [time - 2s, time + 60s]; globally nearest pairs first. On a match the
 * model becomes the event's model, `agent` the subagent id (null for main) and
 * `attributed` true. Unmatched commits are returned unchanged.
 */
export function attributeCommits(commits, events) {
  const pairs = [];
  commits.forEach((c, ci) => {
    if (c.human || !c.session) return;
    events.forEach((e, ei) => {
      if (e.session !== c.session) return;
      const d = e.at - c.time;
      if (d >= -BEFORE_MS && d <= AFTER_MS) pairs.push({ ci, ei, d: Math.abs(d) });
    });
  });
  pairs.sort((a, b) => a.d - b.d || a.ci - b.ci || a.ei - b.ei);
  const usedC = new Set();
  const usedE = new Set();
  const out = commits.map((c) => ({ ...c }));
  for (const p of pairs) {
    if (usedC.has(p.ci) || usedE.has(p.ei)) continue;
    usedC.add(p.ci);
    usedE.add(p.ei);
    const e = events[p.ei];
    out[p.ci].model = normalizeModel(e.model);
    out[p.ci].agent = e.transcript === 'main' ? null : e.transcript;
    out[p.ci].attributed = true;
  }
  return out;
}

/** Events for attributeCommits from summarizeSessions output. */
export const commitEventsOf = (summaries) => summaries.filter((s) => s.transcript === 'all').flatMap((s) => s.commitEvents);
