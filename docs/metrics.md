# Metrics

`agent-workflow stats` reads git history (and Claude Code transcripts) and groups agent commits by `--by provider|model|tool|effort` (default `model`). Commits without `AI-Tool` and `AI-Model` trailers are human: counted in totals, never ranked.

## Metrics (per group)

| Metric | Definition |
|---|---|
| commits, sessions | Agent commits; distinct `AI-Session` ids |
| linesAdded, linesDeleted, linesChanged | From `git log --numstat` (binary files count 0) |
| linesChangedPerCommit | (added + deleted) / commits |
| filesTouched, activeDays | Distinct files; distinct commit days |
| revertRate | Commits reverted by a later commit / commits. Only the direct target of a revert is marked |
| fixUpRate | Commits marked fixed-up / commits (heuristic below) |
| errorRate | Commits reverted or fixed up / commits |
| toolErrorRate | Tool results with `is_error` / tool results, from transcripts; null without transcripts |
| outputTokensPerCommit | Output tokens / commits that have transcripts |
| tokensPerCommit | (input + output + cache read + cache write) tokens / commits that have transcripts. Cache reads usually dominate it, so it measures how much context was re-read as much as how much was generated |

Rates are null (shown `-`) when the denominator is 0, never NaN.

Tokens belong to a session and are split across that session's agent commits. When grouping by model or provider, each assistant line counts for its own model. A commit attributed to a subagent uses that subagent's transcript only.

## Boards

Groups under `minCommits` (default 10) are left out and listed as "not enough data".

- **Best overall**: mean percentile rank, scaled 0 to 100, over errorRate (lower better), toolErrorRate (lower better), linesChangedPerCommit (higher better, capped at the 95th percentile so one giant commit cannot win) and tokensPerCommit (lower better). Metrics with no data for any group are skipped.
- **Most output**: commits, then lines changed.
- **Fewest errors**: errorRate ascending.
- **Most reliable tools**: toolErrorRate ascending (needs transcripts).
- **Most efficient**: tokensPerCommit ascending (needs transcripts).

Ties are broken by commit count, then name; `unknown` sorts last.

## The fix-up heuristic

A commit whose subject matches `fix|fixes|fixed|bug|broken|revert|hotfix|regression|review` (whole word, any case), made within 72 hours of an earlier agent commit and touching a file that commit touched, marks the nearest earlier agent commit per shared file as fixed up. It is a heuristic: it flags unrelated "fix" commits on a shared file and misses fixes that do not say so. Read errorRate as a signal, not a verdict.

## Coverage and attribution

- **Coverage**: "tokens from N of M agent commits": M agent commits in the period, N of them have a transcript (read now, or saved in the session cache). Token metrics use only those N.
- **Re-attribution**: Claude Code subagents share the parent's session id and environment, so the hook stamps the parent's model. `stats` finds each commit's `git commit` tool result in the main or subagent transcript (within 2 seconds before to 60 seconds after the commit time) and that transcript's model replaces the trailer's. The report shows how many commits changed model this way.
- **Session cache**: `<dataDir>/sessions.json` holds, per session and per subagent, the token and tool-call counts, model names, timestamps, commit event times and per-commit attributions (sha to model). Written atomically; a corrupt or unwritable file is ignored. `--no-cache` bypasses it.

## What is read from transcripts

Claude Code only (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR/projects`), streamed line by line. Read: `timestamp`; on assistant lines `message.model`, `message.id` (only to drop streamed duplicates), `message.usage` token counts, the `name` of tool calls and, for Bash only, whether the command contains `git ... commit` (the command is not kept); on user lines the `tool_use_id` and `is_error` of tool results. Never read, stored, logged or printed: prompts, replies, tool inputs and outputs, file paths, or any other field. The cache and every report hold numbers, ids, model names and timestamps only.
