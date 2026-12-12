import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summarizeLines, summarizeSessions, findRepoSessionIds, attributeCommits, commitEventsOf } from '../src/transcripts.js';
import { parseLog } from '../src/git.js';
import { aggregate } from '../src/metrics.js';
import { rank } from '../src/rank.js';

const asst = (id, model, i, o, cr = 0, cw = 0, ts = '2026-01-01T00:00:00Z') =>
  JSON.stringify({ type: 'assistant', timestamp: ts, cwd: '/SECRET/path', message: { id, model, content: [{ type: 'text', text: 'SECRET reply' }], usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw } } });
const user = (errs, ts = '2026-01-01T00:01:00Z') =>
  JSON.stringify({ type: 'user', timestamp: ts, message: { content: [ ...errs.map((e) => ({ type: 'tool_result', tool_use_id: 'SECRET', is_error: e, content: 'SECRET output' })), { type: 'text', text: 'SECRET prompt' } ] } });

const lines = [
  asst('m1', 'claude-opus-5-5', 10, 20, 100, 5),
  asst('m1', 'claude-opus-5-5', 10, 25, 100, 5), // streamed duplicate: last wins
  asst('m2', 'claude-sonnet-4-20250514', 1, 2),
  user([false, true, false]),
  'not json {',
  '"a string"',
  '',
  asst('m3', 'SECRET model with spaces', 1, 1, 0, 0, '2026-01-01T00:05:00Z'),
];

test('summarizeLines numbers only', () => {
  const s = summarizeLines(lines, 'sess-1');
  assert.equal(s.session, 'sess-1');
  assert.equal(s.inputTokens, 12);
  assert.equal(s.outputTokens, 28);
  assert.equal(s.cacheRead, 100);
  assert.equal(s.cacheWrite, 5);
  assert.equal(s.toolCalls, 3);
  assert.equal(s.toolErrors, 1);
  assert.equal(s.turns, 3);
  assert.deepEqual(s.models, ['claude-opus-5-5', 'claude-sonnet-4', 'unknown']);
  assert.equal(s.firstAt, '2026-01-01T00:00:00.000Z');
  assert.equal(s.lastAt, '2026-01-01T00:05:00.000Z');
  assert.equal(s.skippedLines, 2);
});

test('SECRET never reaches any output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'));
  try {
    const proj = join(dir, '-some-proj');
    mkdirSync(join(proj, 'sess-1', 'subagents'), { recursive: true });
    writeFileSync(join(proj, 'sess-1.jsonl'), lines.join('\n'));
    writeFileSync(join(proj, 'sess-1', 'subagents', 'agent-ab12.jsonl'), [asst('s1', 'claude-sonnet-4', 7, 3), user([true])].join('\n'));
    const sums = await summarizeSessions(['sess-1', 'missing', '../etc'], { dir });
    const commits = parseLog(
      `\x1e${'a'.repeat(40)}\x1f1000\x1fAnn\x1fAdd\x1fclaude-code\x1fclaude-opus-5-5\x1fhigh\x1fsess-1\x1f\x1f\x1f\n\n1\t1\ta.js\n`);
    const groups = aggregate(commits, sums, { by: 'model' });
    const out = JSON.stringify({ sums, groups, ranked: rank(groups, { minCommits: 1 }) });
    assert.ok(!out.includes('SECRET'));
    assert.ok(!out.includes('/path'));
    assert.deepEqual(findRepoSessionIds('/some/proj', { dir }), ['sess-1']);
    // merged session includes the subagent; agent summary is separate
    const merged = sums.find((s) => s.session === 'sess-1' && s.transcript === 'all');
    const sub = sums.find((s) => s.transcript === 'ab12');
    assert.equal(merged.inputTokens, 12 + 7);
    assert.equal(merged.toolErrors, 2);
    assert.equal(sub.inputTokens, 7);
    assert.equal(sums.length, 3); // all, main, ab12
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const bash = (id, model, cmd, ts) =>
  JSON.stringify({ type: 'assistant', timestamp: ts, message: { id: 'x' + id, model, content: [{ type: 'tool_use', id, name: 'Bash', input: { command: cmd } }], usage: { input_tokens: 1, output_tokens: 1 } } });
const result = (id, ts) =>
  JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'SECRET' }] } });

test('commit events and attribution: subagent commit beats the trailer model', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-'));
  try {
    const proj = join(dir, '-p');
    mkdirSync(join(proj, 'S', 'subagents'), { recursive: true });
    writeFileSync(join(proj, 'S.jsonl'), [
      bash('t1', 'claude-opus-5-5', 'git status', '2026-01-01T00:00:00Z'),
      result('t1', '2026-01-01T00:00:01Z'),
      bash('t2', 'claude-opus-5-5', 'cd x && git add -A\ngit commit -m "SECRET msg"', '2026-01-01T01:00:00Z'),
      result('t2', '2026-01-01T01:00:05Z'),
    ].join('\n'));
    writeFileSync(join(proj, 'S', 'subagents', 'agent-ab12.jsonl'), [
      bash('u1', 'claude-sonnet-4-20250514', 'git commit -m "SECRET"', '2026-01-01T00:10:00Z'),
      result('u1', '2026-01-01T00:10:03Z'),
    ].join('\n'));
    const sums = await summarizeSessions(['S'], { dir });
    const events = commitEventsOf(sums);
    assert.equal(events.length, 2);
    assert.ok(!JSON.stringify(sums).includes('SECRET'));
    const T = (iso) => Date.parse(iso);
    const mk = (sha, iso) => ({ sha, time: T(iso), human: false, session: 'S', model: 'claude-opus-5-5', agent: null });
    const out = attributeCommits(
      [mk('sub', '2026-01-01T00:10:02Z'), mk('par', '2026-01-01T01:00:04Z'), mk('none', '2026-01-02T00:00:00Z'), { ...mk('h', '2026-01-01T00:10:02Z'), human: true }],
      events,
    );
    assert.equal(out[0].model, 'claude-sonnet-4');
    assert.equal(out[0].agent, 'ab12');
    assert.equal(out[1].model, 'claude-opus-5-5');
    assert.equal(out[1].agent, null);
    assert.equal(out[1].attributed, true);
    assert.equal(out[2].attributed, undefined); // unmatched keeps the trailer
    assert.equal(out[3].attributed, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each event matches one commit only, nearest first', () => {
  const ev = [{ session: 'S', transcript: 'main', model: 'claude-opus-5-5', at: 10000 }];
  const cs = [
    { sha: 'a', time: 5000, human: false, session: 'S', model: 'm', agent: null },
    { sha: 'b', time: 9000, human: false, session: 'S', model: 'm', agent: null },
    { sha: 'c', time: 80000, human: false, session: 'S', model: 'm', agent: null }, // event is before it: out of window
  ];
  const out = attributeCommits(cs, ev);
  assert.deepEqual(out.map((c) => c.attributed ?? false), [false, true, false]);
});
