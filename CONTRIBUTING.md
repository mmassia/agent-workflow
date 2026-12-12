# Contributing

- Zero runtime dependencies: only `node:` built-ins.
- Tests use `node:test`; run `npm test`. Pure functions get tests.
- One commit per change, small and focused.
- Commit trailers (`AI-Tool`, `AI-Model`, `AI-Effort`, `AI-Session`) are welcome on agent-written commits; install the hook in `hooks/`.
- Never commit transcripts, real session ids or anything from a private project; fixtures are synthetic.
