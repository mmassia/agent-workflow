import test from 'node:test';
import assert from 'node:assert/strict';
import { markErrors, aggregate } from '../src/metrics.js';

const H = 3600 * 1000;
let n = 0;
const c = (o) => ({ sha: 'sha' + ++n, time: 0, author: 'x', subject: 'Add', human: false, tool: 'claude-code', model: 'claude-opus-5-5', effort: 'high', session: null, agent: null, added: 1, deleted: 0, files: ['a.js'], isRevert: false, revertsSha: null, ...o });

test('revert marks only the direct target', () => {
  const a = c({ sha: 'A', time: 1 });
  const r = c({ sha: 'R', time: 2, subject: 'Revert "Add"', isRevert: true, revertsSha: 'A', files: ['z'] });
  const rr = c({ sha: 'RR', time: 3, subject: 'Revert "Revert"', isRevert: true, revertsSha: 'R', files: ['z'] });
  const m = Object.fromEntries(markErrors([rr, r, a]).map((x) => [x.sha, x]));
  assert.equal(m.A.reverted, true);
  assert.equal(m.R.reverted, true);
  assert.equal(m.RR.reverted, false);
});

test('fix-up: window, shared file, nearest only', () => {
  const a1 = c({ sha: 'a1', time: 0 });
  const a2 = c({ sha: 'a2', time: 1 * H });
  const fix = c({ sha: 'f', time: 2 * H, subject: 'Fix broken thing', human: true, tool: null, model: null });
  const late = c({ sha: 'l', time: 100 * H, subject: 'bug fix', human: true, tool: null, model: null });
  const other = c({ sha: 'o', time: 3 * H, subject: 'fix other', files: ['q.js'], human: true, tool: null, model: null });
  const m = Object.fromEntries(markErrors([late, other, fix, a2, a1]).map((x) => [x.sha, x]));
  assert.equal(m.a2.fixedUp, true);
  assert.equal(m.a1.fixedUp, false); // only the nearest earlier per file
  assert.equal(m.o.fixedUp, false);
  assert.equal(m.f.fixedUp, false);
});

test('fix-up: same session is not a fix-up; "review" is not a fix word', () => {
  const a = c({ sha: 'a', time: 0, session: 's1' });
  const own = c({ sha: 'own', time: 1 * H, subject: 'Fix typo', session: 's1' });
  const b = c({ sha: 'b', time: 2 * H, session: 's2', files: ['b.js'] });
  const rev = c({ sha: 'rev', time: 3 * H, subject: 'Feature review: tighten checks', session: 's3', files: ['b.js'] });
  const d = c({ sha: 'd', time: 4 * H, session: 's4', files: ['d.js'] });
  const other = c({ sha: 'o2', time: 5 * H, subject: 'Fix regression', session: 's5', files: ['d.js'] });
  const m = Object.fromEntries(markErrors([other, d, rev, b, own, a]).map((x) => [x.sha, x]));
  assert.equal(m.a.fixedUp, false); // its own session fixed it
  assert.equal(m.b.fixedUp, false); // a review commit is a planned follow-up
  assert.equal(m.d.fixedUp, true); // another session fixed it
});

test('fix-up ignores commits older than 72h and non-fix subjects', () => {
  const a = c({ sha: 'a', time: 0 });
  const f = c({ sha: 'f', time: 73 * H, subject: 'fix x' });
  const g = c({ sha: 'g', time: 1 * H, subject: 'Add feature' });
  const m = Object.fromEntries(markErrors([f, g, a]).map((x) => [x.sha, x]));
  assert.equal(m.a.fixedUp, false);
});

const sess = (session, byModel, calls, errs, transcript = 'all') => {
  const t = (k) => Object.values(byModel).reduce((a, x) => a + x[k], 0);
  return { session, transcript, byModel, inputTokens: t('inputTokens'), outputTokens: t('outputTokens'), cacheRead: t('cacheRead'), cacheWrite: t('cacheWrite'), toolCalls: calls, toolErrors: errs };
};
const tk = (i, o) => ({ inputTokens: i, outputTokens: o, cacheRead: 0, cacheWrite: 0, turns: 1 });

