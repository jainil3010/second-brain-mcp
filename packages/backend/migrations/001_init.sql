-- Initial schema for Second Brain
-- Schema version 1

CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- secret_key: base64url-encoded 32-byte random secret. Used directly as HMAC key.
-- Treat this column like a password. Protect the DB file accordingly.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  secret_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS pair_requests (
  id TEXT PRIMARY KEY,
  -- Short-lived pairing secret. Hashed so an attacker with DB read cannot
  -- impersonate a pending pair. Consumed within 5 min.
  secret_hash TEXT NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  url TEXT,
  title TEXT,
  text_extracted TEXT,
  source TEXT NOT NULL DEFAULT 'mobile',
  extraction_status TEXT NOT NULL DEFAULT 'pending',
  extraction_error TEXT,
  content_type TEXT,
  site_name TEXT,
  author TEXT,
  published_at TEXT,
  image_url TEXT,
  metadata_json TEXT,
  review_status TEXT NOT NULL DEFAULT 'approved',
  device_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS items_created_at_idx ON items (created_at DESC);
CREATE INDEX IF NOT EXISTS items_url_idx ON items (url);
CREATE INDEX IF NOT EXISTS items_review_status_idx ON items (review_status);
CREATE INDEX IF NOT EXISTS items_source_idx ON items (source);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS item_tags (
  item_id TEXT NOT NULL,
  tag_id INTEGER NOT NULL,
  PRIMARY KEY (item_id, tag_id),
  FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS item_tags_tag_idx ON item_tags (tag_id);

-- FTS5 virtual table over items: title + text_extracted
CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
  title,
  text_extracted,
  content='items',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

-- Triggers to keep FTS in sync with items
CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
  INSERT INTO items_fts (rowid, title, text_extracted)
  VALUES (new.rowid, new.title, new.text_extracted);
END;

CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
  INSERT INTO items_fts (items_fts, rowid, title, text_extracted)
  VALUES ('delete', old.rowid, old.title, old.text_extracted);
END;

CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE ON items BEGIN
  INSERT INTO items_fts (items_fts, rowid, title, text_extracted)
  VALUES ('delete', old.rowid, old.title, old.text_extracted);
  INSERT INTO items_fts (rowid, title, text_extracted)
  VALUES (new.rowid, new.title, new.text_extracted);
END;

-- Log this migration
INSERT INTO schema_version (version) VALUES (1);
