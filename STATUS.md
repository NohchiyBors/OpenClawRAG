# STATUS: OpenClawRAG Memory Tools Expansion

Date: `2026-05-08`
Owner: `Rustam + Codex`

## Goal
Add practical memory-management functions to OpenClawRAG:
- update/upsert memories;
- secret scanning before writes;
- stats and vacuum;
- better filters;
- export/import;
- stale/expiration metadata.

## State
- Phase: `release prep`
- Status: `release-ready locally`
- Current focus: `awaiting publish/deploy decision`

## Checklist
- [x] Inspect current server, README, install guide, and skill.
- [x] Identify existing soft-delete read bug.
- [x] Start implementing server-side tool expansion.
- [x] Fix syntax/runtime issues after first patch.
- [x] Update README and skill documentation.
- [x] Run smoke and targeted tool checks.
- [x] Add `CHANGELOG.md`.
- [x] Add `VERSIONING.md`.
- [x] Add `RELEASE.md`.
- [x] Update `INSTALL-OPENCLAW.md`.

## Verification
- `node --check src/server.js`: passed.
- `npm run smoke`: passed.
- Targeted MCP stdio scenario: passed for tool listing, `remember`, `search`, `update`, `upsert`, `export`, `import`, `stats`, `forget`, `vacuum`, and secret rejection.
- Read-only mode check: passed for `stats` allowed and `remember` rejected.
- Final release prep checks: `node --check src/server.js` passed; `npm run smoke` passed.

## Notes
- Keep the storage simple: append-only JSONL remains the source of truth.
- Do not store or document real secrets in examples.
- `forget` must hide old active records correctly after tombstones.
