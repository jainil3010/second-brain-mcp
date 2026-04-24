#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# docker-entrypoint-backend.sh
#
# Runs as user `app` (uid 1000) inside the runtime-backend image. Responsible
# for:
#   1. Verifying /data is writable (bind-mount permission sanity check).
#   2. Running SQL migrations from ./migrations against $DATABASE_PATH.
#   3. exec'ing the real CMD (node dist/index.js) so signals propagate.
#
# Migrations are applied in lexical filename order and tracked in a
# `_migrations` table so they only run once per database.
# ---------------------------------------------------------------------------
set -euo pipefail

DATA_DIR="$(dirname "${DATABASE_PATH:-/data/brain.db}")"
DB_PATH="${DATABASE_PATH:-/data/brain.db}"
MIGRATIONS_DIR="${MIGRATIONS_DIR:-/app/migrations}"

log() { printf '[entrypoint] %s\n' "$*" >&2; }

# --- 1. /data permission check ---------------------------------------------
if [ ! -d "$DATA_DIR" ]; then
  log "creating data dir $DATA_DIR"
  mkdir -p "$DATA_DIR"
fi

if [ ! -w "$DATA_DIR" ]; then
  log "FATAL: $DATA_DIR is not writable by uid=$(id -u)."
  log "       If you bind-mounted a host dir, make sure it is owned by uid 1000:"
  log "       sudo chown -R 1000:1000 ./data"
  exit 1
fi

# --- 2. Run migrations -----------------------------------------------------
# We rely on the better-sqlite3 CLI NOT being available and instead use
# node itself, which IS in the runtime image, to apply migrations via the
# same better-sqlite3 the app uses. This keeps the runtime image tiny.
if [ -d "$MIGRATIONS_DIR" ] && ls "$MIGRATIONS_DIR"/*.sql >/dev/null 2>&1; then
  log "applying migrations from $MIGRATIONS_DIR to $DB_PATH"
  node --input-type=module -e "
    import Database from 'better-sqlite3';
    import { readdirSync, readFileSync } from 'node:fs';
    import { join } from 'node:path';

    const db = new Database(process.env.DB_PATH);
    db.pragma('journal_mode = WAL');
    db.exec(\`CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );\`);

    const files = readdirSync(process.env.MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort();

    const applied = new Set(
      db.prepare('SELECT name FROM _migrations').all().map(r => r.name)
    );

    for (const file of files) {
      if (applied.has(file)) {
        console.error('[entrypoint] skip (already applied):', file);
        continue;
      }
      const sql = readFileSync(join(process.env.MIGRATIONS_DIR, file), 'utf8');
      const tx = db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
      });
      tx();
      console.error('[entrypoint] applied:', file);
    }
    db.close();
  " || {
    log "FATAL: migrations failed"
    exit 1
  }
else
  log "no migrations directory at $MIGRATIONS_DIR — skipping"
fi

# --- 3. Hand off to the real CMD -------------------------------------------
log "starting: $*"
exec "$@"
