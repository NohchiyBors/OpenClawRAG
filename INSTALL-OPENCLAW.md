# Installing OpenClawRAG Into OpenClaw

This repository is intentionally not deployed automatically.

## 1. Place The Repo

Recommended:

```bash
cd /home/openclaw
git clone <repo-url> OpenClawRAG
cd OpenClawRAG
npm install
npm link
```

## 2. Add MCP Server

Configure OpenClaw to run:

```bash
openclaw-rag
```

Recommended memory store:

```bash
OPENCLAW_RAG_STORE=/home/openclaw/.openclaw/rag/memories.jsonl
```

## 3. Add Skill

Install or symlink:

```bash
/home/openclaw/OpenClawRAG/skills/openclaw-rag
```

as an OpenClaw skill named `openclaw-rag`.

## 4. Verify

Ask OpenClaw to search memory before doing an OpenClaw maintenance task, then ask it to store a summary after the task.

## 5. First Memories

Seed these:

- OpenClaw gateway recovery runbook.
- User-local update decision.
- Daily update timer schedule.
- No-secrets memory rule.
