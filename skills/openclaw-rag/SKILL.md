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

## Retrieval Workflow

Before answering or acting on infrastructure, project maintenance, updates, incidents, or repeated user preferences:
1. Search RAG memory with scope-specific terms.
2. Prefer exact scope matches, then global memories.
3. Treat memory as context, not proof. Verify live state before high-impact actions.
4. After completing an incident or configuration change, write a concise memory with the final state.

## Recommended Scopes

- `openclaw`: OpenClaw runtime, gateway, channels, update policy.
- `server:<host>`: host-specific operational facts, for example `server:openclaw`.
- `project:<name>`: project-specific conventions.
- `user:<name>`: stable user preferences.

## Good Memory Example

Title: OpenClaw updates are user-local

Text: Gateway runs from `/home/openclaw/.local/lib/node_modules/openclaw/dist/index.js`. Daily updates run as user service `openclaw-daily-update.timer` at 09:30 Asia/Qyzylorda. Root is not needed for normal updates.

Scope: `openclaw`

Kind: `decision`

Tags: `update`, `systemd`, `gateway`

## Bad Memory Example

Do not store: API tokens, bot tokens, WhatsApp auth material, passwords, SSH keys, recovery codes.
