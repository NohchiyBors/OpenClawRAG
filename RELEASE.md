# Release Instructions

Use this checklist to publish or deploy an OpenClawRAG version.

## Current Release

Version: `0.2.0`

## Pre-Release Checks

Run from the repository root:

```bash
node --check src/server.js
npm run smoke
```

Also run targeted MCP checks for changed tools when tool behavior changes.

## Version Files

Keep these in sync:

- `package.json`
- `src/server.js` `SERVER_VERSION`
- `README.md` current version
- `CHANGELOG.md`
- `VERSIONING.md`

## Local Deployment

On the target OpenClaw machine:

```bash
cd /home/openclaw/OpenClawRAG
git pull
npm install
npm link
npm run smoke
```

Configure OpenClaw MCP to run:

```bash
openclaw-rag
```

Recommended store:

```bash
OPENCLAW_RAG_STORE=/home/openclaw/.openclaw/rag/memories.jsonl
```

Optional read-only mode:

```bash
OPENCLAW_RAG_READONLY=1
```

## Skill Deployment

Install or symlink:

```bash
/home/openclaw/OpenClawRAG/skills/openclaw-rag
```

as an OpenClaw skill named:

```text
openclaw-rag
```

## Post-Deploy Checks

- Ask OpenClaw to list available MCP tools for `OpenClawRAG`.
- Run a memory `stats` call.
- Search a known memory.
- Store a non-secret test memory only if writes are enabled.
- Confirm secret-like text is rejected before storing real operational notes.

## Safety

Do not publish memories or examples containing:

- API keys;
- bot tokens;
- passwords;
- private keys;
- OAuth refresh tokens;
- session cookies;
- one-time codes.
