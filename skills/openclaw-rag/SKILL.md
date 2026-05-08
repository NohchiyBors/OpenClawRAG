# OpenClawRAG

Use this skill when OpenClaw needs durable operational memory across sessions.

## What To Remember

Store facts that will still matter later:
- server names, ports, service units, paths, and dashboards;
- runbooks for recovery and routine maintenance;
- decisions and the reason behind them;
- user preferences and project conventions;
- incident summaries after something breaks;
- recurring schedules and automation intent.

Do not store secrets, raw tokens, passwords, private keys, session cookies, or one-time codes.
If a write is rejected by the secret scanner, rewrite the memory as a procedure or reference without the sensitive value.

## Retrieval Workflow

Before answering or acting on infrastructure, project maintenance, updates, incidents, or repeated user preferences:
1. Search RAG memory with scope-specific terms.
2. Prefer exact scope matches, then global memories.
3. Treat memory as context, not proof. Verify live state before high-impact actions.
4. Pay attention to stale markers. Verify stale or expired memories before relying on them.
5. After completing an incident or configuration change, write a concise memory with the final state.

## Write Workflow

- Use `upsert` for stable runbooks, decisions, and preferences that may already exist.
- Use `remember` for new incidents, notes, and one-off facts.
- Use `ingest_transcript` for `QUEUE.jsonl -> transcript -> RAG` writes when an inbound queue/message id is available.
- Use `update` when a specific memory id needs correction.
- Use `forget` for wrong or obsolete memories.
- Use `stats` before maintenance and `vacuum` only when compaction is intended.
- Use `export`/`import` for migration or backup workflows.

## Recommended Scopes

- `openclaw`: OpenClaw runtime, gateway, channels, update policy.
- `openclaw:inbound`: transcribed inbound queue/message items.
- `server:<host>`: host-specific operational facts, for example `server:openclaw`.
- `project:<name>`: project-specific conventions.
- `user:<name>`: stable user preferences.

## Inbound Transcript Workflow

When a queued inbound item has been transcribed:
1. Read the queue item's stable `inbound_id`.
2. Call `ingest_transcript` with `inbound_id`, the transcript text, relevant channel/source tags, and scope `openclaw:inbound` unless a narrower scope is clearly better.
3. Reuse the same `inbound_id` on retries. The RAG server will update the existing memory instead of creating a duplicate.
4. Do not store raw authentication material, session data, or one-time codes from messages.

## Good Memory Example

Title: OpenClaw updates are user-local

Text: Gateway runs from `/home/openclaw/.local/lib/node_modules/openclaw/dist/index.js`. Daily updates run as user service `openclaw-daily-update.timer` at 09:30 Asia/Qyzylorda. Root is not needed for normal updates.

Scope: `openclaw`

Kind: `decision`

Tags: `update`, `systemd`, `gateway`

## Bad Memory Example

Do not store: API tokens, bot tokens, WhatsApp auth material, passwords, SSH keys, recovery codes.
