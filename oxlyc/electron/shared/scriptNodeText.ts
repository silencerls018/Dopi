export const inlineScriptBlocks = new Set(["paragraph", "heading", "codeBlock"]);

/** Formatting marks split text runs, while paragraphs and hard breaks split lines. */
export function extractScriptNodeText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const node = value as { type?: string; text?: string; content?: unknown[] };
  if (node.type === "text") return typeof node.text === "string" ? node.text.replace(/\r\n?/g, "\n") : "";
  if (node.type === "hardBreak") return "\n";
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractScriptNodeText).join(inlineScriptBlocks.has(node.type || "") ? "" : "\n");
}
