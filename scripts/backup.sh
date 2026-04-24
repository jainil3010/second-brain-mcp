#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# backup.sh — snapshot the live SQLite database.
#
# Uses SQLite's online `.backup` so the DB can be hot while we copy it
# (better-sqlite3 in the backend is holding a connection).
#
# Output: ./data/backups/brain-YYYY-MM-DD-HHMMSS.db
# Retention: keeps the newest $BACKUP_KEEP backups (default 7), deletes older.
#
# Usage:
#   ./scripts/backup.sh                 # default compose service "backend"
#   SERVICE=backend ./scripts/backup.sh
#   BACKUP_KEEP=14 ./scripts/backup.sh
#
# Schedule it:
#   crontab -e
#   15 3 * * *  cd /path/to/secondbrain && ./scripts/backup.sh >> ./data/backups/backup.log 2>&1
# ---------------------------------------------------------------------------
set -euo pipefail

SERVICE="${SERVICE:-backend}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}"
PROJECT_NAME="${COMPOSE_PROJECT_NAME:-secondbrain}"
BACKUP_KEEP="${BACKUP_KEEP:-7}"
DB_PATH_IN_CONTAINER="${DB_PATH_IN_CONTAINER:-/data/brain.db}"
BACKUP_DIR_IN_CONTAINER="/data/backups"
HOST_BACKUP_DIR="${HOST_BACKUP_DIR:-./data/backups}"

TIMESTAMP="$(date +%Y-%m-%d-%H%M%S)"
BACKUP_NAME="brain-${TIMESTAMP}.db"

log() { printf '[backup] %s\n' "$*" >&2; }

# Figure out which compose command the host has. Prefer `docker compose`
# (v2 plugin), fall back to the legacy `docker-compose` binary.
if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE")
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE=(docker-compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE")
else
  log "FATAL: neither 'docker compose' nor 'docker-compose' is installed"
  exit 1
fi

mkdir -p "$HOST_BACKUP_DIR"

log "snapshotting $DB_PATH_IN_CONTAINER -> $BACKUP_DIR_IN_CONTAINER/$BACKUP_NAME"

# Ensure the backups dir exists inside the container (volume-backed).
"${COMPOSE[@]}" exec -T "$SERVICE" sh -c "mkdir -p '$BACKUP_DIR_IN_CONTAINER'"

# Online backup via the better-sqlite3 API. We reuse node so we don't need
# the sqlite3 CLI inside the runtime image.
"${COMPOSE[@]}" exec -T \
  -e BACKUP_SRC="$DB_PATH_IN_CONTAINER" \
  -e BACKUP_DST="$BACKUP_DIR_IN_CONTAINER/$BACKUP_NAME" \
  "$SERVICE" \
  node --input-type=module -e "
    import Database from 'better-sqlite3';
    const db = new Database(process.env.BACKUP_SRC, { readonly: true, fileMustExist: true });
    await db.backup(process.env.BACKUP_DST);
    db.close();
    console.error('[backup] wrote', process.env.BACKUP_DST);
  "

# Verify integrity of the just-written snapshot before we consider it good.
"${COMPOSE[@]}" exec -T \
  -e BACKUP_FILE="$BACKUP_DIR_IN_CONTAINER/$BACKUP_NAME" \
  "$SERVICE" \
  node --input-type=module -e "
    import Database from 'better-sqlite3';
    const db = new Database(process.env.BACKUP_FILE, { readonly: true, fileMustExist: true });
    const row = db.prepare('PRAGMA integrity_check').get();
    db.close();
    if (row.integrity_check !== 'ok') {
      console.error('[backup] integrity check failed:', row);
      process.exit(1);
    }
    console.error('[backup] integrity_check: ok');
  "

log "success: $HOST_BACKUP_DIR/$BACKUP_NAME"

# --- Retention -------------------------------------------------------------
# Keep only the newest $BACKUP_KEEP files.
cd "$HOST_BACKUP_DIR"
# shellcheck disable=SC2012  # ls -t is fine here; filenames are timestamped.
OLD=$(ls -1t brain-*.db 2>/dev/null | tail -n +$((BACKUP_KEEP + 1)) || true)
if [ -n "${OLD:-}" ]; then
  log "pruning $(echo "$OLD" | wc -l | tr -d ' ') old backup(s):"
  echo "$OLD" | while read -r f; do
    log "  rm $f"
    rm -f -- "$f"
  done
else
  log "retention: nothing to prune (keeping up to $BACKUP_KEEP)"
fi
