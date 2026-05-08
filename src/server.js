#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "openclaw-rag";
const SERVER_VERSION = "0.1.0";
const DEFAULT_LIMIT = 8;
const MAX_TEXT_CHARS = 20000;

const storePath =
  process.env.OPENCLAW_RAG_STORE ||
  path.join(os.homedir(), ".openclaw-rag", "memories.jsonl");

function ensureStore() {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  if (!fs.existsSync(storePath)) fs.writeFileSync(storePath, "", "utf8");
}

function now() {
  return new Date().toISOString();
}

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_:-]+/gu, " ")
    .trim();
}

function tokenize(value) {
  const stop = new Set([
    "the", "and", "for", "with", "this", "that", "from", "into", "что",
    "как", "для", "или", "это", "его", "она", "они", "при", "уже"
  ]);
  return normalizeText(value)
    .split(/\s+/)
    .filter((token) => token.length > 1 && !stop.has(token));
}

function readMemories() {
  ensureStore();
  const lines = fs.readFileSync(storePath, "utf8").split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (!record.deletedAt) records.push(record);
    } catch {
      // Ignore corrupt lines instead of losing the rest of the memory store.
    }
  }
  return records;
}

function appendRecord(record) {
  ensureStore();
  fs.appendFileSync(storePath, `${JSON.stringify(record)}\n`, "utf8");
}

function latestById() {
  const map = new Map();
  for (const record of readMemories()) map.set(record.id, record);
  return [...map.values()].filter((record) => !record.deletedAt);
}

function makeId() {
  return `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function searchable(record) {
  return [
    record.title,
    record.text,
    record.scope,
    record.kind,
    ...(record.tags || []),
    record.source
  ].filter(Boolean).join(" ");
}

function scoreRecord(record, queryTokens) {
  const haystack = normalizeText(searchable(record));
  if (!haystack) return 0;

  let score = 0;
  for (const token of queryTokens) {
    if (haystack.includes(token)) score += token.length > 4 ? 3 : 2;
    if ((record.tags || []).some((tag) => normalizeText(tag) === token)) score += 4;
    if (normalizeText(record.title || "").includes(token)) score += 4;
  }

  const ageHours = (Date.now() - Date.parse(record.updatedAt || record.createdAt || now())) / 36e5;
  const recencyBoost = Math.max(0, 2 - ageHours / 168);
  return score + recencyBoost;
}

function toolResult(payload) {
  return {
    content: [
      {
        type: "text",
        text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2)
      }
    ]
  };
}

const tools = [
  {
    name: "remember",
    description: "Store a durable operational memory for OpenClaw. Use for facts, decisions, runbooks, incidents, project context, and user preferences. Do not store secrets.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short human-readable title." },
        text: { type: "string", description: "Memory body. Avoid secrets and raw tokens." },
        scope: { type: "string", description: "Project, host, person, or domain scope.", default: "global" },
        kind: { type: "string", enum: ["fact", "decision", "runbook", "incident", "preference", "todo", "note"], default: "note" },
        tags: { type: "array", items: { type: "string" }, default: [] },
        source: { type: "string", description: "Where this memory came from.", default: "openclaw" }
      },
      required: ["title", "text"]
    }
  },
  {
    name: "search",
    description: "Search OpenClaw RAG memory by lexical relevance.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        scope: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        limit: { type: "integer", minimum: 1, maximum: 50, default: DEFAULT_LIMIT }
      },
      required: ["query"]
    }
  },
  {
    name: "list",
    description: "List recent OpenClaw RAG memories, optionally filtered by scope or kind.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string" },
        kind: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100, default: DEFAULT_LIMIT }
      }
    }
  },
  {
    name: "get",
    description: "Get one memory by id.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" }
      },
      required: ["id"]
    }
  },
  {
    name: "forget",
    description: "Soft-delete one memory by id.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        reason: { type: "string" }
      },
      required: ["id"]
    }
  }
];

async function callTool(name, args = {}) {
  if (name === "remember") {
    const text = String(args.text || "").slice(0, MAX_TEXT_CHARS);
    const record = {
      id: makeId(),
      title: String(args.title || "").slice(0, 200),
      text,
      scope: String(args.scope || "global"),
      kind: String(args.kind || "note"),
      tags: Array.isArray(args.tags) ? args.tags.map(String).slice(0, 20) : [],
      source: String(args.source || "openclaw"),
      createdAt: now(),
      updatedAt: now()
    };
    appendRecord(record);
    return toolResult({ ok: true, memory: record });
  }

  if (name === "search") {
    const queryTokens = tokenize(args.query || "");
    const requestedTags = Array.isArray(args.tags) ? args.tags.map(normalizeText) : [];
    const limit = Math.min(Number(args.limit || DEFAULT_LIMIT), 50);
    const results = latestById()
      .filter((record) => !args.scope || record.scope === args.scope)
      .filter((record) => requestedTags.every((tag) => (record.tags || []).map(normalizeText).includes(tag)))
      .map((record) => ({ record, score: scoreRecord(record, queryTokens) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ record, score }) => ({ ...record, score: Number(score.toFixed(2)) }));
    return toolResult({ query: args.query, count: results.length, results });
  }

  if (name === "list") {
    const limit = Math.min(Number(args.limit || DEFAULT_LIMIT), 100);
    const records = latestById()
      .filter((record) => !args.scope || record.scope === args.scope)
      .filter((record) => !args.kind || record.kind === args.kind)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, limit);
    return toolResult({ count: records.length, memories: records });
  }

  if (name === "get") {
    const record = latestById().find((item) => item.id === args.id);
    if (!record) throw new Error(`Memory not found: ${args.id}`);
    return toolResult(record);
  }

  if (name === "forget") {
    const record = latestById().find((item) => item.id === args.id);
    if (!record) throw new Error(`Memory not found: ${args.id}`);
    appendRecord({ ...record, deletedAt: now(), deleteReason: String(args.reason || "") });
    return toolResult({ ok: true, id: args.id });
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function handle(request) {
  const { id, method, params = {} } = request;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }
      }
    };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools } };
  }

  if (method === "tools/call") {
    try {
      const result = await callTool(params.name, params.arguments || {});
      return { jsonrpc: "2.0", id, result };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: error.message }
      };
    }
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  };
}

async function smoke() {
  process.env.OPENCLAW_RAG_STORE ||= path.join(os.tmpdir(), `openclaw-rag-${process.pid}.jsonl`);
  await callTool("remember", {
    title: "Gateway recovery",
    text: "If OpenClaw gateway is down, check systemctl --user status openclaw-gateway.service and port 18789.",
    scope: "openclaw",
    kind: "runbook",
    tags: ["gateway", "systemd"]
  });
  const result = await callTool("search", { query: "gateway port 18789", scope: "openclaw" });
  const parsed = JSON.parse(result.content[0].text);
  if (!parsed.count) throw new Error("Smoke search returned no results");
  console.log("ok");
}

if (process.argv.includes("--smoke")) {
  smoke().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  ensureStore();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    try {
      const response = await handle(JSON.parse(line));
      process.stdout.write(`${JSON.stringify(response)}\n`);
    } catch (error) {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: error.message }
      }) + "\n");
    }
  });
}
