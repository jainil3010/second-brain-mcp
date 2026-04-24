import { randomBytes, createHash, randomUUID } from "node:crypto";
import type { DB } from "./index.js";

export interface Device {
  id: string;
  name: string;
  secret_key: string; // base64url, stored in plaintext — protect DB file
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface PairRequest {
  id: string;
  secret_hash: string;
  consumed: 0 | 1;
  expires_at: string;
  created_at: string;
}

function sha256Hex(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export class DevicesRepo {
  constructor(private db: DB) {}

  /**
   * Create a short-lived pair request.
   * Returns the request id and the cleartext secret (ONLY at creation).
   * DB stores only the sha256 of the secret.
   */
  createPairRequest(ttlMs = 5 * 60 * 1000): { id: string; secret: string } {
    const id = randomUUID();
    const secret = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    this.db
      .prepare(
        `INSERT INTO pair_requests (id, secret_hash, expires_at)
         VALUES (?, ?, ?)`,
      )
      .run(id, sha256Hex(secret), expiresAt);
    return { id, secret };
  }

  /**
   * Consume a pair request, mint a new device token.
   * Returns the device record including the cleartext secret_key (caller must
   * surface this to the mobile client ONCE). The secret_key stays in the DB too.
   */
  consumePairRequest(id: string, secret: string, deviceName: string): Device | null {
    const req = this.db
      .prepare("SELECT * FROM pair_requests WHERE id = ?")
      .get(id) as PairRequest | undefined;
    if (!req) return null;
    if (req.consumed === 1) return null;
    if (new Date(req.expires_at).getTime() < Date.now()) return null;
    if (req.secret_hash !== sha256Hex(secret)) return null;

    const deviceId = randomUUID();
    const deviceSecret = randomBytes(32).toString("base64url");
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db
        .prepare("UPDATE pair_requests SET consumed = 1 WHERE id = ?")
        .run(id);
      this.db
        .prepare(
          `INSERT INTO devices (id, name, secret_key, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(deviceId, deviceName, deviceSecret, now);
    });
    tx();

    return {
      id: deviceId,
      name: deviceName,
      secret_key: deviceSecret,
      created_at: now,
      last_seen_at: null,
      revoked_at: null,
    };
  }

  getById(id: string): Device | null {
    const row = this.db.prepare("SELECT * FROM devices WHERE id = ?").get(id) as
      | Device
      | undefined;
    return row ?? null;
  }

  listActive(): Device[] {
    return this.db
      .prepare(
        "SELECT id, name, created_at, last_seen_at, revoked_at FROM devices WHERE revoked_at IS NULL ORDER BY created_at DESC",
      )
      .all() as Device[];
  }

  touch(id: string): void {
    this.db
      .prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  revoke(id: string): void {
    this.db
      .prepare("UPDATE devices SET revoked_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }
}
