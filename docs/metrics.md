# Metrics

`agent-workflow stats` reads git history (and Claude Code transcripts) and groups agent commits by `--by provider|model|tool|effort` (default `model`). Commits without `AI-Tool` and `AI-Model` trailers are human: counted in totals, never ranked.

## Metrics (per group)

| Metric | Definition |
|---|---|
| commits, sessions | Agent commits; distinct `AI-Session` ids |
| linesAdded, linesDeleted, linesChanged | From `git log --numstat` (binary files count 0) |
| linesChangedPerCommit | (added + deleted) / commits |
| linesChangedCapped | Sum over commits of min(added + deleted, cap), where cap is the 95th percentile of agent commit sizes in the period, so one generated lockfile cannot dominate |
| linesChangedCappedPerCommit | linesChangedCapped / commits |
| filesTouched, activeDays | Distinct files; distinct commit days |
| revertRate | Commits reverted by a later commit / commits. Only the direct target of a revert is marked |
| fixUpRate | Commits marked fixed-up / commits (heuristic below) |
| errorRate | Commits reverted or fixed up / commits |
| toolErrorRate | Tool results with `is_error` / tool results, from transcripts; null without transcripts |
| outputTokensPerCommit | Output tokens / commits that have transcripts. What the model generated: the efficiency measure |
| freshInputPerCommit | (input + cache write) tokens / commits that have transcripts. New context sent to the model |
| cacheReadPerCommit | Cache read tokens / commits that have transcripts. Context re-read from cache; shown, never ranked, because it grows with session length rather than with work done |
| tokensPerCommit | (input + output + cache read + cache write) tokens / commits that have transcripts. Cache reads usually dominate it, so it measures how much context was re-read as much as how much was generated |

Rates are null (shown `-`) when the denominator is 0, never NaN.

Tokens belong to a session and are split across that session's agent commits. When grouping by model or provider, each assistant line counts for its own model. A commit attributed to a subagent uses that subagent's transcript only.

## Boards

Groups under `minCommits` (default 10) are left out and listed as "not enough data".

- **Best overall**: a 0 to 100 score averaged over errorRate (lower better), toolErrorRate (lower better), linesChangedCappedPerCommit (higher better) and outputTokensPerCommit (lower better). Metrics with no data for any group are skipped.
  - With 3 or more ranked groups each metric becomes a percentile rank (mid-rank for ties).
  - With fewer than 3, percentile ranks (and plain min-max scaling) can only be 0 or 1, so two groups that each win two metrics would tie at 50. Instead each metric is scaled to the best group: best = 1, others in proportion (`best / x` when lower is better, `x / best` when higher is better; 0 when the best is 0 and the group is not). The board's definition line says which method was used.
- **Most output**: linesChangedCapped descending; commits shown as a secondary column.
- **Fewest errors**: errorRate ascending.
- **Most reliable tools**: toolErrorRate ascending (needs transcripts).
- **Most efficient**: outputTokensPerCommit ascending (needs transcripts). freshInputPerCommit and cacheReadPerCommit are shown beside it, not ranked: cache reads are usually 90%+ of all tokens and would make this a ranking of session length.

Ties are broken by commit count, then name; `unknown` sorts last.

## The fix-up heuristic

A commit whose subject matches `fix|fixes|fixed|bug|bugs|broken|revert|reverts|reverted|hotfix|regression` (whole word, any case), made within 72 hours of an earlier agent commit and touching a file that commit touched, marks the nearest earlier agent commit per shared file as fixed up, unless both commits carry the same `AI-Session`.

- **Same session is excluded**: a session committing and then fixing its own work is finishing it, not correcting a mistake that shipped. Claude Code subagents share their parent's session id, so a build subagent's commit fixed by a review subagent of the same parent session is not counted either.
- **"review" is not a fix word**: a planned review session's commits ("… review: …") are expected follow-ups. A review commit only counts when its subject also says fix, bug and so on.

It is a heuristic: it flags unrelated "fix" commits on a shared file and misses fixes that do not say so. Read errorRate as a signal, not a verdict.

## Coverage and attribution

- **Coverage**: "tokens from N of M agent commits": M agent commits in the period, N of them have a transcript (read now, or saved in the session cache). Token metrics use only those N.
- **Re-attribution**: Claude Code subagents share the parent's session id and environment, so the hook stamps the parent's model. `stats` finds each commit's `git commit` tool result in the main or subagent transcript (within 2 seconds before to 60 seconds after the commit time) and that transcript's model replaces the trailer's. The report shows how many commits changed model this way.
- **Session cache**: `<dataDir>/sessions.json` holds, per session and per subagent, the token and tool-call counts, model names, timestamps, commit event times and per-commit attributions (sha to model). Written atomically; a corrupt or unwritable file is ignored. `--no-cache` bypasses it.

## What is read from transcripts

Claude Code only (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR/projects`), streamed line by line. Read: `timestamp`; on assistant lines `message.model`, `message.id` (only to drop streamed duplicates), `message.usage` token counts, the `name` of tool calls and, for Bash only, whether the command contains `git ... commit` (the command is not kept); on user lines the `tool_use_id` and `is_error` of tool results. Never read, stored, logged or printed: prompts, replies, tool inputs and outputs, file paths, or any other field. The cache and every report hold numbers, ids, model names and timestamps only.
