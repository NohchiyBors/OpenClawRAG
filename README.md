# OpenClawRAG

OpenClawRAG is a small local RAG memory project for OpenClaw.

It contains:

- a stdio MCP server with durable JSONL memory;
- an OpenClaw skill that teaches the agent when to use the memory;
- no database requirement and no deployment requirement.

## Why MCP, Not Only A Skill

A skill is good for instructions. RAG memory needs tools. The MCP server gives OpenClaw concrete tools:

- `remember`: store a memory;
- `search`: retrieve relevant memories;
- `list`: inspect recent memories;
- `get`: read one memory;
- `forget`: soft-delete a memory.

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
