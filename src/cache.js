// Session cache: Claude Code deletes old transcripts, so the numbers we computed
// are kept in <dataDir>/sessions.json. NUMBERS ONLY: ids, model names, counts and
// timestamps. Every field is whitelisted on write and on read, so nothing textual
// (even if a summary object carried it) can reach the file.
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;
const MODEL_OK = /^[A-Za-z0-9._:/\[\]-]{1,80}$/;
const SHA_OK = /^[0-9a-f]{7,64}$/;
const TOKENS = ['inputTokens', 'outputTokens', 'cacheRead', 'cacheWrite'];
const COUNTS = ['toolCalls', 'toolErrors', 'turns', 'skippedLines'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const model = (v) => (typeof v === 'string' && MODEL_OK.test(v) ? v : 'unknown');
const iso = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

export const cacheFile = (dataDir) => join(dataDir, 'sessions.json');
export const cacheKey = (session, transcript) => `${session}/${transcript}`;
export const emptyCache = () => ({ version: 1, sessions: {}, attributions: {} });

/** Whitelist one summary; null when its ids are unusable. */
export function pickSummary(s) {
  if (!s || typeof s !== 'object' || !SAFE_ID.test(String(s.session)) || !SAFE_ID.test(String(s.transcript))) return null;
  const out = { session: s.session, transcript: s.transcript, byModel: {}, commitEvents: [] };
  for (const [m, t] of Object.entries(s.byModel && typeof s.byModel === 'object' ? s.byModel : {})) {
    if (!MODEL_OK.test(m) || !t || typeof t !== 'object') continue;
    out.byModel[m] = { turns: num(t.turns) };
    for (const k of TOKENS) out.byModel[m][k] = num(t[k]);
  }
  out.models = Object.keys(out.byModel).sort();
  for (const k of [...TOKENS, ...COUNTS]) out[k] = num(s[k]);
  out.firstAt = iso(s.firstAt);
  out.lastAt = iso(s.lastAt);
  for (const e of Array.isArray(s.commitEvents) ? s.commitEvents : []) {
    if (e && SAFE_ID.test(String(e.session)) && SAFE_ID.test(String(e.transcript)) && Number.isFinite(e.at))
      out.commitEvents.push({ session: e.session, transcript: e.transcript, model: model(e.model), at: e.at });
  }
  return out;
}

function pickAttribution(a) {
  if (!a || typeof a !== 'object') return null;
  return { model: model(a.model), agent: typeof a.agent === 'string' && SAFE_ID.test(a.agent) ? a.agent : null };
}

/** Read the cache. Missing, unreadable or corrupt -> empty (never throws). */
export function loadCache(file) {
  const out = emptyCache();
  let o;
  try {
    o = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return out;
  }
  if (!o || typeof o !== 'object') return out;
  for (const s of Object.values(o.sessions && typeof o.sessions === 'object' ? o.sessions : {})) {
    const p = pickSummary(s);
    if (p) out.sessions[cacheKey(p.session, p.transcript)] = p;
  }
  for (const [sha, a] of Object.entries(o.attributions && typeof o.attributions === 'object' ? o.attributions : {})) {
    const p = SHA_OK.test(sha) && pickAttribution(a);
    if (p) out.attributions[sha] = p;
  }
  return out;
}

/** Pure: new cache = old plus summaries (replacing by key) and attributions. */
export function mergeCache(cache, summaries = [], attributions = {}) {
  const out = { version: 1, sessions: { ...cache.sessions }, attributions: { ...cache.attributions } };
  for (const s of summaries) {
    const p = pickSummary(s);
    if (p) out.sessions[cacheKey(p.session, p.transcript)] = p;
  }
  for (const [sha, a] of Object.entries(attributions)) {
    const p = SHA_OK.test(sha) && pickAttribution(a);
    if (p) out.attributions[sha] = p;
  }
  return out;
}

/**
 * Merge into the file: re-read, merge, write a temp file in the same folder, then
 * rename (atomic). Returns {ok:true} or {ok:false, error}; a cache failure never
 * fails a run. The temp file is removed if the write or rename fails.
 */
export function saveCache(file, summaries, attributions) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const merged = mergeCache(loadCache(file), summaries, attributions);
    writeFileSync(tmp, JSON.stringify(merged), { mode: 0o600 });
    renameSync(tmp, file);
    return { ok: true };
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to remove
    }
    return { ok: false, error: e.message };
  }
}
