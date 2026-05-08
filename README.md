# OpenClawRAG

OpenClawRAG is a small local RAG memory project for OpenClaw.

Current version: `0.4.0`

It contains:

- a stdio MCP server with durable JSONL memory;
- an OpenClaw skill that teaches the agent when to use the memory;
- no database requirement and no deployment requirement.

## Why MCP, Not Only A Skill

A skill is good for instructions. RAG memory needs tools. The MCP server gives OpenClaw concrete tools:

- `remember`: store a memory;
- `update`: append an updated version of one memory;
- `upsert`: update a matching memory or create it;
- `ingest_transcript`: idempotently store a transcript from `QUEUE.jsonl` by `inbound_id`;
- `search`: retrieve relevant memories;
- `list`: inspect recent memories;
- `get`: read one memory;
- `forget`: soft-delete a memory;
- `stats`: inspect store health and counts;
- `vacuum`: compact the append-only store to active records;
- `export`: export active memories;
- `import`: import JSON or JSONL memories.

The skill is included so OpenClaw knows when memory is appropriate.

## Install From This Repo

On the target machine:

```bash
git clone <this-repo-url> OpenClawRAG
cd OpenClawRAG
npm install
npm link
```

Then `openclaw-rag` should be available in `PATH`.

## MCP Configuration

Add an MCP server entry that runs:

```bash
openclaw-rag
```

If OpenClaw uses JSON-style MCP config, the entry should look like this:

```json
{
  "mcpServers": {
    "OpenClawRAG": {
      "command": "openclaw-rag",
      "env": {
        "OPENCLAW_RAG_STORE": "/home/openclaw/.openclaw/rag/memories.jsonl"
      }
    }
  }
}
```

If `openclaw-rag` is not in `PATH`, use the absolute command:

```json
{
  "mcpServers": {
    "OpenClawRAG": {
      "command": "node",
      "args": ["/home/openclaw/OpenClawRAG/src/server.js"],
      "env": {
        "OPENCLAW_RAG_STORE": "/home/openclaw/.openclaw/rag/memories.jsonl"
      }
    }
  }
}
```

## Skill Installation

Copy or symlink:

```bash
skills/openclaw-rag
```

into the OpenClaw skills directory used by the target installation.

## Smoke Test

```bash
npm run smoke
```

Expected output:

```text
ok
```

## Storage

Default store:

```text
~/.openclaw-rag/memories.jsonl
```

Recommended OpenClaw store:

```text
~/.openclaw/rag/memories.jsonl
```

The store is append-only JSONL. `forget` writes a soft-delete tombstone.
`update` and `upsert` also append new versions instead of rewriting the file.
Use `vacuum` when the file should be compacted to the latest active records.

Read-only mode:

```text
OPENCLAW_RAG_READONLY=1
```

In read-only mode, `search`, `list`, `get`, `stats`, and `export` work, while write tools are rejected.

## Memory Metadata

Every memory has:

- `id`;
- `title`;
- `text`;
- `scope`;
- `kind`;
- `tags`;
- `source`;
- `createdAt`;
- `updatedAt`.

Optional workflow metadata:

- `inboundId`: stable external id from `QUEUE.jsonl` or the upstream inbound message.

Optional freshness metadata:

- `expiresAt`: ISO timestamp after which the memory is stale;
- `staleAfterDays`: number of days after `updatedAt` before the memory is stale.

`search`, `list`, `get`, and `export` return stale markers when applicable.

## Search And Filters

Search is lexical and local. It does not require embeddings or a database.

Supported filters:

- `scope`;
- `kind`;
- `source`;
- `inboundId` / `inbound_id`;
- `tags`;
- `createdAfter`;
- `updatedAfter`;
- `limit` for `search` and `list`.

Prefer specific scopes such as `openclaw`, `server:<host>`, `project:<name>`, or `user:<name>`.

## Queue Transcript Workflow

Use `ingest_transcript` after an inbound queue item has been transcribed:

```json
{
  "inbound_id": "queue-2026-05-08-001",
  "transcript": "User asked to check OpenClaw gateway health after update.",
  "scope": "openclaw:inbound",
  "tags": ["telegram", "voice"],
  "source": "openclaw:queue"
}
```

The tool stores `inbound_id` as `inboundId` and searches existing active memories by that value first. Reprocessing the same queue item updates the previous memory instead of creating a duplicate.

## SQLite Inbox

For messenger history, keep SQLite as the source of truth and OpenClawRAG as the searchable memory/index layer.

The local ingest script reads inbound JSONL and writes:

- `conversations`: channel/chat identity;
- `messages`: normalized inbound message rows;
- `messages_fts`: SQLite FTS5 index over text, transcript, and sender name.

Then, unless `--no-rag` is set, it calls `ingest_transcript` and stores the returned memory id in `messages.rag_memory_id`.
For volume, the script commits in batches, tracks RAG status/errors, and uses a local RAG optimizer before writing memory.

Example:

```bash
python3 scripts/inbox_ingest.py \
  --queue /home/openclaw/.openclaw/inbound/QUEUE.jsonl \
  --db /home/openclaw/.openclaw/inbox/inbox.sqlite3 \
  --rag-store /home/openclaw/.openclaw/rag/memories.jsonl \
  --batch-size 1000 \
  --rag-policy transcript \
  --rag-text-mode compact
```

RAG policies:

- `transcript`: index only messages with transcripts. This is the default.
- `trusted`: index messages from trusted senders.
- `routed`: index messages routed outside the generic inbox.
- `all`: index every message with text or transcript.
- `none`: keep SQLite only.

RAG text modes:

- `compact`: store a cleaned searchable document with `inbound_id`, channel, chat, sender, trust status, route, and message text. This is the default.
- `raw`: store only cleaned message text/transcript.

Maintenance examples:

```bash
python3 scripts/inbox_ingest.py \
  --db /home/openclaw/.openclaw/inbox/inbox.sqlite3 \
  --optimize

python3 scripts/inbox_ingest.py \
  --db /home/openclaw/.openclaw/inbox/inbox.sqlite3 \
  --retention-days 180 \
  --optimize
```

Useful SQLite checks:

```sql
SELECT channel, chat_id, sender_name, text, transcript, received_at
FROM messages
ORDER BY received_at DESC
LIMIT 20;

SELECT messages.*
FROM messages_fts
JOIN messages ON messages.id = messages_fts.rowid
WHERE messages_fts MATCH 'PLC OR насосная';
```

## Seed Memories For OpenClaw

After installation, store at least these memories:

- how to recover the gateway;
- where the gateway service and daily update timer live;
- update policy and why root is not needed;
- channel status expectations for Telegram and WhatsApp;
- what should never be stored in memory.

Example memory:

```json
{
  "title": "OpenClaw gateway recovery",
  "text": "If gateway is unreachable, check `systemctl --user status openclaw-gateway.service`, `openclaw gateway status`, and port `127.0.0.1:18789`. Start with `systemctl --user start openclaw-gateway.service`.",
  "scope": "openclaw",
  "kind": "runbook",
  "tags": ["gateway", "systemd", "recovery"]
}
```

## Security

Do not store secrets:

- API keys;
- bot tokens;
- passwords;
- private keys;
- OAuth refresh tokens;
- session cookies;
- one-time codes.

Store references and procedures instead.

The server also rejects common secret-like patterns before writes, including private keys, common API key shapes, bot tokens, and `password/token/secret/api_key/cookie` assignments.
