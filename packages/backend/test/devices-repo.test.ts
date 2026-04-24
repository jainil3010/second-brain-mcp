import { describe, it, expect, beforeEach } from "vitest";
import { DevicesRepo } from "../src/db/devices.js";
import { makeInMemoryDb } from "./helpers.js";
import type { DB } from "../src/db/index.js";

describe("DevicesRepo", () => {
  let db: DB;
  let devices: DevicesRepo;

  beforeEach(() => {
    db = makeInMemoryDb();
    devices = new DevicesRepo(db);
  });

  describe("createPairRequest + consumePairRequest", () => {
    it("round-trips and returns a device with a secret_key", () => {
      const { id, secret } = devices.createPairRequest();
      expect(id).toBeTruthy();
      expect(secret).toBeTruthy();
      expect(secret.length).toBeGreaterThan(20);

      const device = devices.consumePairRequest(id, secret, "iPhone");
      expect(device).not.toBeNull();
      expect(device?.name).toBe("iPhone");
      expect(device?.secret_key).toBeTruthy();
      // Device secret is newly minted, not the pair secret.
      expect(device?.secret_key).not.toBe(secret);
    });

    it("rejects on wrong secret", () => {
      const { id } = devices.createPairRequest();
      const result = devices.consumePairRequest(id, "definitely-not-the-secret", "iPhone");
      expect(result).toBeNull();
    });

    it("rejects on unknown id", () => {
      const { secret } = devices.createPairRequest();
      const result = devices.consumePairRequest("does-not-exist", secret, "iPhone");
      expect(result).toBeNull();
    });

    it("rejects a second consume attempt (already consumed)", () => {
      const { id, secret } = devices.createPairRequest();
      const first = devices.consumePairRequest(id, secret, "A");
      expect(first).not.toBeNull();

      const second = devices.consumePairRequest(id, secret, "B");
      expect(second).toBeNull();
    });

    it("rejects expired pair requests", () => {
      const { id, secret } = devices.createPairRequest(-1000); // already expired
      const result = devices.consumePairRequest(id, secret, "iPhone");
      expect(result).toBeNull();
    });

    it("persists the pair secret only as a hash, not cleartext", () => {
      const { id, secret } = devices.createPairRequest();
      const row = db
        .prepare("SELECT secret_hash FROM pair_requests WHERE id = ?")
        .get(id) as { secret_hash: string };
      expect(row.secret_hash).toBeTruthy();
      expect(row.secret_hash).not.toBe(secret);
      expect(row.secret_hash).toHaveLength(64); // sha256 hex
    });
  });

  describe("getById / listActive / revoke", () => {
    it("lists active devices and omits revoked", () => {
      const p1 = devices.createPairRequest();
      const d1 = devices.consumePairRequest(p1.id, p1.secret, "A")!;
      const p2 = devices.createPairRequest();
      const d2 = devices.consumePairRequest(p2.id, p2.secret, "B")!;

      devices.revoke(d1.id);

      const active = devices.listActive();
      const ids = active.map((d) => d.id);
      expect(ids).toContain(d2.id);
      expect(ids).not.toContain(d1.id);
    });

    it("revoke sets revoked_at timestamp", () => {
      const p = devices.createPairRequest();
      const d = devices.consumePairRequest(p.id, p.secret, "A")!;
      devices.revoke(d.id);
      const fetched = devices.getById(d.id);
      expect(fetched?.revoked_at).toBeTruthy();
    });

    it("touch updates last_seen_at", async () => {
      const p = devices.createPairRequest();
      const d = devices.consumePairRequest(p.id, p.secret, "A")!;
      expect(d.last_seen_at).toBeNull();
      devices.touch(d.id);
      const after = devices.getById(d.id);
      expect(after?.last_seen_at).toBeTruthy();
    });
  });
});
