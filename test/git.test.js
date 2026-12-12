import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLog } from '../src/git.js';

const RS = '\x1e', US = '\x1f';
const rec = (sha, at, subj, tool, model, effort, session, agent, body, stats) =>
  `${RS}${sha}${US}${at}${US}Ann${US}${subj}${US}${tool}\n${US}${model}\n${US}${effort}\n${US}${session}\n${US}${agent}\n${US}${body}${US}\n${stats}`;

const text =
  rec('a'.repeat(40), 1000, 'Add | pipe\nsecond line', 'claude-code', 'claude-opus-5-5[1m]', 'high', 'sess-1', 'agent-ab12', 'body', '\n10\t2\tsrc/a.js\n-\t-\timg.png\n3\t0\tsrc/{old => new}/b.js\n') +
  rec('b'.repeat(40), 900, 'Human change', '', '', '', '', '', '', '\n1\t1\tREADME.md\n') +
  rec('c'.repeat(40), 800, 'Revert "Add"', 'cursor', 'auto', '', '', '', `This reverts commit ${'a'.repeat(40)}.`, '\n0\t5\tsrc/a.js\n');

test('parseLog', () => {
  const [a, h, r] = parseLog(text);
  assert.equal(a.subject, 'Add | pipe\nsecond line');
  assert.equal(a.tool, 'claude-code');
  assert.equal(a.model, 'claude-opus-5-5');
  assert.equal(a.effort, 'high');
  assert.equal(a.session, 'sess-1');
  assert.equal(a.agent, 'ab12');
  assert.equal(a.time, 1000000);
  assert.equal(a.added, 13);
  assert.equal(a.deleted, 2);
  assert.deepEqual(a.files, ['src/a.js', 'img.png', 'src/new/b.js']);
  assert.equal(a.human, false);
  assert.equal(h.human, true);
  assert.equal(h.agent, null);
  assert.equal(h.session, null);
  assert.equal(r.isRevert, true);
  assert.equal(r.revertsSha, 'a'.repeat(40));
  assert.equal(r.model, 'unknown');
  assert.equal(r.agent, null);
  assert.equal(r.effort, 'n/a');
});

test('parseLog empty', () => assert.deepEqual(parseLog(''), []));
