import { describe, expect, it } from "vite-plus/test";

import {
  decryptSecret,
  encryptSecret,
  hmacSha256Hex,
  maskKey,
  safeEqualHex,
} from "#/server/crypto";

describe("secret encryption", () => {
  it("round-trips and never stores plaintext", () => {
    const secret = "CHASECK_TEST-abc123def456";
    const enc = encryptSecret(secret);
    expect(enc).not.toContain("abc123");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decryptSecret(enc)).toBe(secret);
    expect(encryptSecret(secret)).not.toBe(enc); // random IV
  });

  it("detects tampering", () => {
    const enc = encryptSecret("hello");
    const parts = enc.split(".");
    parts[3] = Buffer.from("jello").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });

  it("compares HMACs in constant time and masks keys", () => {
    const h = hmacSha256Hex("s3cret", '{"a":1}');
    expect(safeEqualHex(h, h)).toBe(true);
    expect(safeEqualHex(h.toUpperCase(), h)).toBe(true);
    expect(safeEqualHex("deadbeef", h)).toBe(false);
    expect(safeEqualHex(undefined, h)).toBe(false);
    expect(maskKey("CHASECK_TEST-abcdefghijkl")).toBe("CHASECK_TEST-…ijkl");
  });
});
