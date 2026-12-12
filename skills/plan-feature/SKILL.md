---
name: plan-feature
description: Plan a feature with a strong model, then build it in fresh sessions on a cheaper model. Use when asked to "plan a feature", "plan then build", "split into sessions", or when a change is too big for one session.
metadata:
  version: 0.1.0
---

# plan-feature

## Rules

- One session per feature or bug. Never one long session: every turn resends the whole history.
- Features: a planning session on a **strong** model explores the code and writes `docs/plans/<feature>.md` from `plan-template.md`, then stops. Fresh building sessions on a **cheaper** model implement it from that file alone. Do not switch models mid-conversation after a long exploration: the new model re-reads the whole history uncached.
- Small changes (copy, a column, an empty state; one sentence, file named) skip the plan: a quick session on a cheaper model.
- Commit at the end of each session so the commit trailers name the model that wrote it. Delete the plan file when the feature ships.

## The plan

Every plan has an **Edges** section (deletes, relinks, timeouts, closed or published records, server-side limits; template in `plan-template.md`) and ends with **Sessions and prompts**.

Split into sessions when a part would:
- mix pure rules and storage with UI, or
- touch more than about eight files, or
- contain a risky piece (see the repo's risky areas in its AGENTS.md or CLAUDE.md) that deserves its own review.

Keep it one session when the pieces share files and are small. Run sessions in parallel only when they touch no common files.

Title each session `Session <n>: <feature> <part> (<model role or name>)`. Each prompt, pasteable into a fresh session, names: the plan file, the change numbers it covers, what earlier sessions already landed, what not to touch, how to verify, and that it commits.

Mark which sessions need a review session on a strong model after them: anything that writes stored or linked data, plus the repo's own risky areas. Include the review prompt.

## Run or hand over

- If the harness can start subagents on a chosen model: run builds as subagents on the cheap model and reviews on the strong model, passing each prompt as written. Parallel only when files do not overlap. Stop before a step that needs the human (a choice, an approval, a login, a download) and ask.
- Otherwise: paste every prompt in full in the reply, then say how to run them: a new session per prompt, the model named in the title, in order, which can run side by side, and which need a review after.

## Model roles

Examples, not requirements.

| Role | Examples |
|------|----------|
| Strong (plan, review) | Claude Opus, GPT-5-class, Gemini Pro-class |
| Cheap (build) | Claude Sonnet, GPT mini-class, Gemini Flash-class |
