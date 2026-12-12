// Pure helpers: normalise model and tool strings, derive the provider.

export function normalizeModel(raw) {
  if (typeof raw !== 'string') return 'unknown';
  let m = raw.trim().toLowerCase();
  m = m.replace(/\[[^\]]*\]\s*$/, ''); // [1m]-style suffix
  m = m.replace(/^(?:[a-z0-9-]+\.)?anthropic\./, ''); // us.anthropic. / anthropic.
  m = m.replace(/^(?:anthropic|google|openai|xai|x-ai|models)\//, '');
  m = m.replace(/-v\d+(?::\d+)?$/, ''); // bedrock -v1:0
  m = m.replace(/-(?:19|20)\d{2}-?\d{2}-?\d{2}$/, ''); // date stamp
  m = m.trim();
  if (!m || m === 'auto' || m === 'unknown' || m === 'default' || m === 'n/a') return 'unknown';
  return m;
}

export function providerOf(model) {
  const m = normalizeModel(model);
  if (m.startsWith('claude-')) return 'anthropic';
  if (/^(gpt-|o\d|codex-|chatgpt-)/.test(m)) return 'openai';
  if (m.startsWith('gemini-')) return 'google';
  if (m.startsWith('grok-')) return 'xai';
  return 'unknown';
}

export function normalizeTool(raw) {
  if (typeof raw !== 'string') return 'unknown';
  const t = raw.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!t || t === 'unknown') return 'unknown';
  if (t === 'claude' || t === 'claudecode' || t === 'claude-code') return 'claude-code';
  if (t === 'gemini' || t === 'gemini-cli' || t === 'geminicli') return 'gemini-cli';
  return t;
}
