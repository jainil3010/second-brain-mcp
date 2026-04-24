import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { computeSignature } from "../src/auth/hmac.js";
import { createTestServer, injectSigned, makeDevice, signedHeaders } from "./helpers.js";
import type { BuiltServer } from "../src/server.js";

describe("computeSignature", () => {
  const SECRET = "test-secret-key";

  it("is deterministic for the same inputs", () => {
    const s1 = computeSignature(SECRET, 1700000000, "GET", "/recent", "");
    const s2 = computeSignature(SECRET, 1700000000, "GET", "/recent", "");
    expect(s1).toBe(s2);
    expect(s1).toHaveLength(64); // sha256 hex
  });

  it("changes when the timestamp changes", () => {
    const a = computeSignature(SECRET, 1700000000, "GET", "/recent", "");
    const b = computeSignature(SECRET, 1700000001, "GET", "/recent", "");
    expect(a).not.toBe(b);
  });

  it("changes when the body changes", () => {
    const a = computeSignature(SECRET, 1700000000, "POST", "/notes", '{"text":"a"}');
    const b = computeSignature(SECRET, 1700000000, "POST", "/notes", '{"text":"b"}');
    expect(a).not.toBe(b);
  });

  it("changes when the path changes", () => {
    const a = computeSignature(SECRET, 1700000000, "GET", "/recent", "");
    const b = computeSignature(SECRET, 1700000000, "GET", "/search", "");
    expect(a).not.toBe(b);
  });

  it("changes when the secret changes", () => {
    const a = computeSignature("secret-one", 1700000000, "GET", "/recent", "");
    const b = computeSignature("secret-two", 1700000000, "GET", "/recent", "");
    expect(a).not.toBe(b);
  });

  it("method is normalised to uppercase", () => {
    const upper = computeSignature(SECRET, 1, "GET", "/x", "");
    const lower = computeSignature(SECRET, 1, "get", "/x", "");
    expect(upper).toBe(lower);
  });
});

describe("HMAC preHandler (via app.inject)", () => {
  let built: BuiltServer & { close: () => Promise<void> };

  beforeEach(async () => {
    built = await createTestServer();
  });

  afterEach(async () => {
    await built.close();
  });

  it("allows a correctly signed request through", async () => {
    const device = makeDevice(built);
    const res = await injectSigned(built.app, device, "GET", "/recent");
    expect(res.statusCode).toBe(200);
  });

  it("rejects with 401 when auth headers missing", async () => {
    const res = await built.app.inject({ method: "GET", url: "/recent" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "missing_auth" });
  });

  it("rejects with 401 on timestamp skew", async () => {
    const device = makeDevice(built);
    const stale = Math.floor(Date.now() / 1000) - 10 * 60; // 10 min in the past
    const headers = signedHeaders(device, "GET", "/recent", undefined, {
      timestampSec: stale,
    });
    const res = await built.app.inject({ method: "GET", url: "/recent", headers });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "timestamp_skew" });
  });

  it("rejects with 401 on bad signature", async () => {
    const device = makeDevice(built);
    const headers = signedHeaders(device, "GET", "/recent");
    headers.authorization = "Bearer " + "0".repeat(64);
    const res = await built.app.inject({ method: "GET", url: "/recent", headers });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "bad_signature" });
  });

  it("rejects a revoked device", async () => {
    const device = makeDevice(built);
    built.devices.revoke(device.id);
    const res = await injectSigned(built.app, device, "GET", "/recent");
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "unknown_device" });
  });

  it("rejects an unknown device id", async () => {
    const res = await injectSigned(
      built.app,
      { id: "not-a-real-device", secret_key: "whatever" },
      "GET",
      "/recent",
    );
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "unknown_device" });
  });

  it("rejects when body is tampered after signing", async () => {
    const device = makeDevice(built);
    const body = { text: "original" };
    const headers = signedHeaders(device, "POST", "/notes", body);
    // Inject different body than the one we signed
    const res = await built.app.inject({
      method: "POST",
      url: "/notes",
      headers,
      payload: { text: "TAMPERED" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: "bad_signature" });
  });

  it("lets the public /health endpoint through without auth", async () => {
    const res = await built.app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });
});
