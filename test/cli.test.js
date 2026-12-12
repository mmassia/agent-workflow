import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmp, makeRepo, commit, writeTranscript, asst, toolUse, toolResult, cli } from '../testkit/helpers.js';
import { renderMarkdown, renderTerminal } from '../src/report.js';

const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;
const usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 5 };

function env(root) {
  return {
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'share'),
    AGENT_WORKFLOW_DATA_DIR: join(root, 'data'),
  };
}

// 6 opus + 6 sonnet commits, one revert of an opus commit, one human commit
function fixtureRepo(root) {
  const repo = makeRepo(join(root, 'proj'));
  let t = NOW - 20 * DAY;
  for (let i = 0; i < 6; i++) commit(repo, { file: `a${i}.txt`, content: 'x\n'.repeat(i + 1), subject: `Add a${i}`, model: 'claude-opus-5-5', session: 's-opus', at: (t += 3600) });
  for (let i = 0; i < 6; i++) commit(repo, { file: `b${i}.txt`, content: 'y\n'.repeat(i + 3), subject: `Add b${i}`, model: 'claude-sonnet-5-5', session: 's-sonnet', at: (t += 3600) });
  commit(repo, { file: 'human.txt', content: 'h\n', subject: 'By hand', at: (t += 3600) });
  return repo;
}

test('stats --json ranks boards on a temp repo', () => {
  const root = tmp();
  const repo = fixtureRepo(root);
  const r = cli(['stats', '--repo', repo, '--json', '--min-commits', '5'], env(root));
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.equal(j.totals.agentCommits, 12);
  assert.equal(j.totals.humanCommits, 1);
  assert.deepEqual(j.repos.map((x) => x.name), ['proj']);
  const ids = j.ranking.boards.map((b) => b.id);
  assert.ok(ids.includes('best-overall') && ids.includes('most-output') && ids.includes('fewest-errors'));
  assert.deepEqual(j.models.map((m) => m.name).sort(), ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.equal(j.totals.tokenCommits, 0);
  rmSync(root, { recursive: true, force: true });
});

test('stats text and --md output; no agent commits is exit 0; not a repo is exit 1', () => {
  const root = tmp();
  const repo = fixtureRepo(root);
  const md = join(root, 'out.md');
  const r = cli(['stats', '--repo', repo, '--min-commits', '5', '--md', md], env(root));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Coverage: tokens from 0 of 12 agent commits/);
  const text = readFileSync(md, 'utf8');
  for (const t of ['Best overall', 'Most output', 'Fewest errors', 'By model']) assert.ok(text.includes(t), t);

  const empty = makeRepo(join(root, 'empty'));
  commit(empty, { file: 'f', content: 'x', subject: 'hand', at: NOW - DAY });
  const e = cli(['stats', '--repo', empty], env(root));
  assert.equal(e.code, 0);
  assert.match(e.out, /No agent commits found in empty since \d{4}-\d{2}-\d{2}/);

  const bad = cli(['stats', '--repo', join(root, 'nope')], env(root));
  assert.equal(bad.code, 1);
  assert.match(bad.err, /Not a git repository/);
  assert.ok(!/\n\s+at /.test(bad.err), 'no stack trace');
  rmSync(root, { recursive: true, force: true });
});

test('renderers contain each board title', () => {
  const board = (id, title, metric) => ({ id, title, definition: 'd', metric, entries: [{ rank: 1, name: 'm', value: 1, commits: 12, linesChanged: 5 }] });
  const r = {
    period: { from: '2026-01-01', to: '2026-02-01', since: '30d', days: 30 },
    repos: [{ name: 'x', agentCommits: 12, humanCommits: 0 }],
    by: 'model', minCommits: 10, transcripts: true,
    totals: { commits: 12, agentCommits: 12, humanCommits: 0, reattributed: 2, tokenCommits: 6 },
    models: [{ name: 'm', commits: 12, linesAdded: 1, linesDeleted: 0, errorRate: 0, toolErrorRate: null, tokensPerCommit: null }],
    ranking: { boards: [board('best-overall', 'Best overall', 'score'), board('most-output', 'Most output', 'linesChangedCapped'), { ...board('most-efficient', 'Most efficient', 'outputTokensPerCommit'), entries: [{ rank: 1, name: 'm', value: 1500, commits: 12, freshInputPerCommit: 2000, cacheReadPerCommit: null }] }], notEnoughData: [{ name: 'z', commits: 2 }], minCommits: 10 },
    insights: ['one'], warnings: [],
  };
  for (const out of [renderMarkdown(r), renderTerminal(r)]) {
    assert.ok(out.includes('Best overall') && out.includes('Most output') && out.includes('Most efficient'));
    assert.match(out, /Fresh input\/commit/);
    assert.match(out, /Coverage: tokens from 6 of 12 agent commits/);
    assert.match(out, /2 commits re-attributed from transcripts/);
    assert.match(out, /Not enough data/);
    assert.ok(!/NaN/.test(out));
  }
});

