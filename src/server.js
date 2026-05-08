#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "openclaw-rag";
const SERVER_VERSION = "0.4.0";
const DEFAULT_LIMIT = 8;
const MAX_TEXT_CHARS = 20000;
const MAX_IMPORT_RECORDS = 10000;

let storePath =
  process.env.OPENCLAW_RAG_STORE ||
  path.join(os.homedir(), ".openclaw-rag", "memories.jsonl");
const readOnly = process.env.OPENCLAW_RAG_READONLY === "1";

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

function readRecords() {
  ensureStore();
  const lines = fs.readFileSync(storePath, "utf8").split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // Ignore corrupt lines instead of losing the rest of the memory store.
    }
  }
  return records;
}

function appendRecord(record) {
  assertWritable();
  ensureStore();
  fs.appendFileSync(storePath, `${JSON.stringify(record)}\n`, "utf8");
}

function latestById() {
  const map = new Map();
  for (const record of readRecords()) map.set(record.id, record);
  return [...map.values()].filter((record) => !record.deletedAt);
}

function allLatestById() {
  const map = new Map();
  for (const record of readRecords()) map.set(record.id, record);
  return [...map.values()];
}

function assertWritable() {
  if (readOnly) throw new Error("OpenClawRAG is running in read-only mode");
}

