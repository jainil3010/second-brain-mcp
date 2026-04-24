import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTestServer } from "./helpers.js";
import type { BuiltServer } from "../src/server.js";

describe("pair flow", () => {
  let built: BuiltServer & { close: () => Promise<void> };

  beforeEach(async () => {
    built = await createTestServer();
  });

  afterEach(async () => {
    await built.close();
  });

  it("GET /pair returns a pair id, secret, backend_url and a QR data URL", async () => {
    const res = await built.app.inject({ method: "GET", url: "/pair" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      pair_id: string;
      pair_secret: string;
      backend_url: string;
      qr_data_url: string;
      qr_payload: string;
      expires_in_seconds: number;
    };
    expect(body.pair_id).toBeTruthy();
    expect(body.pair_secret).toBeTruthy();
    expect(body.qr_data_url.startsWith("data:image/png;base64,")).toBe(true);
    expect(JSON.parse(body.qr_payload)).toMatchObject({
      kind: "secondbrain-pair",
      pair_id: body.pair_id,
      pair_secret: body.pair_secret,
    });
    expect(body.expires_in_seconds).toBe(300);
  });

  it("POST /pair/confirm with valid credentials mints a device", async () => {
    const pair = await built.app
      .inject({ method: "GET", url: "/pair" })
      .then((r) => r.json() as { pair_id: string; pair_secret: string });

    const res = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: {
        pair_id: pair.pair_id,
        pair_secret: pair.pair_secret,
        device_name: "iPhone 15",
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      device_id: string;
      secret_key: string;
      name: string;
    };
    expect(body.device_id).toBeTruthy();
    expect(body.secret_key).toBeTruthy();
    expect(body.name).toBe("iPhone 15");
  });

  it("POST /pair/confirm fails with wrong secret", async () => {
    const pair = await built.app
      .inject({ method: "GET", url: "/pair" })
      .then((r) => r.json() as { pair_id: string; pair_secret: string });

    const res = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: {
        pair_id: pair.pair_id,
        pair_secret: "wrong-secret",
        device_name: "iPhone",
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "invalid_or_expired_pair" });
  });

  it("POST /pair/confirm fails on a second attempt (consumed)", async () => {
    const pair = await built.app
      .inject({ method: "GET", url: "/pair" })
      .then((r) => r.json() as { pair_id: string; pair_secret: string });

    const first = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: {
        pair_id: pair.pair_id,
        pair_secret: pair.pair_secret,
        device_name: "A",
      },
    });
    expect(first.statusCode).toBe(200);

    const second = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: {
        pair_id: pair.pair_id,
        pair_secret: pair.pair_secret,
        device_name: "B",
      },
    });
    expect(second.statusCode).toBe(400);
    expect(second.json()).toMatchObject({ error: "invalid_or_expired_pair" });
  });

  it("POST /pair/confirm fails for unknown pair id", async () => {
    const res = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: {
        pair_id: "not-a-real-pair",
        pair_secret: "whatever",
        device_name: "X",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("POST /pair/confirm validates the request body", async () => {
    const res = await built.app.inject({
      method: "POST",
      url: "/pair/confirm",
      payload: { pair_id: "x" }, // missing required fields
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "bad_request" });
  });
});
