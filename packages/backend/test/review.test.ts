import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTestServer, injectSigned, makeDevice } from "./helpers.js";
import type { BuiltServer } from "../src/server.js";
import type { Device } from "../src/db/devices.js";

describe("review routes", () => {
  let built: BuiltServer & { close: () => Promise<void> };
  let device: Device;

  beforeEach(async () => {
    built = await createTestServer();
    device = makeDevice(built);
  });

  afterEach(async () => {
    await built.close();
  });

  it("GET /review lists pending_review items only", async () => {
    built.items.insert({ title: "approved" });
    const p = built.items.insert({ title: "pending", review_status: "pending_review" });

    const res = await injectSigned(built.app, device, "GET", "/review");
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: Array<{ id: string }> };
    expect(body.items.map((i) => i.id)).toEqual([p.id]);
  });

  it("POST /review/:id/approve flips status to approved", async () => {
    const p = built.items.insert({ title: "pending", review_status: "pending_review" });
    const res = await injectSigned(
      built.app,
      device,
      "POST",
      `/review/${p.id}/approve`,
      {},
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: p.id, review_status: "approved" });
    expect(built.items.getById(p.id)?.review_status).toBe("approved");
  });

  it("POST /review/:id/reject deletes the item", async () => {
    const p = built.items.insert({ title: "pending", review_status: "pending_review" });
    const res = await injectSigned(
      built.app,
      device,
      "POST",
      `/review/${p.id}/reject`,
      {},
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: p.id, deleted: true });
    expect(built.items.getById(p.id)).toBeNull();
  });

  it("returns 404 on approve for unknown id", async () => {
    const res = await injectSigned(
      built.app,
      device,
      "POST",
      "/review/does-not-exist/approve",
      {},
    );
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: "not_found" });
  });

  it("returns 404 on reject for unknown id", async () => {
    const res = await injectSigned(
      built.app,
      device,
      "POST",
      "/review/does-not-exist/reject",
      {},
    );
    expect(res.statusCode).toBe(404);
  });
});
