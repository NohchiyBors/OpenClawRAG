# Changelog

All notable changes to OpenClawRAG are documented here.

## 0.2.0 - 2026-05-08

### Added
- Added `update` to append corrected versions of existing memories.
- Added `upsert` to update stable memories by `title` + `scope` + `kind`, or create them when missing.
- Added `stats` for store path, size, active count, tombstones, scopes, and kinds.
- Added `vacuum` to compact append-only JSONL storage to latest active records.
- Added `export` and `import` for backup and migration workflows.
- Added write-time secret scanning for common private keys, API keys, bot tokens, and password/token assignments.
- Added `OPENCLAW_RAG_READONLY=1` mode.
- Added search/list/export filters for `kind`, `source`, `tags`, `createdAfter`, and `updatedAfter`.
- Added freshness metadata: `expiresAt` and `staleAfterDays`.
- Added `STATUS.md` for local project state.

### Changed
- Search results, list results, get results, and exports now include stale markers when applicable.
- README and OpenClaw skill instructions now describe memory maintenance workflows.
- Package version is now `0.2.0`.

### Fixed
- Fixed soft-delete handling so `forget` tombstones hide older active records.
- Fixed lexical scoring so recency boost no longer returns records with no query match.

### Verified
- `node --check src/server.js`
- `npm run smoke`
- Targeted MCP stdio checks for all new tools.
- Read-only mode check.

## 0.1.0 - 2026-05-08

### Added
- Initial stdio MCP server with durable JSONL memory.
- Added `remember`, `search`, `list`, `get`, and `forget`.
- Added OpenClaw skill for operational memory usage.
- Added install guide and smoke test.