test('aggregate: rates, null not NaN, humans excluded', () => {
  const cs = [
    c({ sha: 'x1', time: 1, added: 10, deleted: 5, files: ['a'] }),
    c({ sha: 'x2', time: 2 * 24 * H, added: 1, deleted: 1, files: ['b'], model: 'claude-sonnet-4' }),
    c({ sha: 'h', human: true, tool: null, model: null }),
  ];
  const g = aggregate(cs, [], { by: 'model' });
  assert.equal(g.length, 2);
  const o = g.find((x) => x.name === 'claude-opus-5-5');
  assert.equal(o.linesChanged, 15);
  assert.equal(o.errorRate, 0);
  assert.equal(o.toolErrorRate, null);
  assert.equal(o.tokensPerCommit, null);
  assert.equal(o.outputTokensPerCommit, null);
  assert.equal(o.freshInputPerCommit, null);
  const p = aggregate(cs, [], { by: 'provider' });
  assert.equal(p.length, 1);
  assert.equal(p[0].commits, 2);
  assert.equal(p[0].activeDays, 2);
  assert.deepEqual(aggregate([], [], { by: 'tool' }), []);
});

test('aggregate: tokens split per session, per-line model, agent transcript only', () => {
  const cs = [
    c({ sha: '1', session: 's', model: 'claude-opus-5-5' }),
    c({ sha: '2', session: 's', model: 'claude-opus-5-5' }),
    c({ sha: '3', session: 's', model: 'claude-sonnet-4' }),
    c({ sha: '4', session: 'gone', model: 'claude-opus-5-5' }),
    c({ sha: '5', session: 's', agent: 'ag', model: 'claude-sonnet-4' }),
  ];
  const ss = [
    sess('s', { 'claude-opus-5-5': tk(100, 100), 'claude-sonnet-4': tk(10, 10) }, 10, 1),
    sess('s', { 'claude-sonnet-4': tk(50, 50) }, 4, 2, 'ag'),
  ];
  const by = Object.fromEntries(aggregate(cs, ss, { by: 'model' }).map((g) => [g.name, g]));
  assert.equal(by['claude-opus-5-5'].tokenCommits, 2); // commit 4 has no transcript
  assert.equal(by['claude-opus-5-5'].tokensPerCommit, 100); // 200 tokens over 2 commits
  assert.equal(by['claude-sonnet-4'].tokenCommits, 2);
  // commit 3: session s model line (20 tokens); commit 5: agent transcript (100 tokens)
  assert.equal(by['claude-sonnet-4'].tokensPerCommit, 60);
  assert.equal(by['claude-opus-5-5'].outputTokensPerCommit, 50);
  assert.equal(by['claude-opus-5-5'].freshInputPerCommit, 50);
  assert.equal(by['claude-opus-5-5'].cacheReadPerCommit, 0);
  const tool = Object.fromEntries(aggregate(cs, ss, { by: 'tool' }).map((g) => [g.name, g]));
  assert.ok(Number.isFinite(tool['claude-code'].toolErrorRate));
  // session s has 3 commits, agent transcript 1: calls 10 + 4, errors 1 + 2
  assert.ok(Math.abs(tool['claude-code'].toolErrorRate - 3 / 14) < 1e-9);
});

test('aggregate: lines capped per commit at the 95th percentile', () => {
  const cs = [];
  for (let i = 0; i < 19; i++) cs.push(c({ sha: 'n' + i, time: i, added: 10, deleted: 0, files: ['f' + i] }));
  cs.push(c({ sha: 'lock', time: 99, added: 50000, deleted: 0, files: ['lock'], model: 'claude-sonnet-4' }));
  const by = Object.fromEntries(aggregate(cs, [], { by: 'model' }).map((g) => [g.name, g]));
  assert.equal(by['claude-sonnet-4'].linesChanged, 50000);
  assert.equal(by['claude-sonnet-4'].linesChangedCapped, 10);
  assert.equal(by['claude-opus-5-5'].linesChangedCapped, 190);
});

test('aggregate rejects unknown grouping', () => assert.throws(() => aggregate([], [], { by: 'x' })));
