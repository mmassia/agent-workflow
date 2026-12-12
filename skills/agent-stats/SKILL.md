---
name: agent-stats
description: Report how AI models, providers and tools perform in a repo, from commit trailers and Claude Code transcripts. Use when asked "which model is best", "how are my agents doing", "compare Opus and Sonnet", or for agent or model stats.
metadata:
  version: 0.1.0
---

# agent-stats

## Steps

1. Run `npx github:maxmammia/agent-workflow stats` in the repo (use the local `agent-workflow` bin if it is installed). Add `--repo <path>` for other repos, `--since 30d` for a period, `--by tool` or `--by effort` to regroup.
2. Read the output and answer briefly: who tops each board, one insight, and the caveats that matter:
   - Groups under the minimum commit count are not ranked ("not enough data").
   - Error rate is a heuristic (reverts and fix-up commits), not a verdict.
   - Check the Coverage line: token metrics only cover commits with a transcript.
3. If the user would like this regularly, offer `schedule --every week` (a local report file, nothing sent anywhere). Run it only after they say yes. `schedule --off` undoes it.

If it says no agent commits were found, the repo has no `AI-Tool` and `AI-Model` trailers yet: offer `install-hook`, and run it only on their yes.
