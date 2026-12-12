import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.js';
import { loadConfig } from './config.js';
import { cacheFile } from './cache.js';
import { UserError } from './errors.js';
import { installHook } from './install-hook.js';
import { noAgentCommits, renderJson, renderMarkdown, renderTerminal } from './report.js';
import { schedule } from './schedule.js';

const HELP = `agent-workflow: rank AI models and tools from commit trailers

Usage:
  agent-workflow stats [--repo <path>]... [--since 30d|12w|2026-01-01] [--by provider|model|tool|effort]
                       [--json] [--md <file>] [--min-commits <n>] [--no-transcripts] [--no-cache]
                       [--data-dir <dir>] [--verbose]
  agent-workflow report [same options]    write <reportsDir>/<date>.md and .json
  agent-workflow schedule --every day|week [--at HH:MM] [--install] [--dry-run]
  agent-workflow schedule --off [--install] [--dry-run]
  agent-workflow schedule --status
  agent-workflow install-hook [--repo <path>] [--force]
  agent-workflow --help | --version

Config: \${XDG_CONFIG_HOME:-~/.config}/agent-workflow/config.json
Data (session cache, reports): \${XDG_DATA_HOME:-~/.local/share}/agent-workflow, or --data-dir / AGENT_WORKFLOW_DATA_DIR
`;

const COMMON = {
  repo: { type: 'string', multiple: true },
  since: { type: 'string' },
  by: { type: 'string' },
  'min-commits': { type: 'string' },
  'no-transcripts': { type: 'boolean' },
  'no-cache': { type: 'boolean' },
  'data-dir': { type: 'string' },
  verbose: { type: 'boolean' },
};

function parse(args, extra = {}) {
  try {
    return parseArgs({ args, options: { ...COMMON, ...extra }, allowPositionals: false, strict: true }).values;
  } catch (e) {
    throw new UserError(`${e.message}. Try --help`);
  }
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to remove
    }
    throw e;
  }
}

async function runAnalysis(v) {
  const cfg = loadConfig({ dataDir: v['data-dir'] });
  let minCommits = cfg.minCommits;
  if (v['min-commits'] !== undefined) {
    minCommits = Number(v['min-commits']);
    if (!Number.isInteger(minCommits) || minCommits < 1) throw new UserError('--min-commits must be a positive integer');
  }
  const transcripts = v['no-transcripts'] ? false : cfg.transcripts;
  const result = await analyze({
    repos: v.repo && v.repo.length ? v.repo.map((r) => resolve(r)) : cfg.repos,
    since: v.since ?? cfg.since,
    by: v.by ?? 'model',
    minCommits,
    transcripts,
    cacheFile: transcripts && !v['no-cache'] ? cacheFile(cfg.dataDir) : null,
  });
  return { cfg, result };
}

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function stats(args, io) {
  const v = parse(args, { json: { type: 'boolean' }, md: { type: 'string' } });
  const { result } = await runAnalysis(v);
  if (v.md) {
    writeAtomic(resolve(v.md), renderMarkdown(result));
    io.err(`Wrote ${resolve(v.md)}\n`);
  }
  if (v.json) io.out(renderJson(result));
  else if (!result.totals.agentCommits) io.out(noAgentCommits(result) + '\n');
  else io.out(renderTerminal(result, { color: io.color }));
  return 0;
}

async function report(args, io) {
  const v = parse(args);
  let reportsDir = null;
  try {
    const { cfg, result } = await runAnalysis(v);
    reportsDir = cfg.reportsDir;
    const base = join(reportsDir, localDate());
    writeAtomic(`${base}.md`, renderMarkdown(result));
    writeAtomic(`${base}.json`, renderJson(result));
    io.out(`${base}.md\n`);
    return 0;
  } catch (e) {
    // a scheduled run has no terminal: leave the reason where the user will look
    try {
      reportsDir ??= loadConfig({ dataDir: v['data-dir'] }).reportsDir;
      writeAtomic(join(reportsDir, 'last-error.log'), `${new Date().toISOString()} ${e.message}\n`);
    } catch {
      // cannot even log: the error below still prints
    }
    throw e;
  }
}

function scheduleCmd(args, io) {
  const v = parseArgs({
    args,
    strict: true,
    options: {
      every: { type: 'string' },
      at: { type: 'string' },
      off: { type: 'boolean' },
      status: { type: 'boolean' },
      install: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      platform: { type: 'string' }, // for tests and previews: darwin, linux, win32
    },
  }).values;
  const bin = fileURLToPath(new URL('../bin/agent-workflow.js', import.meta.url));
  for (const l of schedule({ platform: v.platform, bin, every: v.every, at: v.at, off: v.off, status: v.status, install: v.install, dryRun: v['dry-run'] })) io.out(l + '\n');
  return 0;
}

function installHookCmd(args, io) {
  const v = parseArgs({ args, strict: true, options: { repo: { type: 'string' }, force: { type: 'boolean' } } }).values;
  for (const l of installHook({ repo: resolve(v.repo || process.cwd()), force: v.force })) io.out(l + '\n');
  return 0;
}

export async function main(argv, io = {}) {
  io = {
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
    color: process.stdout.isTTY && !process.env.NO_COLOR,
    ...io,
  };
  const [cmd, ...rest] = argv;
  try {
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      io.out(HELP);
      return cmd ? 0 : 1;
    }
    if (cmd === '--version' || cmd === '-v') {
      io.out(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version + '\n');
      return 0;
    }
    if (cmd === 'stats') return await stats(rest, io);
    if (cmd === 'report') return await report(rest, io);
    if (cmd === 'schedule') return scheduleCmd(rest, io);
    if (cmd === 'install-hook') return installHookCmd(rest, io);
    throw new UserError(`Unknown command "${cmd}". Try --help`);
  } catch (e) {
    const user = e instanceof UserError || e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || e.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE';
    io.err(`agent-workflow: ${e.message}\n`);
    if (!user && rest.includes('--verbose')) io.err(`${e.stack}\n`);
    return 1;
  }
}
