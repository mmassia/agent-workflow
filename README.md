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
Mean percentile (0-100) across error rate (lower better), tool error rate (lower better), lines changed per commit (higher better, capped at the 95th percentile) and tokens per commit (lower better). Metrics with no data are skipped.
#  Model              Score  Commits
-  -----------------  -----  -------
1  claude-opus-5-5    66.7   14
2  claude-sonnet-5-5  33.3   16

Most output
Commits, then lines changed (added plus deleted).
#  Model              Commits  Lines changed
-  -----------------  -------  -------------
1  claude-sonnet-5-5  16       290
2  claude-opus-5-5    14       296

Fewest errors
Share of commits that were reverted or fixed up soon after (lower is better).
#  Model              Error rate  Commits
-  -----------------  ----------  -------
1  claude-opus-5-5    21.4%       14
2  claude-sonnet-5-5  31.3%       16

Most efficient
Tokens (input, output and cache) per commit, from transcripts (lower is better).
#  Model              Tokens/commit  Commits
-  -----------------  -------------  -------
1  claude-sonnet-5-5  260.7k         16
2  claude-opus-5-5    410.7k         14

By model
Model              Commits  Lines +/-  Error rate  Tool errors  Tokens/commit
-----------------  -------  ---------  ----------  -----------  -------------
claude-sonnet-5-5  16       +290/-0    31.3%       -            260.7k
claude-opus-5-5    14       +263/-33   21.4%       -            410.7k

Insights
- claude-sonnet-5-5 had an error rate of 31.3% (16 commits) against 21.4% for claude-opus-5-5 (14 commits).
- claude-sonnet-5-5 was the cheapest per commit at 260.7k tokens (input, output and cache reads).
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