test('transcript model overrides the trailer; cache survives transcript deletion; no text in the cache', () => {
  const root = tmp();
  const e = env(root);
  const repo = makeRepo(join(root, 'proj'));
  const at = NOW - 3 * DAY;
  // trailer says opus; the subagent transcript shows sonnet ran the commit
  commit(repo, { file: 'a.txt', content: '1\n', subject: 'Subagent work', model: 'claude-opus-5-5', session: 'sess-1', at });
  commit(repo, { file: 'b.txt', content: '2\n', subject: 'Main work', model: 'claude-opus-5-5', session: 'sess-1', at: at + 600 });
  writeTranscript(e.CLAUDE_CONFIG_DIR, 'sess-1', [
    asst('m1', 'claude-opus-5-5', at + 590, usage, [toolUse('t-main', 'git commit -m "SECRET message"')]),
    toolResult('t-main', at + 601),
  ]);
  writeTranscript(e.CLAUDE_CONFIG_DIR, 'sess-1', [
    asst('s1', 'claude-sonnet-5-5', at - 5, usage, [toolUse('t-sub', 'git commit -m "SECRET sub"')]),
    toolResult('t-sub', at + 2),
  ], 'abc');

  const run = (...extra) => cli(['stats', '--repo', repo, '--json', '--min-commits', '1', ...extra], e);
  const first = JSON.parse(run().out);
  assert.equal(first.totals.reattributed, 1);
  assert.deepEqual(first.models.map((m) => m.name).sort(), ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.equal(first.totals.tokenCommits, 2);

  const file = join(e.AGENT_WORKFLOW_DATA_DIR, 'sessions.json');
  const raw = readFileSync(file, 'utf8');
  assert.ok(!/SECRET|git commit/.test(raw), 'cache holds numbers only');
  assert.deepEqual(readdirSync(e.AGENT_WORKFLOW_DATA_DIR), ['sessions.json'], 'no temp file left');

  // the transcripts are deleted: the cache still answers
  rmSync(join(e.CLAUDE_CONFIG_DIR, 'projects'), { recursive: true });
  const cached = JSON.parse(run().out);
  assert.equal(cached.totals.tokenCommits, 2);
  assert.equal(cached.totals.reattributed, 1);
  assert.deepEqual(cached.models.map((m) => m.tokensPerCommit), first.models.map((m) => m.tokensPerCommit));

  // --no-cache neither reads nor writes
  const before = statSync(file).mtimeMs;
  const nc = JSON.parse(run('--no-cache').out);
  assert.equal(nc.totals.tokenCommits, 0);
  assert.equal(nc.totals.reattributed, 0);
  assert.equal(statSync(file).mtimeMs, before);
  rmSync(root, { recursive: true, force: true });
});

test('a corrupt cache is ignored, not fatal', () => {
  const root = tmp();
  const e = env(root);
  const repo = fixtureRepo(root);
  mkdirSync(e.AGENT_WORKFLOW_DATA_DIR, { recursive: true });
  writeFileSync(join(e.AGENT_WORKFLOW_DATA_DIR, 'sessions.json'), '{not json');
  const r = cli(['stats', '--repo', repo, '--json'], e);
  assert.equal(r.code, 0, r.err);
  rmSync(root, { recursive: true, force: true });
});

test('invalid config is a clear error, exit 1', () => {
  const root = tmp();
  const e = env(root);
  mkdirSync(join(e.XDG_CONFIG_HOME, 'agent-workflow'), { recursive: true });
  writeFileSync(join(e.XDG_CONFIG_HOME, 'agent-workflow', 'config.json'), '{oops');
  const r = cli(['stats'], e);
  assert.equal(r.code, 1);
  assert.match(r.err, /Invalid JSON in config/);
  rmSync(root, { recursive: true, force: true });
});

test('report writes md and json into reportsDir and prints the path; failures log', () => {
  const root = tmp();
  const e = env(root);
  const repo = fixtureRepo(root);
  const reports = join(root, 'reports');
  mkdirSync(join(e.XDG_CONFIG_HOME, 'agent-workflow'), { recursive: true });
  writeFileSync(join(e.XDG_CONFIG_HOME, 'agent-workflow', 'config.json'), JSON.stringify({ repos: [repo], minCommits: 5, reportsDir: reports }));
  const r = cli(['report'], e);
  assert.equal(r.code, 0, r.err);
  const md = r.out.trim();
  assert.ok(md.startsWith(reports) && md.endsWith('.md') && existsSync(md));
  JSON.parse(readFileSync(md.replace(/\.md$/, '.json'), 'utf8'));

  writeFileSync(join(e.XDG_CONFIG_HOME, 'agent-workflow', 'config.json'), JSON.stringify({ repos: [join(root, 'nope')], reportsDir: reports }));
  const bad = cli(['report'], e);
  assert.equal(bad.code, 1);
  assert.match(readFileSync(join(reports, 'last-error.log'), 'utf8'), /Not a git repository/);
  rmSync(root, { recursive: true, force: true });
});

test('install-hook: copies, sets hooksPath, refuses to clobber or to override another hooksPath', () => {
  const root = tmp();
  const repo = makeRepo(join(root, 'r'));
  const hook = join(repo, '.githooks', 'prepare-commit-msg');
  const a = cli(['install-hook', '--repo', repo]);
  assert.equal(a.code, 0, a.err);
  assert.ok(existsSync(hook) && (statSync(hook).mode & 0o111) !== 0);
  assert.equal(execFileSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).trim(), '.githooks');
  assert.match(cli(['install-hook', '--repo', repo]).out, /Already installed/);

  writeFileSync(hook, '#!/bin/sh\necho mine\n');
  const refuse = cli(['install-hook', '--repo', repo]);
  assert.equal(refuse.code, 1);
  assert.match(refuse.err, /--force/);
  assert.match(readFileSync(hook, 'utf8'), /echo mine/);
  assert.equal(cli(['install-hook', '--repo', repo, '--force']).code, 0);
  assert.doesNotMatch(readFileSync(hook, 'utf8'), /echo mine/);

  const other = makeRepo(join(root, 'o'));
  execFileSync('git', ['-C', other, 'config', 'core.hooksPath', 'elsewhere']);
  const r = cli(['install-hook', '--repo', other]);
  assert.equal(r.code, 1);
  assert.match(r.err, /core\.hooksPath is already "elsewhere"/);
  assert.ok(!existsSync(join(other, '.githooks')));

  // hooks already in .git/hooks would be switched off by core.hooksPath: refuse without --force
  const legacy = makeRepo(join(root, 'l'));
  writeFileSync(join(legacy, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n');
  const l = cli(['install-hook', '--repo', legacy]);
  assert.equal(l.code, 1);
  assert.match(l.err, /pre-commit/);
  assert.ok(!existsSync(join(legacy, '.githooks')));
  assert.throws(() => execFileSync('git', ['-C', legacy, 'config', '--get', 'core.hooksPath'], { stdio: 'ignore' }));
  rmSync(root, { recursive: true, force: true });
});

test('schedule --dry-run writes nothing and prints the job', () => {
  const root = tmp();
  const r = cli(['schedule', '--every', 'week', '--at', '08:15', '--dry-run'], { HOME: root });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /report/);
  assert.deepEqual(readdirSync(root), []);
  assert.equal(cli(['schedule', '--every', 'week', '--at', '25:00', '--dry-run']).code, 1);
  assert.equal(cli(['schedule']).code, 1);
  rmSync(root, { recursive: true, force: true });
});

test('--help, --version, unknown command', () => {
  assert.match(cli(['--help']).out, /Usage/);
  assert.match(cli(['--version']).out, /^\d+\.\d+\.\d+/);
  const u = cli(['bogus']);
  assert.equal(u.code, 1);
  assert.match(u.err, /Unknown command/);
});
