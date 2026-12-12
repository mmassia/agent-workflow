# <feature>

## Goal
What changes for the user, in two or three sentences.

## Read first
Docs and files a builder must read before changing anything. A builder reads only this plan and these.

## Changes
Numbered, so session prompts can cite them.
1. <file or area>: what changes and why.

## Edges
Answer each, or write "n/a" with a reason.
- What happens on delete (of a record this touches, or something linked to it)?
- What happens on relink or rename?
- What happens on timeout or error of each outside call, and what is the undo for each write?
- What happens to closed, published or archived records?
- What server-side limits apply (size, rate, permissions, concurrency)?

## Out of scope
What this deliberately does not do.

## Done when
Observable checks, including the repo's test command.

## Decisions
Choices made during planning and why, so builders do not reopen them.

## Sessions and prompts
| # | Session | Changes | Model | Review after |
|---|---------|---------|-------|--------------|
| 1 | <part> | 1-3 | cheap | yes/no and why |

Each prompt is pasteable into a fresh session:

### Session 1: <feature> <part> (<model>)
```
Session 1: <feature> <part> (<model>)

Plan: docs/plans/<feature>.md, changes <n>-<m>.
Landed already: <what earlier sessions did>.
Do not touch: <files or areas>.
Verify: the repo's test command; <feature-specific check>.
Commit at the end.
```

Include a review prompt (strong model) for sessions that write stored or linked data or touch the repo's risky areas.
