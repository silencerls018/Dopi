import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifiedBundledSkillData } from "./bundledSkillIntegrity";

const hash = (data: Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

describe("bundled skill integrity", () => {
  const original = Buffer.from("# Skill\n中文内容\n");
  it("accepts unchanged upstream bytes", () => {
    expect(verifiedBundledSkillData(original, hash(original))).toBe(original);
  });
  it("restores Git CRLF conversions to the exact pinned upstream bytes", () => {
    const checkout = Buffer.from(original.toString().replace(/\n/g, "\r\n"));
    expect(verifiedBundledSkillData(checkout, hash(original))).toEqual(original);
  });
  it("still rejects changed content, including files with Windows newlines", () => {
    expect(verifiedBundledSkillData(Buffer.from("# Changed\r\n中文内容\r\n"), hash(original))).toBeNull();
    expect(verifiedBundledSkillData(Buffer.from("# Changed\n中文内容\n"), hash(original))).toBeNull();
  });
  it("preserves exact binary payloads and does not repair invalid UTF-8", () => {
    const binary = Buffer.from([0xff, 0x0d, 0x0a]);
    expect(verifiedBundledSkillData(binary, hash(binary))).toBe(binary);
    expect(verifiedBundledSkillData(binary, hash(Buffer.from(binary.toString().replace(/\r\n/g, "\n"))))).toBeNull();
  });
  it("keeps upstream CRLF intact when its original hash matches", () => {
    const upstream = Buffer.from("original\r\n");
    expect(verifiedBundledSkillData(upstream, hash(upstream))).toBe(upstream);
  });
});
