import Database from "better-sqlite3";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Logger } from "../logger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export type DB = Database.Database;
export { Database as BetterSqlite3 };

export function openDatabase(path: string, logger: Logger): DB {
  if (path !== ":memory:") {
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("synchronous = NORMAL");
  runMigrations(db, logger);
  return db;
}

function runMigrations(db: DB, logger: Logger) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  const currentVersion =
    (db.prepare("SELECT MAX(version) AS v FROM schema_version").get() as { v: number | null })
      ?.v ?? 0;

  // Migrations directory: dist/db/../../migrations (relative to compiled file)
  // In dev (tsx): src/db/../../migrations
  const candidatePaths = [
    join(__dirname, "..", "..", "migrations"),
    join(__dirname, "..", "..", "..", "migrations"),
  ];
  let migDir: string | null = null;
  for (const p of candidatePaths) {
    try {
      readdirSync(p);
      migDir = p;
      break;
    } catch {}
  }
  if (!migDir) {
    throw new Error(
      `migrations directory not found — looked in: ${candidatePaths.join(", ")}`,
    );
  }

  const files = readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const match = file.match(/^(\d+)_/);
    if (!match) continue;
    const version = Number.parseInt(match[1]!, 10);
    if (version <= currentVersion) continue;

    const sql = readFileSync(join(migDir, file), "utf8");
    logger.info({ file, version }, "applying migration");
    db.exec(sql);
  }
}
