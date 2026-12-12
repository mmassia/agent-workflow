import { execFileSync } from 'node:child_process';
import { normalizeModel, normalizeTool } from './models.js';

const RS = '\x1e';
const US = '\x1f';
const FORMAT =
  `${RS}%H${US}%at${US}%an${US}%s${US}` +
  `%(trailers:key=AI-Tool,valueonly,unfold)${US}` +
  `%(trailers:key=AI-Model,valueonly,unfold)${US}` +
  `%(trailers:key=AI-Effort,valueonly,unfold)${US}` +
  `%(trailers:key=AI-Session,valueonly,unfold)${US}` +
  `%(trailers:key=AI-Agent,valueonly,unfold)${US}` +
  `%b${US}`;

function numstatPath(p) {
  // "a/{old => new}/b" or "old => new" -> the new path
  const brace = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) return (brace[1] + brace[3] + brace[4]).replace(/\/\//g, '/');
  const arrow = p.split(' => ');
  return arrow.length === 2 ? arrow[1] : p;
}

/** Parse the text produced by `git log` with FORMAT + --numstat. Pure. */
export function parseLog(text) {
  const commits = [];
  for (const rec of String(text).split(RS)) {
    if (!rec.trim()) continue;
    const parts = rec.split(US);
    if (parts.length < 11) continue;
    const [sha, at, author, subject, tool, model, effort, session, agent, body, stats] = parts;
    let added = 0;
    let deleted = 0;
    const files = [];
    for (const line of stats.split('\n')) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) continue;
      added += m[1] === '-' ? 0 : Number(m[1]);
      deleted += m[2] === '-' ? 0 : Number(m[2]);
      files.push(numstatPath(m[3]));
    }
    const revertsMatch = body.match(/This reverts commit ([0-9a-f]{7,40})/);
    const isRevert = /^Revert "/.test(subject) || Boolean(revertsMatch);
    const t = tool.trim();
    const mo = model.trim();
    const human = !t && !mo;
    commits.push({
      sha: sha.trim(),
      time: Number(at) * 1000,
      author,
      subject,
      human,
      tool: human ? null : normalizeTool(t || 'unknown'),
      model: human ? null : normalizeModel(mo),
      effort: human ? null : effort.trim().toLowerCase() || 'n/a',
      session: session.trim() || null,
      agent: agent.trim().replace(/^agent-/, '') || null,
      added,
      deleted,
      files,
      isRevert,
      revertsSha: revertsMatch ? revertsMatch[1] : null,
    });
  }
  return commits;
}

/** Thin wrapper: one git log call. Throws Error with a readable message for user errors. */
export function readCommits(repoPath, { since } = {}) {
  const args = ['-C', repoPath, 'log', '--no-merges', '--numstat', `--format=${FORMAT}`];
  if (since) args.push(`--since=${since}`);
  try {
    const out = execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseLog(out);
  } catch (e) {
    const msg = String(e.stderr || e.message || e);
    if (/does not have any commits yet/.test(msg)) return [];
    if (/not a git repository/.test(msg)) throw new Error(`Not a git repository: ${repoPath}`);
    throw new Error(`git log failed in ${repoPath}: ${msg.split('\n')[0]}`);
  }
}

/** Absolute top-level of a repo, for de-duplication. Throws for non-repos. */
export function repoRoot(repoPath) {
  try {
    return execFileSync('git', ['-C', repoPath, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new Error(`Not a git repository: ${repoPath}`);
  }
}
