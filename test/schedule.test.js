import test from 'node:test';
import assert from 'node:assert/strict';
import { plist, cronLine, stripCron, schtasks, parseAt, schedule } from '../src/schedule.js';
import { loadCache, mergeCache, saveCache, pickSummary, cacheFile } from '../src/cache.js';
import { parseSince, insights } from '../src/analyze.js';
import { tmp } from '../testkit/helpers.js';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const spec = { node: '/usr/bin/node', bin: '/opt/a b/bin/agent-workflow.js', every: 'week', at: '08:05' };

test('plist: weekly Monday, absolute paths, escaped', () => {
  const p = plist({ ...spec, bin: '/opt/a&b/x.js' });
  assert.match(p, /<key>Weekday<\/key><integer>1<\/integer>/);
  assert.match(p, /<integer>8<\/integer>.*<integer>5<\/integer>/);
  assert.match(p, /a&amp;b/);
  assert.ok(!/Weekday/.test(plist({ ...spec, every: 'day' })));
});

test('cron line is tagged, quoted and replaced rather than duplicated', () => {
  const l = cronLine(spec);
  assert.match(l, /^5 8 \* \* 1 '\/usr\/bin\/node' '\/opt\/a b\/bin\/agent-workflow\.js' report # agent-workflow$/);
  assert.equal(stripCron(`MAILTO=x\n${l}\n0 1 * * * other`), 'MAILTO=x\n0 1 * * * other');
  assert.match(cronLine({ ...spec, every: 'day' }), /^5 8 \* \* \*/);
});

test('schtasks and parseAt', () => {
  assert.match(schtasks(spec).create, /\/SC WEEKLY \/D MON \/ST 08:05/);
  assert.match(schtasks(spec).remove, /Delete/);
  assert.deepEqual(parseAt('7:30'), { hour: 7, minute: 30 });
  assert.throws(() => parseAt('24:00'));
});

test('schedule dry-run on each platform touches nothing', () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    const out = schedule({ ...spec, platform, dryRun: true, home: '/nonexistent-home' }).join('\n');
    assert.match(out, /report/);
  }
  assert.throws(() => schedule({ ...spec, every: 'month', platform: 'linux' }));
});

test('parseSince and insights', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(parseSince('30d', now).from, now - 30 * 86400000);
  assert.equal(parseSince('2w', now).days, 14);
  assert.throws(() => parseSince('soon', now));
  assert.throws(() => parseSince('2027-01-01', now));
  const g = (name, commits, errorRate, outputTokensPerCommit) => ({ name, commits, errorRate, outputTokensPerCommit, freshInputPerCommit: 1 });
  const out = insights([g('a', 20, 0.1, 500), g('b', 20, 0.4, 900), g('c', 2, 0, 1)], [g('b', 20, 0.2, null)], 10, 30);
  assert.equal(out.length, 3);
  assert.match(out[0], /b had an error rate of 40\.0%.*10\.0% for a/);
  assert.match(out[1], /^a wrote the fewest output tokens per commit/);
  assert.match(out[2], /b's error rate rose from 20\.0% to 40\.0%/);
  assert.deepEqual(insights([g('a', 3, 0.1, 1)], [], 10, 30), []);
});

test('cache: whitelist drops text, merge replaces by key, save is atomic and merges', () => {
  const s = { session: 's1', transcript: 'all', byModel: { 'claude-x': { inputTokens: 1, outputTokens: 2, cacheRead: 3, cacheWrite: 4, turns: 1, text: 'SECRET' } }, inputTokens: 1, outputTokens: 2, cacheRead: 3, cacheWrite: 4, toolCalls: 5, toolErrors: 1, turns: 1, skippedLines: 0, text: 'SECRET', content: 'SECRET', commitEvents: [{ session: 's1', transcript: 'main', model: 'claude-x', at: 5, command: 'SECRET' }] };
  const p = pickSummary(s);
  assert.ok(!JSON.stringify(p).includes('SECRET'));
  assert.equal(pickSummary({ ...s, session: '../evil' }), null);
  assert.equal(pickSummary({ ...s, commitEvents: [{ session: 's1', transcript: 'main', model: 'has space SECRET', at: 1 }] }).commitEvents[0].model, 'unknown');

  const dir = tmp();
  const file = cacheFile(join(dir, 'new', 'data'));
  assert.deepEqual(loadCache(file).sessions, {});
  assert.ok(saveCache(file, [s], { abcdef1: { model: 'claude-x', agent: null } }).ok);
  assert.ok(saveCache(file, [{ ...s, session: 's2' }], {}).ok);
  const c = loadCache(file);
  assert.deepEqual(Object.keys(c.sessions).sort(), ['s1/all', 's2/all']);
  assert.equal(c.attributions.abcdef1.model, 'claude-x');
  assert.ok(!readFileSync(file, 'utf8').includes('SECRET'));
  assert.deepEqual(readdirSync(join(dir, 'new', 'data')), ['sessions.json']);
  assert.equal(mergeCache(c, [{ ...s, toolCalls: 99 }]).sessions['s1/all'].toolCalls, 99);
  rmSync(dir, { recursive: true, force: true });
});

test('saveCache failure is reported, not thrown, and leaves no temp file', () => {
  const dir = tmp();
  // parent path is a file, so mkdir fails
  saveCache(join(dir, 'ok', 'sessions.json'), [], {});
  const r = saveCache(join(dir, 'ok', 'sessions.json', 'deeper', 'sessions.json'), [], {});
  assert.equal(r.ok, false);
  rmSync(dir, { recursive: true, force: true });
});

test('stableNode prefers a PATH symlink to the same binary over a versioned path', async () => {
  const { stableNode } = await import('../src/schedule.js');
  const real = (p) => ({ '/cellar/node/24.1.0/bin/node': '/cellar/node/24.1.0/bin/node', '/brew/bin/node': '/cellar/node/24.1.0/bin/node', '/usr/bin/node': '/usr/bin/node' })[p] ?? null;
  assert.equal(stableNode('/cellar/node/24.1.0/bin/node', '/usr/bin:/brew/bin', real), '/brew/bin/node');
  assert.equal(stableNode('/cellar/node/24.1.0/bin/node', '/usr/bin', real), '/cellar/node/24.1.0/bin/node');
});
