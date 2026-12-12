# agent-workflow

Plan features with a strong model and build them in fresh sessions on a cheaper one.
A git hook stamps every agent commit with the tool, model, effort and session.
Stats read those trailers to rank providers, models and tools.

## Install

Claude Code:

```
/plugin marketplace add maxmammia/agent-workflow
/plugin install agent-workflow@agent-workflow
```

Any other agent (Cursor, Codex, Gemini CLI, ...): clone, then symlink the skills into the folder your agent reads (`~/.claude/skills`, `.agents/skills` or `.cursor/skills`):

```
git clone https://github.com/maxmammia/agent-workflow
ln -s "$PWD/agent-workflow/skills/"* ~/.claude/skills/
```

Commit hook, in the repo you want stamped:

```
npx github:maxmammia/agent-workflow install-hook
```

Analytics:

```
npx github:maxmammia/agent-workflow stats
```

## The workflow

```mermaid
flowchart LR
  P[Plan session, strong model] --> F[docs/plans/feature.md]
  F --> B1[Build session 1, cheap model]
  F --> B2[Build session 2, cheap model]
  B1 --> R[Review session, strong model]
  B2 --> R
  R --> C[Commit with trailers]
```

## Commit trailers

```
Fix pagination on the campaigns list

AI-Tool: claude-code
AI-Model: claude-sonnet-5-5
AI-Effort: medium
AI-Session: 3f2a9c1e-0000-0000-0000-000000000000
```

Claude Code, Cursor and Gemini CLI are detected. For others set `AI_AGENT`, `AI_TOOL` or `AI_MODEL` in the agent's environment, or have the agent write the trailers itself.

## Analytics

```
npx github:maxmammia/agent-workflow stats                       # this repo, last 90 days
npx github:maxmammia/agent-workflow stats --repo ~/a --repo ~/b --since 30d --by tool
npx github:maxmammia/agent-workflow stats --json                 # or --md report.md
npx github:maxmammia/agent-workflow report                       # writes <reportsDir>/<date>.md and .json
npx github:maxmammia/agent-workflow schedule --every week        # local launchd job (macOS); prints a crontab line (Linux) or schtasks command (Windows)
```

Sample output (synthetic data):

```
agent-workflow stats: 2026-09-13 to 2026-12-12 (90d)
Repos: acme-app
Commits: 30 agent, 0 human
Coverage: tokens from 30 of 30 agent commits (transcripts + cache)
0 commits re-attributed from transcripts

Best overall
Fewer than 3 groups, so not percentiles: mean of each metric scaled to the best group (best = 100, others in proportion) across error rate (lower better), tool error rate (lower better), lines changed per commit (higher better, each commit capped at the 95th percentile) and output tokens per commit (lower better). Metrics with no data are skipped.
#  Model              Score  Commits
-  -----------------  -----  -------
1  claude-sonnet-5-5  91.6   15
2  claude-opus-5-5    62.5   15

Most output
Lines changed (added plus deleted), each commit capped at the 95th percentile of commit sizes so a generated file cannot win; commits shown alongside.
#  Model              Lines (capped)  Lines changed  Commits
-  -----------------  --------------  -------------  -------
1  claude-opus-5-5    249             249            15
2  claude-sonnet-5-5  248             249            15

Fewest errors
Share of commits reverted, or fixed by another session within 72 hours (lower is better).
#  Model              Error rate  Commits
-  -----------------  ----------  -------
1  claude-sonnet-5-5  0.0%        15
2  claude-opus-5-5    20.0%       15

Most reliable tools
Share of tool calls that returned an error, from transcripts (lower is better).
#  Model              Tool errors  Commits
-  -----------------  -----------  -------
1  claude-sonnet-5-5  6.7%         15
2  claude-opus-5-5    13.3%        15

Most efficient
Output tokens per commit, from transcripts (lower is better). Fresh input (input plus cache writes) and cache reads are shown, not ranked.
#  Model              Output/commit  Fresh input/commit  Cache reads/commit  Commits
-  -----------------  -------------  ------------------  ------------------  -------
1  claude-opus-5-5    14.0k          69.0k               400.0k              15
2  claude-sonnet-5-5  21.0k          82.0k               400.0k              15

By model
Model              Commits  Lines +/-  Error rate  Tool errors  Output/commit  Fresh input/commit  Cache reads/commit
-----------------  -------  ---------  ----------  -----------  -------------  ------------------  ------------------
claude-opus-5-5    15       +249/-0    20.0%       13.3%        14.0k          69.0k               400.0k
claude-sonnet-5-5  15       +230/-19   0.0%        6.7%         21.0k          82.0k               400.0k

Insights
- claude-opus-5-5 had an error rate of 20.0% (15 commits) against 0.0% for claude-sonnet-5-5 (15 commits).
- claude-opus-5-5 wrote the fewest output tokens per commit: 14.0k and 69.0k fresh input.
```

Commits made by a Claude Code subagent carry the parent's model in the trailer; `stats` corrects them from the transcripts and reports how many it re-attributed. Claude Code deletes old transcripts, so every run saves the per-session token numbers (numbers only, never text) to `<dataDir>/sessions.json` and uses them when a transcript is gone. `--no-cache` skips reading and writing it.

Scheduling: `schedule --every day|week [--at HH:MM]` replaces any existing job; `schedule --off` removes it; `schedule --status` shows it. On Linux nothing touches your crontab unless you add `--install`. `--dry-run` prints what would be written. A failed scheduled run leaves `<reportsDir>/last-error.log`.

Config (optional) at `${XDG_CONFIG_HOME:-~/.config}/agent-workflow/config.json`:

```json
{ "repos": ["/path/to/repo"], "since": "90d", "minCommits": 10, "transcripts": true, "dataDir": "~/.local/share/agent-workflow", "reportsDir": "~/.local/share/agent-workflow/reports" }
```

`dataDir` defaults to `${XDG_DATA_HOME:-~/.local/share}/agent-workflow` (also `--data-dir` or `AGENT_WORKFLOW_DATA_DIR`); `reportsDir` defaults to `<dataDir>/reports`.

Every metric and board is defined in docs/metrics.md.

## Privacy

Nothing leaves your machine. Transcripts are read for numbers only (token counts, error flags, timestamps); no text from them is stored or printed.

## License

MIT
