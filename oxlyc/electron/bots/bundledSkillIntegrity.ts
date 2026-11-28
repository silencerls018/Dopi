import crypto from "node:crypto";

/** Accept original bytes, or undo Git's Windows CRLF conversion only when the
 * canonical UTF-8 content still matches the pinned upstream hash. */
export function verifiedBundledSkillData(data: Buffer, expectedHash: string): Buffer | null {
  const matches = (candidate: Buffer): boolean =>
    crypto.createHash("sha256").update(candidate).digest("hex") === expectedHash;
  if (matches(data)) return data;
  const text = data.toString("utf8");
  if (!text.includes("\r\n") || !Buffer.from(text, "utf8").equals(data)) return null;
  const canonical = Buffer.from(text.replace(/\r\n/g, "\n"), "utf8");
  return matches(canonical) ? canonical : null;
}
