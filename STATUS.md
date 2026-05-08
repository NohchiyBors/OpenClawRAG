# STATUS: OpenClawRAG Volume Inbox Integration

Date: `2026-05-08`
Owner: `Rustam + Codex`

## Goal
Attach OpenClawRAG to the inbound processing workflow:
- accept `QUEUE.jsonl` stable ids as `inbound_id`;
- store transcripts in RAG with traceable `inboundId` metadata;
- make retries idempotent;
- keep messenger history in SQLite as inbox source-of-truth;
- support higher-volume ingest with batches, RAG policy, status tracking, and maintenance;
- document the queue-to-transcript-to-RAG handoff.

## State
- Phase: `release prep`
- Status: `release-ready locally`
- Current focus: `deploy 0.4.0 to OpenClaw when ready`

## Checklist
- [x] Inspect current server, README, install guide, and skill.
- [x] Add `inboundId` memory metadata.
- [x] Add idempotent `ingest_transcript` MCP tool.
- [x] Add `inboundId` filters and search indexing.
- [x] Add local SQLite inbox ingest script.
- [x] Add batch ingest, RAG policies, and RAG text optimizer.
- [x] Add RAG status/error fields and maintenance controls.
- [x] Update README and skill workflow documentation.
- [x] Run SQLite inbox volume verification.
- [x] Run smoke and targeted MCP checks.

## Verification
- `python -m py_compile scripts/inbox_ingest.py`: passed.
- `node --check src/server.js`: passed.
- `npm run smoke`: passed.
- SQLite inbox volume scenario: passed for batch size 2, repeated ingest deduplication, default `transcript` RAG policy, `all` RAG policy, short-message skip, `rag_status` updates, FTS search, and maintenance `--optimize --retention-days`.

## Notes
- `inbound_id` is accepted at the tool boundary and stored as canonical `inboundId`.
- Reprocessing the same inbound item updates the existing active memory.
- Messenger archive data lives in SQLite; RAG stores searchable transcript/memory references.
- Default RAG policy is `transcript`, so high-volume plain chat stays in SQLite unless explicitly indexed.
- RAG optimizer is local and rule-based for now; LLM summarization can be added later as a separate classifier/summarizer step.
- Keep storing only transcripts and operational context, never secrets.
