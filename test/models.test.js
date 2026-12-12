import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel, providerOf, normalizeTool } from '../src/models.js';

test('normalizeModel', () => {
  assert.equal(normalizeModel('Claude-Opus-5-5[1m]'), 'claude-opus-5-5');
  assert.equal(normalizeModel('claude-sonnet-4-20250514'), 'claude-sonnet-4');
  assert.equal(normalizeModel('us.anthropic.claude-sonnet-4-20250514-v1:0'), 'claude-sonnet-4');
  assert.equal(normalizeModel('anthropic/claude-opus-5-5'), 'claude-opus-5-5');
  assert.equal(normalizeModel('google/gemini-3-pro'), 'gemini-3-pro');
  assert.equal(normalizeModel('gpt-5'), 'gpt-5');
  for (const x of ['', 'auto', 'unknown', undefined, null, 5]) assert.equal(normalizeModel(x), 'unknown');
});

test('providerOf', () => {
  const cases = { 'claude-opus-5-5': 'anthropic', 'gpt-5': 'openai', o3: 'openai', 'o4-mini': 'openai', 'codex-mini': 'openai', 'chatgpt-4o': 'openai', 'gemini-3-pro': 'google', 'grok-4': 'xai', auto: 'unknown', '': 'unknown', 'foo-1': 'unknown', 'omega': 'unknown' };
  for (const [m, p] of Object.entries(cases)) assert.equal(providerOf(m), p, m);
  assert.equal(providerOf('us.anthropic.claude-sonnet-4-20250514-v1:0'), 'anthropic');
});

test('normalizeTool', () => {
  assert.equal(normalizeTool('Claude Code'), 'claude-code');
  assert.equal(normalizeTool('claude_code'), 'claude-code');
  assert.equal(normalizeTool('Cursor'), 'cursor');
  assert.equal(normalizeTool('Gemini CLI'), 'gemini-cli');
  assert.equal(normalizeTool(''), 'unknown');
});
