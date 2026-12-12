import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { UserError } from './errors.js';

export const expandHome = (p) => (typeof p === 'string' && (p === '~' || p.startsWith('~/')) ? join(homedir(), p.slice(1)) : p);

export function configFile(env = process.env) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'agent-workflow', 'config.json');
}

export function defaultDataDir(env = process.env) {
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'agent-workflow');
}

/**
 * Load config. Missing file -> defaults with repos: [cwd]. Invalid JSON or wrong
 * types -> UserError. dataDir precedence: override (flag) > env > config > default.
 */
export function loadConfig({ env = process.env, cwd = process.cwd(), file = configFile(env), dataDir } = {}) {
  let raw = {};
  let text = null;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw new UserError(`Cannot read config ${file}: ${e.message}`);
  }
  if (text !== null) {
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw new UserError(`Invalid JSON in config ${file}: ${e.message}`);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UserError(`Config ${file} must be a JSON object`);
  }
  const bad = (k, want) => {
    throw new UserError(`Config ${file}: "${k}" must be ${want}`);
  };
  if (raw.repos !== undefined && !(Array.isArray(raw.repos) && raw.repos.every((r) => typeof r === 'string'))) bad('repos', 'an array of paths');
  if (raw.since !== undefined && typeof raw.since !== 'string') bad('since', 'a string like "90d"');
  if (raw.minCommits !== undefined && !(Number.isInteger(raw.minCommits) && raw.minCommits >= 1)) bad('minCommits', 'a positive integer');
  if (raw.transcripts !== undefined && typeof raw.transcripts !== 'boolean') bad('transcripts', 'true or false');
  for (const k of ['reportsDir', 'dataDir']) if (raw[k] !== undefined && typeof raw[k] !== 'string') bad(k, 'a path');

  const dir = resolve(expandHome(dataDir || env.AGENT_WORKFLOW_DATA_DIR || raw.dataDir || defaultDataDir(env)));
  return {
    file,
    exists: text !== null,
    repos: (raw.repos && raw.repos.length ? raw.repos : [cwd]).map((r) => resolve(expandHome(r))),
    since: raw.since ?? '90d',
    minCommits: raw.minCommits ?? 10,
    transcripts: raw.transcripts ?? true,
    dataDir: dir,
    reportsDir: resolve(expandHome(raw.reportsDir || join(dir, 'reports'))),
  };
}
