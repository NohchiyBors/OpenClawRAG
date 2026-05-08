# Changelog

All notable changes to OpenClawRAG are documented here.

## 0.4.0 - 2026-05-08

### Added
- Added batch-oriented SQLite inbox ingest controls with `--batch-size`.
- Added RAG indexing policies: `all`, `transcript`, `trusted`, `routed`, and `none`.
- Added local RAG text optimization with `compact` and `raw` modes, minimum text length, and max text truncation.
- Added inbox processing metadata: `ingest_status`, `rag_status`, `rag_error`, `retry_count`, and `last_error_at`.
- Added chat pagination and status indexes for higher-volume message history.
- Added SQLite maintenance options for FTS optimize, `VACUUM`, and retention cleanup.

### Changed
- SQLite inbox ingest now defaults to indexing transcripts only, keeping all messages in SQLite.
- RAG writes now include compact searchable context while the full raw message remains in SQLite.

## 0.3.0 - 2026-05-08

### Added
- Added `ingest_transcript` for idempotent `QUEUE.jsonl -> transcript -> RAG` writes.
- Added optional `inboundId` memory metadata and `inbound_id` input aliases for queue traceability.
- Added search/list/export filtering by `inboundId` or `inbound_id`.

### Changed
- Search now indexes `inboundId`.
- Smoke test now covers inbound transcript ingestion and uses a process-local temporary store.
- README and OpenClaw skill now document the inbound transcript workflow.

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
