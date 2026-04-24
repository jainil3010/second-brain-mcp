#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# restore.sh — restore the SQLite database from a snapshot.
#
# DANGER: this REPLACES the live database. The current DB is moved aside to
# ./data/brain.db.pre-restore-<timestamp> before the swap so you can roll back.
#
# Usage:
#   ./scripts/restore.sh ./data/backups/brain-2026-04-25-031500.db
#
# Flow:
#   1. Verify the backup file exists + passes integrity_check.
#   2. `docker compose stop backend`  (releases the file lock).
#   3. Move current brain.db aside, copy backup into place.
#   4. `docker compose start backend` (migrations run, app resumes).
# ---------------------------------------------------------------------------
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage: $0 <path-to-backup.db>" >&2
  exit 64
fi

BACKUP_FILE="$1"
SERVICE="${SERVICE:-backend}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-secondbrain}"
HOST_DATA_DIR="${HOST_DATA_DIR:-./data}"
DB_FILENAME="${DB_FILENAME:-brain.db}"
DB_PATH_IN_CONTAINER="${DB_PATH_IN_CONTAINER:-/data/$DB_FILENAME}"

log() { printf '[restore] %s\n' "$*" >&2; }
die() { log "FATAL: $*"; exit 1; }

[ -f "$BACKUP_FILE" ] || die "backup file not found: $BACKUP_FILE"

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE")
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE")
else
  die "neither 'docker compose' nor 'docker-compose' is installed"
fi

# --- 1. Verify backup integrity BEFORE we touch anything live. -------------
log "verifying integrity of $BACKUP_FILE"

# Easiest path: spin up an ephemeral container that already has better-sqlite3.
# We mount just the backup file in read-only.
ABS_BACKUP="$(cd "$(dirname "$BACKUP_FILE")" && pwd)/$(basename "$BACKUP_FILE")"
IMAGE="$("${COMPOSE[@]}" config --images 2>/dev/null | grep -i backend | head -n1 || true)"
[ -n "$IMAGE" ] || IMAGE="secondbrain-backend:local"

docker run --rm \
  -v "$ABS_BACKUP:/tmp/restore.db:ro" \
  --entrypoint node \
  "$IMAGE" \
  --input-type=module -e "
    import Database from 'better-sqlite3';
    const db = new Database('/tmp/restore.db', { readonly: true, fileMustExist: true });
    const row = db.prepare('PRAGMA integrity_check').get();
    db.close();
    if (row.integrity_check !== 'ok') {
      console.error('integrity failed:', row);
      process.exit(1);
    }
    console.error('integrity_check: ok');
  " || die "backup failed integrity check — refusing to restore"

# --- 2. Stop the backend so nothing is holding the DB open. ----------------
log "stopping $SERVICE"
"${COMPOSE[@]}" stop "$SERVICE"

# --- 3. Swap the file. -----------------------------------------------------
TIMESTAMP="$(date +%Y-%m-%d-%H%M%S)"
LIVE="$HOST_DATA_DIR/$DB_FILENAME"
ASIDE="$HOST_DATA_DIR/$DB_FILENAME.pre-restore-$TIMESTAMP"

mkdir -p "$HOST_DATA_DIR"

if [ -f "$LIVE" ]; then
  log "moving current DB aside -> $ASIDE"
  mv "$LIVE" "$ASIDE"
  # Also move -wal / -shm siblings if they exist so we don't resurrect half a
  # transaction against the restored snapshot.
  [ -f "$LIVE-wal" ] && mv "$LIVE-wal" "$ASIDE-wal" || true
  [ -f "$LIVE-shm" ] && mv "$LIVE-shm" "$ASIDE-shm" || true
fi

log "copying $BACKUP_FILE -> $LIVE"
cp "$BACKUP_FILE" "$LIVE"
# Match the uid the container runs as so the app can read/write it.
chown 1000:1000 "$LIVE" 2>/dev/null || true
chmod 0640 "$LIVE" 2>/dev/null || true

# --- 4. Start the backend again. -------------------------------------------
log "starting $SERVICE"
"${COMPOSE[@]}" start "$SERVICE"

log "done."
log "previous DB saved at: $ASIDE"
log "rollback command:     mv '$ASIDE' '$LIVE' && ${COMPOSE[*]} restart $SERVICE"
