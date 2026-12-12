import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, percentile } from '../src/rank.js';

const g = (name, o = {}) => ({ name, commits: 20, linesChanged: 100, linesChangedPerCommit: 5, errorRate: 0.1, toolErrorRate: null, tokensPerCommit: null, ...o });

test('percentile', () => {
  assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(percentile([], 0.5), null);
});

test('boards, scores 0-100, small groups separated', () => {
  const r = rank([
    g('good', { errorRate: 0, linesChangedPerCommit: 50, commits: 30 }),
    g('bad', { errorRate: 0.5, linesChangedPerCommit: 5 }),
    g('tiny', { commits: 3 }),
  ]);
  const overall = r.boards.find((b) => b.id === 'best-overall');
  assert.equal(overall.entries[0].name, 'good');
  assert.equal(overall.entries[0].value, 100);
  assert.equal(overall.entries[1].value, 0);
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
    g('b', { tokensPerCommit: 10, toolErrorRate: 0.1 }),
    g('a', { tokensPerCommit: 10, toolErrorRate: 0.1 }),
    g('unknown', { tokensPerCommit: 10, toolErrorRate: 0.1, commits: 50 }),
    g('c', { tokensPerCommit: 5, toolErrorRate: 0.5, commits: 25 }),
  ]);
  const eff = r.boards.find((b) => b.id === 'most-efficient');
  assert.deepEqual(eff.entries.map((e) => e.name), ['c', 'a', 'b', 'unknown']);
  assert.ok(r.boards.find((b) => b.id === 'most-reliable-tools'));
});

test('one giant commit cannot win via lines (capped)', () => {
  const r = rank([g('a', { linesChangedPerCommit: 1e6 }), g('b', { linesChangedPerCommit: 10 }), g('c', { linesChangedPerCommit: 9 })]);
  assert.ok(r.boards[0].entries.every((e) => Number.isFinite(e.value)));
});

test('no groups', () => {
  const r = rank([]);
  assert.deepEqual(r.boards, []);
});
