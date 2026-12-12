import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const BIN = new URL('../bin/agent-workflow.js', import.meta.url).pathname;
export const tmp = () => mkdtempSync(join(tmpdir(), 'aw-test-'));

const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com'];

export function makeRepo(dir) {
  execFileSync('git', ['init', '-q', dir]);
  return dir;
}

/** Commit a file change with trailers at a unix time (seconds). */
export function commit(dir, { file, content, subject, model, session, tool = 'claude-code', effort = 'medium', at }) {
  writeFileSync(join(dir, file), content);
  execFileSync('git', ['-C', dir, 'add', file]);
  const trailers = model ? `\n\nAI-Tool: ${tool}\nAI-Model: ${model}\nAI-Effort: ${effort}${session ? `\nAI-Session: ${session}` : ''}` : '';
  const iso = new Date(at * 1000).toISOString();
  execFileSync('git', ['-C', dir, ...GIT, 'commit', '-q', '-m', subject + trailers], { env: { ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso } });
}

/** A Claude Code project folder with one transcript. Returns the config dir. */
export function writeTranscript(configDir, session, lines, sub) {
  const proj = join(configDir, 'projects', '-fake-proj');
  const dir = sub ? join(proj, session, 'subagents') : proj;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sub ? `agent-${sub}.jsonl` : `${session}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

export const asst = (id, model, ts, usage, content = []) => ({ type: 'assistant', timestamp: new Date(ts * 1000).toISOString(), message: { id, model, usage, content } });
export const toolUse = (id, command) => ({ type: 'tool_use', id, name: 'Bash', input: { command } });
export const toolResult = (id, ts, isError = false) => ({ type: 'user', timestamp: new Date(ts * 1000).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });

export function cli(args, env = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
