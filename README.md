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

See docs/metrics.md.

## Privacy

Nothing leaves your machine. Transcripts are read for numbers only (token counts, error flags, timestamps); no text from them is stored or printed.

## License

MIT
