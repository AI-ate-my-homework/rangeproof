# rangeproof

## Rules
- Node.js 22.18+, TypeScript strict, ESM. `.ts` files run directly (type stripping), so use erasable syntax only and `.ts` import extensions.
- Tests use `node:test`. Before finishing, run `npm run typecheck`, `npm test` and `npm run plug-test`.
- Never install from the `@omega` npm scope. Omega is `@future-agi/omega-core`, pinned exactly.
- Read Omega's type declarations before using its API; do not guess.
- Every side effect checks whether it already happened, keyed by the job id.
- Never commit secrets, databases or `state/`.
- `runs/` holds real run logs and is committed as evidence: never ignore it. Tests write their logs under `state/` or a temp directory.

## Lessons
- Installing packages needs network approval, and an unattended run has nobody to give it. Allow network before the run (`--allow-network`, or `[permissions] unattended_network_consent = "allow"`) or run `npm install` by hand first.
- `runs/` was first added to `.gitignore` without being asked. Ignore only what the task lists.
- Omega stores an interrupted run as `failed` with `WORKFLOW_CHECKPOINT_RUNNING_METADATA_KEY` in its metadata. Never decide from the status alone.
