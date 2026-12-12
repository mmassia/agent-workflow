import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, percentile } from '../src/rank.js';

const g = (name, o = {}) => ({ name, commits: 20, linesChanged: 100, linesChangedCapped: 100, linesChangedCappedPerCommit: 5, errorRate: 0.1, toolErrorRate: null, outputTokensPerCommit: null, ...o });

test('percentile', () => {
  assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(percentile([], 0.5), null);
});

test('boards, scores 0-100, small groups separated', () => {
  const r = rank([
    g('good', { errorRate: 0, linesChangedCappedPerCommit: 50, linesChangedCapped: 1500, commits: 30 }),
    g('mid', { errorRate: 0.2, linesChangedCappedPerCommit: 20 }),
    g('bad', { errorRate: 0.5, linesChangedCappedPerCommit: 5 }),
    g('tiny', { commits: 3 }),
  ]);
  const overall = r.boards.find((b) => b.id === 'best-overall');
  assert.equal(overall.entries[0].name, 'good');
  assert.equal(overall.entries[0].value, 100);
  assert.equal(overall.entries[2].value, 0);
  assert.match(overall.definition, /percentile/);
  assert.deepEqual(r.notEnoughData, [{ name: 'tiny', commits: 3 }]);
  assert.ok(!r.boards.some((b) => b.id === 'most-efficient' || b.id === 'most-reliable-tools'));
  for (const b of r.boards) {
    assert.ok(b.definition.length > 10);
    assert.ok(!b.entries.some((e) => e.name === 'tiny'));
  }
  assert.equal(r.boards.find((b) => b.id === 'most-output').entries[0].name, 'good');
  assert.equal(r.boards.find((b) => b.id === 'fewest-errors').entries[0].name, 'good');
});

test('transcript boards appear with data; ties by commits then name; unknown last', () => {
  const r = rank([
    g('b', { outputTokensPerCommit: 10, freshInputPerCommit: 7, cacheReadPerCommit: 1e6, toolErrorRate: 0.1 }),
    g('a', { outputTokensPerCommit: 10, toolErrorRate: 0.1 }),
    g('unknown', { outputTokensPerCommit: 10, toolErrorRate: 0.1, commits: 50 }),
    g('c', { outputTokensPerCommit: 5, cacheReadPerCommit: 9e9, toolErrorRate: 0.5, commits: 25 }),
  ]);
  const eff = r.boards.find((b) => b.id === 'most-efficient');
  // ranked by output tokens; huge cache reads on c do not count against it
  assert.deepEqual(eff.entries.map((e) => e.name), ['c', 'a', 'b', 'unknown']);
  assert.equal(eff.metric, 'outputTokensPerCommit');
  assert.equal(eff.entries[2].freshInputPerCommit, 7);
  assert.equal(eff.entries[0].cacheReadPerCommit, 9e9);
  assert.ok(r.boards.find((b) => b.id === 'most-reliable-tools'));
});

test('most output ranks by capped lines, commits secondary', () => {
  const r = rank([g('many', { commits: 50, linesChangedCapped: 100, linesChanged: 100 }), g('big', { commits: 12, linesChangedCapped: 900, linesChanged: 90000 })]);
  const out = r.boards.find((b) => b.id === 'most-output');
  assert.deepEqual(out.entries.map((e) => [e.name, e.value, e.commits]), [['big', 900, 12], ['many', 100, 50]]);
});

test('fewer than 3 groups: scaled to best, no 50/50 tie', () => {
  // each wins two metrics; percentiles would tie at 50
  const r = rank([
    g('x', { errorRate: 0.3, toolErrorRate: 0.01, linesChangedCappedPerCommit: 100, outputTokensPerCommit: 20000 }),
    g('y', { errorRate: 0.5, toolErrorRate: 0.03, linesChangedCappedPerCommit: 120, outputTokensPerCommit: 18000 }),
  ]);
  const o = r.boards.find((b) => b.id === 'best-overall');
  assert.match(o.definition, /Fewer than 3 groups/);
  assert.notEqual(o.entries[0].value, o.entries[1].value);
  assert.equal(o.entries[0].name, 'x');
  // x: (1 + 1 + 100/120 + 18000/20000) / 4
  assert.ok(Math.abs(o.entries[0].value - (100 * (1 + 1 + 100 / 120 + 0.9)) / 4) < 1e-9);
  assert.ok(o.entries.every((e) => e.value >= 0 && e.value <= 100));
});

test('scaled to best handles zeros', () => {
  const r = rank([g('x', { errorRate: 0 }), g('y', { errorRate: 0.2 })]);
  const o = r.boards.find((b) => b.id === 'best-overall');
  assert.ok(o.entries.every((e) => Number.isFinite(e.value)));
  assert.equal(o.entries[0].name, 'x');
});

test('no groups', () => {
  const r = rank([]);
  assert.deepEqual(r.boards, []);
});
