import { describe, it, expect, vi, afterEach } from "vitest";

// Mock node:dns/promises before importing the module under test so that
// `guardUrl`'s DNS lookups are fully deterministic and never hit the network.
const dnsLookupMock = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({
  lookup: dnsLookupMock,
  default: { lookup: dnsLookupMock },
}));

import { isPrivateIp, guardUrl, SSRFBlockedError } from "../src/extract/ssrf.js";

describe("isPrivateIp", () => {
  it("recognises IPv4 loopback / private / link-local / multicast ranges", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.0.0.1")).toBe(true);
    expect(isPrivateIp("10.255.255.255")).toBe(true);
    expect(isPrivateIp("172.16.0.1")).toBe(true);
    expect(isPrivateIp("172.20.5.5")).toBe(true);
    expect(isPrivateIp("172.31.255.255")).toBe(true);
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true); // EC2 metadata
    expect(isPrivateIp("0.0.0.0")).toBe(true);
    expect(isPrivateIp("224.0.0.1")).toBe(true); // multicast
    expect(isPrivateIp("255.255.255.255")).toBe(true); // broadcast / reserved
  });

  it("treats 172.15 and 172.32 (outside /12) as public", () => {
    expect(isPrivateIp("172.15.0.1")).toBe(false);
    expect(isPrivateIp("172.32.0.1")).toBe(false);
  });

  it("accepts public IPv4", () => {
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("1.1.1.1")).toBe(false);
    expect(isPrivateIp("93.184.216.34")).toBe(false);
  });

  it("recognises IPv6 loopback / ULA / link-local / multicast", () => {
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("::")).toBe(true);
    expect(isPrivateIp("fc00::1")).toBe(true); // ULA
    expect(isPrivateIp("fd12:3456::1")).toBe(true); // ULA
    expect(isPrivateIp("fe80::1")).toBe(true); // link-local
    expect(isPrivateIp("ff02::1")).toBe(true); // multicast
  });

  it("unwraps IPv4-mapped IPv6 addresses", () => {
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:8.8.8.8")).toBe(false);
  });

  it("accepts public IPv6", () => {
    expect(isPrivateIp("2001:4860:4860::8888")).toBe(false);
  });

  it("returns false for non-IP strings", () => {
    expect(isPrivateIp("not an ip")).toBe(false);
    expect(isPrivateIp("")).toBe(false);
  });
});

describe("guardUrl", () => {
  afterEach(() => {
    dnsLookupMock.mockReset();
  });

  it("rejects malformed URLs", async () => {
    await expect(guardUrl("not a url")).rejects.toBeInstanceOf(SSRFBlockedError);
    await expect(guardUrl("not a url")).rejects.toMatchObject({ code: "invalid_url" });
  });

  it("rejects disallowed schemes", async () => {
    await expect(guardUrl("file:///etc/passwd")).rejects.toMatchObject({
      code: "disallowed_scheme",
    });
    await expect(guardUrl("ftp://example.com/file")).rejects.toMatchObject({
      code: "disallowed_scheme",
    });
    await expect(guardUrl("javascript:alert(1)")).rejects.toMatchObject({
      code: "disallowed_scheme",
    });
  });

  it("rejects disallowed ports", async () => {
    await expect(guardUrl("http://example.com:22/")).rejects.toMatchObject({
      code: "disallowed_port",
    });
    await expect(guardUrl("http://example.com:25/")).rejects.toMatchObject({
      code: "disallowed_port",
    });
  });

  it("rejects literal private IPs (no DNS needed)", async () => {
    await expect(guardUrl("http://127.0.0.1/")).rejects.toMatchObject({ code: "private_ip" });
    await expect(guardUrl("http://169.254.169.254/latest/meta-data")).rejects.toMatchObject({
      code: "private_ip",
    });
    await expect(guardUrl("http://192.168.0.1/")).rejects.toMatchObject({ code: "private_ip" });
    await expect(guardUrl("http://[::1]/")).rejects.toMatchObject({ code: "private_ip" });
  });

  it("rejects hostnames that resolve to private IPs (mocked DNS)", async () => {
    dnsLookupMock.mockResolvedValue({ address: "10.0.0.5", family: 4 });

    await expect(guardUrl("http://internal.corp.example/")).rejects.toMatchObject({
      code: "private_ip",
    });
  });

  it("surfaces resolve_failed when DNS lookup throws", async () => {
    dnsLookupMock.mockRejectedValue(new Error("ENOTFOUND"));

    await expect(guardUrl("http://nonexistent.invalid./")).rejects.toMatchObject({
      code: "resolve_failed",
    });
  });

  it("accepts a hostname that resolves to a public IP", async () => {
    dnsLookupMock.mockResolvedValue({ address: "93.184.216.34", family: 4 });

    const result = await guardUrl("https://example.com/path");
    expect(result.resolvedIp).toBe("93.184.216.34");
    expect(result.url.hostname).toBe("example.com");
  });
});
