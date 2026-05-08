#!/usr/bin/env python3
"""Ingest inbound message JSONL into SQLite and optionally OpenClawRAG."""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DB = Path.home() / ".openclaw" / "inbox" / "inbox.sqlite3"
DEFAULT_RAG_STORE = Path.home() / ".openclaw" / "rag" / "memories.jsonl"
DEFAULT_BATCH_SIZE = 1000
DEFAULT_MIN_RAG_CHARS = 12
DEFAULT_MAX_RAG_CHARS = 6000


SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA temp_store=MEMORY;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(channel, chat_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  inbound_id TEXT UNIQUE,
  channel TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  message_id TEXT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  sender_id TEXT,
  sender_name TEXT,
  message_timestamp TEXT,
  text TEXT,
  media_path TEXT,
  transcript TEXT,
  message_type TEXT,
  trust_status TEXT,
  workflow_route TEXT,
  rag_memory_id TEXT,
  ingest_status TEXT NOT NULL DEFAULT 'stored',
  rag_status TEXT NOT NULL DEFAULT 'pending',
  rag_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error_at TEXT,
  raw_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(channel, chat_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_messages_inbound_id ON messages(inbound_id);
CREATE INDEX IF NOT EXISTS idx_messages_channel_chat ON messages(channel, chat_id);
CREATE INDEX IF NOT EXISTS idx_messages_chat_received ON messages(channel, chat_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_received_at ON messages(received_at);
CREATE INDEX IF NOT EXISTS idx_messages_trust_status ON messages(trust_status);
CREATE INDEX IF NOT EXISTS idx_messages_workflow_route ON messages(workflow_route);
CREATE INDEX IF NOT EXISTS idx_messages_rag_memory_id ON messages(rag_memory_id);
CREATE INDEX IF NOT EXISTS idx_messages_rag_status ON messages(rag_status);
CREATE INDEX IF NOT EXISTS idx_messages_ingest_status ON messages(ingest_status);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  text,
  transcript,
  sender_name,
  content='messages',
  content_rowid='id'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, text, transcript, sender_name)
  VALUES (new.id, new.text, new.transcript, new.sender_name);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, text, transcript, sender_name)
  VALUES ('delete', old.id, old.text, old.transcript, old.sender_name);
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, text, transcript, sender_name)
  VALUES ('delete', old.id, old.text, old.transcript, old.sender_name);
  INSERT INTO messages_fts(rowid, text, transcript, sender_name)
  VALUES (new.id, new.text, new.transcript, new.sender_name);