function makeId() {
  return `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function searchable(record) {
  return [
    record.title,
    record.text,
    record.inboundId,
    record.scope,
    record.kind,
    ...(record.tags || []),
    record.source
  ].filter(Boolean).join(" ");
}

function normalizeTags(tags) {
  return Array.isArray(tags) ? tags.map(String).slice(0, 20) : [];
}

function normalizeKind(kind) {
  const allowed = new Set(["fact", "decision", "runbook", "incident", "preference", "todo", "note"]);
  const value = String(kind || "note");
  return allowed.has(value) ? value : "note";
}

function normalizeInboundId(value) {
  const id = String(value ?? "").trim();
  if (!id) return "";
  return id.slice(0, 200);
}

function parseDate(value, field) {
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`Invalid ${field}: ${value}`);
  return time;
}

function secretFindings(value) {
  const text = String(value || "");
  const patterns = [
    { type: "private_key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { type: "github_token", pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/ },
    { type: "openai_key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
    { type: "aws_access_key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
    { type: "telegram_bot_token", pattern: /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/ },
    { type: "password_assignment", pattern: /\b(pass(word)?|token|secret|api[_-]?key|cookie)\s*[:=]\s*["']?[^"'\s]{8,}/i }
  ];
  return patterns.filter(({ pattern }) => pattern.test(text)).map(({ type }) => type);
}

function assertNoSecrets(...values) {
  const findings = [...new Set(values.flatMap(secretFindings))];
  if (findings.length) {
    throw new Error(`Potential secret detected: ${findings.join(", ")}. Store references and procedures instead.`);
  }
}

function makeRecord(args, existing = {}) {
  const next = {
    ...existing,
    id: existing.id || makeId(),
    title: String(args.title ?? existing.title ?? "").slice(0, 200),
    text: String(args.text ?? existing.text ?? "").slice(0, MAX_TEXT_CHARS),
    scope: String(args.scope ?? existing.scope ?? "global"),
    kind: normalizeKind(args.kind ?? existing.kind),
    tags: args.tags !== undefined ? normalizeTags(args.tags) : normalizeTags(existing.tags),
    source: String(args.source ?? existing.source ?? "openclaw"),
    createdAt: existing.createdAt || now(),
    updatedAt: now()
  };
  const inboundId = normalizeInboundId(args.inboundId ?? args.inbound_id ?? existing.inboundId);
  if (inboundId) next.inboundId = inboundId;
  else delete next.inboundId;
  if (args.expiresAt !== undefined) next.expiresAt = args.expiresAt ? new Date(parseDate(args.expiresAt, "expiresAt")).toISOString() : undefined;
  if (args.staleAfterDays !== undefined) next.staleAfterDays = Math.max(0, Number(args.staleAfterDays || 0));
  delete next.deletedAt;
  delete next.deleteReason;
  return next;
}

function staleInfo(record) {
  const reasons = [];
  const expiresAt = parseDate(record.expiresAt, "expiresAt");
  if (expiresAt && expiresAt <= Date.now()) reasons.push("expired");
  if (record.staleAfterDays !== undefined) {
    const updatedAt = parseDate(record.updatedAt || record.createdAt, "updatedAt");
    const ageDays = (Date.now() - updatedAt) / 864e5;
    if (ageDays > Number(record.staleAfterDays)) reasons.push("staleAfterDays");
  }
  return { stale: reasons.length > 0, staleReasons: reasons };
}

function applyFilters(records, args = {}) {
  const requestedTags = Array.isArray(args.tags) ? args.tags.map(normalizeText) : [];
  const createdAfter = parseDate(args.createdAfter, "createdAfter");
  const updatedAfter = parseDate(args.updatedAfter, "updatedAfter");
  return records
    .filter((record) => !args.scope || record.scope === args.scope)
    .filter((record) => !args.kind || record.kind === args.kind)
    .filter((record) => !args.source || record.source === args.source)
    .filter((record) => !normalizeInboundId(args.inboundId ?? args.inbound_id) || record.inboundId === normalizeInboundId(args.inboundId ?? args.inbound_id))
    .filter((record) => !createdAfter || Date.parse(record.createdAt || 0) >= createdAfter)
    .filter((record) => !updatedAfter || Date.parse(record.updatedAt || record.createdAt || 0) >= updatedAfter)
    .filter((record) => requestedTags.every((tag) => (record.tags || []).map(normalizeText).includes(tag)));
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
  if (score === 0) return 0;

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
        source: { type: "string", description: "Where this memory came from.", default: "openclaw" },
        inboundId: { type: "string", description: "Optional stable inbound queue/message id for traceability." },
        expiresAt: { type: "string", description: "Optional ISO timestamp after which this memory should be treated as stale." },
        staleAfterDays: { type: "number", description: "Optional number of days after update before this memory should be treated as stale." }
      },
      required: ["title", "text"]
    }
  },
  {
    name: "update",
    description: "Append an updated version of one memory by id. Secret-like values are rejected.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        text: { type: "string" },
        scope: { type: "string" },
        kind: { type: "string", enum: ["fact", "decision", "runbook", "incident", "preference", "todo", "note"] },
        tags: { type: "array", items: { type: "string" } },
        source: { type: "string" },
        inboundId: { type: "string" },
        expiresAt: { type: "string" },
        staleAfterDays: { type: "number" }
      },
      required: ["id"]
    }
  },
  {
    name: "upsert",
    description: "Update an existing memory matching title/scope/kind, or create it if no match exists.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        text: { type: "string" },
        scope: { type: "string", default: "global" },
        kind: { type: "string", enum: ["fact", "decision", "runbook", "incident", "preference", "todo", "note"], default: "note" },
        tags: { type: "array", items: { type: "string" }, default: [] },
        source: { type: "string", default: "openclaw" },
        inboundId: { type: "string" },
        expiresAt: { type: "string" },
        staleAfterDays: { type: "number" }
      },
      required: ["title", "text"]
    }
  },
  {
    name: "ingest_transcript",
    description: "Idempotently store a transcript produced from QUEUE.jsonl using inbound_id/inboundId as the stable external id.",
    inputSchema: {
      type: "object",
      properties: {
        inbound_id: { type: "string", description: "Stable id from QUEUE.jsonl. Alias for inboundId." },
        inboundId: { type: "string", description: "Stable id from QUEUE.jsonl." },
        transcript: { type: "string", description: "Transcript text to store in RAG." },
        text: { type: "string", description: "Alias for transcript." },
        title: { type: "string", description: "Optional title. Defaults to Transcript <inboundId>." },
        scope: { type: "string", default: "openclaw:inbound" },
        kind: { type: "string", enum: ["fact", "decision", "runbook", "incident", "preference", "todo", "note"], default: "note" },
        tags: { type: "array", items: { type: "string" }, default: [] },
        source: { type: "string", default: "openclaw:queue" },
        staleAfterDays: { type: "number" }
      }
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
        kind: { type: "string" },
        source: { type: "string" },
        inboundId: { type: "string" },
        inbound_id: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        createdAfter: { type: "string" },
        updatedAfter: { type: "string" },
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
        source: { type: "string" },
        inboundId: { type: "string" },
        inbound_id: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        createdAfter: { type: "string" },
        updatedAfter: { type: "string" },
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
  },
  {
    name: "stats",
    description: "Show OpenClaw RAG store path, size, record counts, scopes, kinds, and tombstones.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "vacuum",
    description: "Compact the append-only JSONL store to the latest active records, removing superseded versions and tombstones.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "export",
    description: "Export active memories as JSON, optionally filtered by scope, kind, source, tags, and dates.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string" },
        kind: { type: "string" },
        source: { type: "string" },
        inboundId: { type: "string" },
        inbound_id: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        createdAfter: { type: "string" },
        updatedAfter: { type: "string" }
      }
    }
  },
  {
    name: "import",
    description: "Import memories from a JSON array or JSONL string. Existing ids are preserved unless they conflict.",
    inputSchema: {
      type: "object",
      properties: {
        data: { type: "string", description: "JSON array or JSONL records to import." },
        source: { type: "string", description: "Override source for imported records." }
      },
      required: ["data"]
    }
  }
];

async function callTool(name, args = {}) {
  if (name === "remember") {
    assertNoSecrets(args.title, args.text, args.tags?.join(" "));
    const record = makeRecord(args);
    appendRecord(record);
    return toolResult({ ok: true, memory: record });
  }

  if (name === "update") {
    assertNoSecrets(args.title, args.text, args.tags?.join(" "));
    const existing = latestById().find((item) => item.id === args.id);
    if (!existing) throw new Error(`Memory not found: ${args.id}`);
    const record = makeRecord(args, existing);
    appendRecord(record);
    return toolResult({ ok: true, memory: record });
  }

  if (name === "upsert") {
    assertNoSecrets(args.title, args.text, args.tags?.join(" "));
    const scope = String(args.scope || "global");
    const kind = normalizeKind(args.kind || "note");
    const title = String(args.title || "").slice(0, 200);
    const existing = latestById().find((item) =>
      item.scope === scope &&
      item.kind === kind &&
      normalizeText(item.title) === normalizeText(title)
    );
    const record = makeRecord({ ...args, title, scope, kind }, existing || {});
    appendRecord(record);
    return toolResult({ ok: true, action: existing ? "updated" : "created", memory: record });
  }

  if (name === "ingest_transcript") {
    const inboundId = normalizeInboundId(args.inboundId ?? args.inbound_id);
    if (!inboundId) throw new Error("ingest_transcript requires inbound_id or inboundId");
    const transcript = String(args.transcript ?? args.text ?? "").trim();
    if (!transcript) throw new Error("ingest_transcript requires transcript text");
    const tags = [...new Set(["inbound", "transcript", ...normalizeTags(args.tags)])];
    assertNoSecrets(args.title, transcript, tags.join(" "));
    const existing = latestById().find((item) => item.inboundId === inboundId);
    const record = makeRecord({
      title: args.title || `Transcript ${inboundId}`,
      text: transcript,
      scope: args.scope || "openclaw:inbound",
      kind: args.kind || "note",
      tags,
      source: args.source || "openclaw:queue",
      inboundId,
      staleAfterDays: args.staleAfterDays
    }, existing || {});
    appendRecord(record);
    return toolResult({ ok: true, action: existing ? "updated" : "created", memory: record });
  }

  if (name === "search") {
    const queryTokens = tokenize(args.query || "");
    const limit = Math.min(Number(args.limit || DEFAULT_LIMIT), 50);
    const results = applyFilters(latestById(), args)
      .map((record) => ({ record, score: scoreRecord(record, queryTokens) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ record, score }) => ({ ...record, ...staleInfo(record), score: Number(score.toFixed(2)) }));
    return toolResult({ query: args.query, count: results.length, results });
  }

  if (name === "list") {
    const limit = Math.min(Number(args.limit || DEFAULT_LIMIT), 100);
    const records = applyFilters(latestById(), args)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, limit)
      .map((record) => ({ ...record, ...staleInfo(record) }));
    return toolResult({ count: records.length, memories: records });
  }

  if (name === "get") {
    const record = latestById().find((item) => item.id === args.id);
    if (!record) throw new Error(`Memory not found: ${args.id}`);
    return toolResult({ ...record, ...staleInfo(record) });
  }

  if (name === "forget") {
    const record = latestById().find((item) => item.id === args.id);
    if (!record) throw new Error(`Memory not found: ${args.id}`);
    appendRecord({ ...record, deletedAt: now(), deleteReason: String(args.reason || "") });
    return toolResult({ ok: true, id: args.id });
  }

  if (name === "stats") {
    ensureStore();
    const records = readRecords();
    const active = latestById();
    const stat = fs.statSync(storePath);
    const countBy = (field) => Object.fromEntries(
      [...active.reduce((map, record) => {
        const key = record[field] || "unknown";
        map.set(key, (map.get(key) || 0) + 1);
        return map;
      }, new Map()).entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))
    );
    return toolResult({
      storePath,
      readOnly,
      sizeBytes: stat.size,
      totalRecords: records.length,
      activeMemories: active.length,
      tombstones: records.filter((record) => record.deletedAt).length,
      scopes: countBy("scope"),
      kinds: countBy("kind")
    });
  }

  if (name === "vacuum") {
    assertWritable();
    const before = readRecords().length;
    const active = latestById().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    ensureStore();
    fs.writeFileSync(storePath, active.map((record) => JSON.stringify(record)).join("\n") + (active.length ? "\n" : ""), "utf8");
    return toolResult({ ok: true, beforeRecords: before, afterRecords: active.length, removedRecords: before - active.length });
  }

  if (name === "export") {
    return toolResult({ memories: applyFilters(latestById(), args).map((record) => ({ ...record, ...staleInfo(record) })) });
  }

  if (name === "import") {
    assertWritable();
    let incoming;
    const raw = String(args.data || "").trim();
    try {
      incoming = raw.startsWith("[")
        ? JSON.parse(raw)
        : raw.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    } catch (error) {
      throw new Error(`Invalid import data: ${error.message}`);
    }
    if (!Array.isArray(incoming)) throw new Error("Import data must be a JSON array or JSONL records");
    if (incoming.length > MAX_IMPORT_RECORDS) throw new Error(`Import is limited to ${MAX_IMPORT_RECORDS} records`);
    const existingIds = new Set(allLatestById().map((record) => record.id));
    const imported = [];
    for (const item of incoming) {
      assertNoSecrets(item.title, item.text, item.tags?.join(" "));
      const record = makeRecord({ ...item, source: args.source || item.source }, {});
      if (item.id && !existingIds.has(String(item.id))) record.id = String(item.id);
      existingIds.add(record.id);
      appendRecord(record);
      imported.push(record);
    }
    return toolResult({ ok: true, imported: imported.length, memories: imported });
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
  storePath = process.env.OPENCLAW_RAG_STORE || path.join(os.tmpdir(), `openclaw-rag-${process.pid}.jsonl`);
  await callTool("remember", {
    title: "Gateway recovery",
    text: "If OpenClaw gateway is down, check systemctl --user status openclaw-gateway.service and port 18789.",
    scope: "openclaw",
    kind: "runbook",
    tags: ["gateway", "systemd"]
  });
  await callTool("ingest_transcript", {
    inbound_id: "smoke-inbound-1",
    transcript: "User reported gateway recovery status for inbound smoke test.",
    scope: "openclaw:inbound"
  });
  const result = await callTool("search", { query: "gateway port 18789", scope: "openclaw" });
  const parsed = JSON.parse(result.content[0].text);
  if (!parsed.count) throw new Error("Smoke search returned no results");
  const inboundResult = await callTool("search", { query: "smoke test", inbound_id: "smoke-inbound-1" });
  const inboundParsed = JSON.parse(inboundResult.content[0].text);
  if (!inboundParsed.count) throw new Error("Smoke inbound transcript search returned no results");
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