END;
"""


MIGRATIONS = [
  ("ingest_status", "ALTER TABLE messages ADD COLUMN ingest_status TEXT NOT NULL DEFAULT 'stored'"),
  ("rag_status", "ALTER TABLE messages ADD COLUMN rag_status TEXT NOT NULL DEFAULT 'pending'"),
  ("rag_error", "ALTER TABLE messages ADD COLUMN rag_error TEXT"),
  ("retry_count", "ALTER TABLE messages ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0"),
  ("last_error_at", "ALTER TABLE messages ADD COLUMN last_error_at TEXT"),
]


def utc_now() -> str:
  return datetime.now(timezone.utc).isoformat()


def as_text(value: Any) -> str | None:
  if value is None:
    return None
  text = str(value).strip()
  return text or None


def first_text(item: dict[str, Any], names: list[str]) -> str | None:
  for name in names:
    value = item
    for part in name.split("."):
      if not isinstance(value, dict) or part not in value:
        value = None
        break
      value = value[part]
    text = as_text(value)
    if text:
      return text
  return None


def normalize_record(item: dict[str, Any]) -> dict[str, Any]:
  sender = item.get("sender") if isinstance(item.get("sender"), dict) else {}
  channel = first_text(item, ["channel", "platform", "source.channel"]) or "unknown"
  chat_id = first_text(item, ["chat_id", "chatId", "conversation_id", "conversationId", "peer_id", "from", "source.chat_id"]) or "unknown"
  message_id = first_text(item, ["message_id", "messageId", "id", "source.message_id"])
  inbound_id = first_text(item, ["inbound_id", "inboundId"])
  if not inbound_id and channel != "unknown" and chat_id != "unknown" and message_id:
    inbound_id = f"{channel}:{chat_id}:{message_id}"

  text = first_text(item, ["text", "body", "message.text", "payload.text"])
  transcript = first_text(item, ["transcript", "speech.transcript", "audio.transcript"])
  media_path = first_text(item, ["media_path", "mediaPath", "file_path", "filePath", "attachment.path"])
  message_type = first_text(item, ["message_type", "messageType", "type"]) or ("media" if media_path else "text")

  return {
    "inbound_id": inbound_id,
    "channel": channel,
    "chat_id": chat_id,
    "message_id": message_id,
    "sender_id": first_text(item, ["sender_id", "senderId", "from_id", "sender.id"]) or as_text(sender.get("id")),
    "sender_name": first_text(item, ["sender_name", "senderName", "from_name", "sender.name"]) or as_text(sender.get("name")),
    "message_timestamp": first_text(item, ["timestamp", "message_timestamp", "messageTimestamp", "date", "created_at"]),
    "text": text,
    "media_path": media_path,
    "transcript": transcript,
    "message_type": message_type,
    "trust_status": first_text(item, ["trust_status", "trustStatus"]) or "unknown",
    "workflow_route": first_text(item, ["workflow_route", "workflowRoute"]) or "inbox",
    "raw_json": json.dumps(item, ensure_ascii=False, sort_keys=True),
    "received_at": first_text(item, ["received_at", "receivedAt"]) or utc_now(),
  }


def connect_db(path: Path) -> sqlite3.Connection:
  path.parent.mkdir(parents=True, exist_ok=True)
  conn = sqlite3.connect(path)
  conn.row_factory = sqlite3.Row
  conn.executescript(SCHEMA)
  migrate_db(conn)
  return conn


def migrate_db(conn: sqlite3.Connection) -> None:
  columns = {row["name"] for row in conn.execute("PRAGMA table_info(messages)")}
  for column, statement in MIGRATIONS:
    if column not in columns:
      conn.execute(statement)


def get_conversation(conn: sqlite3.Connection, channel: str, chat_id: str, title: str | None) -> int:
  now = utc_now()
  conn.execute(
    """
    INSERT INTO conversations(channel, chat_id, title, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(channel, chat_id) DO UPDATE SET
      title=COALESCE(excluded.title, conversations.title),
      updated_at=excluded.updated_at
    """,
    (channel, chat_id, title, now, now),
  )
  row = conn.execute(
    "SELECT id FROM conversations WHERE channel=? AND chat_id=?",
    (channel, chat_id),
  ).fetchone()
  return int(row["id"])


def upsert_message(conn: sqlite3.Connection, record: dict[str, Any]) -> sqlite3.Row:
  conversation_id = get_conversation(conn, record["channel"], record["chat_id"], record["sender_name"])
  now = utc_now()
  conn.execute(
    """
    INSERT INTO messages(
      inbound_id, channel, chat_id, message_id, conversation_id,
      sender_id, sender_name, message_timestamp, text, media_path, transcript,
      message_type, trust_status, workflow_route, raw_json,
      ingest_status, rag_status, created_at, received_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(inbound_id) DO UPDATE SET
      sender_id=excluded.sender_id,
      sender_name=excluded.sender_name,
      message_timestamp=excluded.message_timestamp,
      text=excluded.text,
      media_path=excluded.media_path,
      transcript=excluded.transcript,
      message_type=excluded.message_type,
      trust_status=excluded.trust_status,
      workflow_route=excluded.workflow_route,
      raw_json=excluded.raw_json,
      ingest_status='stored',
      rag_status=CASE
        WHEN messages.rag_memory_id IS NULL THEN 'pending'
        ELSE messages.rag_status
      END,
      received_at=excluded.received_at,
      updated_at=excluded.updated_at
    """,
    (
      record["inbound_id"],
      record["channel"],
      record["chat_id"],
      record["message_id"],
      conversation_id,
      record["sender_id"],
      record["sender_name"],
      record["message_timestamp"],
      record["text"],
      record["media_path"],
      record["transcript"],
      record["message_type"],
      record["trust_status"],
      record["workflow_route"],
      record["raw_json"],
      "stored",
      "pending",
      now,
      record["received_at"],
      now,
    ),
  )
  return conn.execute(
    "SELECT * FROM messages WHERE inbound_id=?",
    (record["inbound_id"],),
  ).fetchone()


def parse_rag_command(value: str | None) -> list[str]:
  if value:
    return value.split()
  server = REPO_ROOT / "src" / "server.js"
  if server.exists():
    return ["node", str(server)]
    return ["openclaw-rag"]


def should_write_rag(row: sqlite3.Row, policy: str) -> bool:
  text = row["transcript"] or row["text"]
  if not text:
    return False
  if policy == "none":
    return False
  if policy == "all":
    return True
  if policy == "transcript":
    return bool(row["transcript"])
  if policy == "trusted":
    return row["trust_status"] == "trusted"
  if policy == "routed":
    return bool(row["workflow_route"] and row["workflow_route"] != "inbox")
  raise ValueError(f"Unknown RAG policy: {policy}")


def clean_rag_text(value: str) -> str:
  lines = []
  previous_blank = False
  for raw_line in value.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
    line = " ".join(raw_line.strip().split())
    if not line:
      if not previous_blank:
        lines.append("")
      previous_blank = True
      continue
    lines.append(line)
    previous_blank = False
  return "\n".join(lines).strip()


def build_rag_text(row: sqlite3.Row, mode: str, min_chars: int, max_chars: int) -> str | None:
  body = clean_rag_text(row["transcript"] or row["text"] or "")
  if len(body) < min_chars:
    return None
  if len(body) > max_chars:
    body = body[:max_chars].rstrip() + "\n[truncated; full message is in SQLite inbox]"
  if mode == "raw":
    return body
  if mode != "compact":
    raise ValueError(f"Unknown RAG text mode: {mode}")

  header = [
    f"inbound_id: {row['inbound_id']}",
    f"channel: {row['channel']}",
    f"chat_id: {row['chat_id']}",
  ]
  if row["sender_name"]:
    header.append(f"sender: {row['sender_name']}")
  if row["message_timestamp"]:
    header.append(f"message_timestamp: {row['message_timestamp']}")
  if row["trust_status"]:
    header.append(f"trust_status: {row['trust_status']}")
  if row["workflow_route"]:
    header.append(f"workflow_route: {row['workflow_route']}")
  if row["media_path"]:
    header.append(f"media_path: {row['media_path']}")
  return "\n".join(header) + "\n\n" + body


def mark_rag_skipped(conn: sqlite3.Connection, row_id: int) -> None:
  conn.execute(
    """
    UPDATE messages
    SET rag_status='skipped', rag_error=NULL, updated_at=?
    WHERE id=? AND rag_memory_id IS NULL
    """,
    (utc_now(), row_id),
  )


def mark_rag_success(conn: sqlite3.Connection, row_id: int, memory_id: str) -> None:
  conn.execute(
    """
    UPDATE messages
    SET rag_memory_id=?, rag_status='indexed', rag_error=NULL,
      processed_at=?, updated_at=?
    WHERE id=?
    """,
    (memory_id, utc_now(), utc_now(), row_id),
  )


def mark_rag_error(conn: sqlite3.Connection, row_id: int, error: Exception) -> None:
  message = str(error)[:1000]
  conn.execute(
    """
    UPDATE messages
    SET rag_status='error', rag_error=?, retry_count=retry_count + 1,
      last_error_at=?, updated_at=?
    WHERE id=?
    """,
    (message, utc_now(), utc_now(), row_id),
  )


class RagClient:
  def __init__(self, command: list[str], store: Path | None) -> None:
    env = os.environ.copy()
    if store:
      env["OPENCLAW_RAG_STORE"] = str(store)
    self.proc = subprocess.Popen(
      command,
      cwd=str(REPO_ROOT),
      env=env,
      stdin=subprocess.PIPE,
      stdout=subprocess.PIPE,
      stderr=subprocess.PIPE,
      text=True,
      encoding="utf-8",
    )
    self.next_id = 1
    self.request("initialize")

  def close(self) -> None:
    if self.proc.stdin:
      self.proc.stdin.close()
    self.proc.terminate()
    try:
      self.proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
      self.proc.kill()

  def request(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    if not self.proc.stdin or not self.proc.stdout:
      raise RuntimeError("RAG process is not connected")
    request_id = self.next_id
    self.next_id += 1
    payload = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}
    self.proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
    self.proc.stdin.flush()
    line = self.proc.stdout.readline()
    if not line:
      stderr = self.proc.stderr.read() if self.proc.stderr else ""
      raise RuntimeError(f"RAG process exited without response: {stderr.strip()}")
    response = json.loads(line)
    if response.get("error"):
      raise RuntimeError(response["error"].get("message", "RAG request failed"))
    return response

  def ingest(self, row: sqlite3.Row, text: str | None) -> str | None:
    if not text:
      return None
    args = {
      "inbound_id": row["inbound_id"],
      "transcript": text,
      "title": f"{row['channel']} inbound {row['inbound_id']}",
      "scope": "openclaw:inbound",
      "source": "openclaw:inbox",
      "tags": [row["channel"], row["message_type"], row["trust_status"], row["workflow_route"]],
    }
    response = self.request("tools/call", {"name": "ingest_transcript", "arguments": args})
    payload = json.loads(response["result"]["content"][0]["text"])
    return payload["memory"]["id"]


def iter_jsonl(path: Path) -> Any:
  with path.open("r", encoding="utf-8") as handle:
    for line_number, line in enumerate(handle, start=1):
      if not line.strip():
        continue
      try:
        item = json.loads(line)
      except json.JSONDecodeError as error:
        raise ValueError(f"{path}:{line_number}: invalid JSON: {error}") from error
      if not isinstance(item, dict):
        raise ValueError(f"{path}:{line_number}: expected a JSON object")
      yield item


def maintain_db(conn: sqlite3.Connection, retention_days: int | None, optimize: bool) -> dict[str, int]:
  removed = 0
  if retention_days is not None:
    cutoff = time.time() - retention_days * 86400
    cutoff_iso = datetime.fromtimestamp(cutoff, timezone.utc).isoformat()
    with conn:
      cursor = conn.execute(
        """
        DELETE FROM messages
        WHERE received_at < ?
          AND COALESCE(trust_status, '') != 'trusted'
          AND COALESCE(rag_status, '') != 'indexed'
        """,
        (cutoff_iso,),
      )
      removed = cursor.rowcount if cursor.rowcount is not None else 0
  if optimize:
    conn.execute("INSERT INTO messages_fts(messages_fts) VALUES('optimize')")
    conn.commit()
    conn.execute("VACUUM")
  return {"retention_removed": removed, "optimized": 1 if optimize else 0}


def main() -> int:
  parser = argparse.ArgumentParser(description="Ingest inbound JSONL into SQLite inbox and OpenClawRAG.")
  parser.add_argument("--queue", type=Path, help="Path to QUEUE.jsonl or another inbound JSONL file.")
  parser.add_argument("--db", type=Path, default=DEFAULT_DB, help=f"SQLite inbox path. Default: {DEFAULT_DB}")
  parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help=f"Commit after this many records. Default: {DEFAULT_BATCH_SIZE}")
  parser.add_argument("--no-rag", action="store_true", help="Only write SQLite, do not call OpenClawRAG.")
  parser.add_argument("--rag-policy", choices=["all", "transcript", "trusted", "routed", "none"], default="transcript", help="Which messages are indexed into RAG. Default: transcript")
  parser.add_argument("--rag-text-mode", choices=["compact", "raw"], default="compact", help="How to transform message text before RAG. Default: compact")
  parser.add_argument("--min-rag-chars", type=int, default=DEFAULT_MIN_RAG_CHARS, help=f"Skip RAG writes shorter than this many characters. Default: {DEFAULT_MIN_RAG_CHARS}")
  parser.add_argument("--max-rag-chars", type=int, default=DEFAULT_MAX_RAG_CHARS, help=f"Truncate RAG text after this many characters. Default: {DEFAULT_MAX_RAG_CHARS}")
  parser.add_argument("--rag-command", help="Command for the RAG MCP server. Default: node ./src/server.js when available.")
  parser.add_argument("--rag-store", type=Path, default=DEFAULT_RAG_STORE, help=f"RAG JSONL store path. Default: {DEFAULT_RAG_STORE}")
  parser.add_argument("--optimize", action="store_true", help="Run FTS optimize and VACUUM after ingest or as standalone maintenance.")
  parser.add_argument("--retention-days", type=int, help="Delete old non-trusted, non-indexed messages older than this many days.")
  args = parser.parse_args()
  if not args.queue and not args.optimize and args.retention_days is None:
    parser.error("--queue is required unless --optimize or --retention-days is used")
  if args.batch_size < 1:
    parser.error("--batch-size must be >= 1")

  conn = connect_db(args.db)
  rag_policy = "none" if args.no_rag else args.rag_policy
  rag = None if rag_policy == "none" else RagClient(parse_rag_command(args.rag_command), args.rag_store)
  ingested = 0
  rag_written = 0
  rag_skipped = 0
  rag_errors = 0

  try:
    if args.queue:
      conn.execute("BEGIN")
      for item in iter_jsonl(args.queue):
        record = normalize_record(item)
        if not record["inbound_id"]:
          raise ValueError("record has no inbound_id and cannot be deterministically deduplicated")
        row = upsert_message(conn, record)
        ingested += 1
        if rag and should_write_rag(row, rag_policy):
          try:
            rag_text = build_rag_text(row, args.rag_text_mode, args.min_rag_chars, args.max_rag_chars)
            memory_id = rag.ingest(row, rag_text)
            if memory_id:
              mark_rag_success(conn, row["id"], memory_id)
              rag_written += 1
            else:
              mark_rag_skipped(conn, row["id"])
              rag_skipped += 1
          except Exception as error:
            mark_rag_error(conn, row["id"], error)
            rag_errors += 1
        else:
          mark_rag_skipped(conn, row["id"])
          rag_skipped += 1
        if ingested % args.batch_size == 0:
          conn.commit()
          conn.execute("BEGIN")
      conn.commit()
    if args.retention_days is not None or args.optimize:
      maintenance = maintain_db(conn, args.retention_days, args.optimize)
    else:
      maintenance = {"retention_removed": 0, "optimized": 0}
  finally:
    if rag:
      rag.close()
    conn.close()

  print(json.dumps({
    "ok": True,
    "db": str(args.db),
    "records": ingested,
    "rag_written": rag_written,
    "rag_skipped": rag_skipped,
    "rag_errors": rag_errors,
    **maintenance,
  }, ensure_ascii=False))
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
