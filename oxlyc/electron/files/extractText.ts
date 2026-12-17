// 把文档附件（docx/xlsx/csv/txt/md）抽成纯文本，注入 agent prompt（任何文本模型可用）。
// 在主进程跑（解析库重，不进渲染层 bundle）；图片不走这里。
//
// 注意：localAssetFile 会链到 electron 包（projects/repository → app），在 vitest(Node)
// 里 import 会报「Electron failed to install」。故 readOxlycLocalAsset 改动态 import，
// 让本模块的 eager 依赖图保持 electron-free——extractTextFromBytes 单测才能在 CI 跑（无 electron 运行时）。

const MAX_EXTRACTED_CHARS = 120_000;
export const TEXT_ATTACHMENT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "json", "csv", "tsv", "sql", "js", "jsx", "ts", "tsx", "py",
  "html", "htm", "css", "scss", "xml", "yaml", "yml", "toml", "ini", "log", "sh", "ps1",
  "java", "c", "cpp", "h", "hpp", "rs", "go", "rb", "php", "srt", "vtt",
]);

function cap(text: string, maxChars: number | null = MAX_EXTRACTED_CHARS): string {
  return maxChars !== null && text.length > maxChars
    ? `${text.slice(0, maxChars)}\n…（内容过长，已截断）`
    : text;
}

export async function extractDocx(bytes: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ buffer: bytes });
  return String(result?.value ?? "");
}

export async function extractXlsx(bytes: Buffer, maxCells?: number): Promise<string> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(bytes, { type: "buffer" });
  const sheets: string[] = [];
  let cells = 0;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (maxCells !== undefined) {
      let range: import('xlsx').Range | undefined;
      for (const key of Object.keys(sheet)) {
        if (key.startsWith('!') || !String(sheet[key]?.v ?? '').trim()) continue;
        const cell = XLSX.utils.decode_cell(key);
        if (!range) range = { s: { ...cell }, e: { ...cell } };
        else {
          range.s.r = Math.min(range.s.r, cell.r); range.e.r = Math.max(range.e.r, cell.r);
          range.s.c = Math.min(range.s.c, cell.c); range.e.c = Math.max(range.e.c, cell.c);
        }
      }
      if (!range) continue;
      cells += (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1);
      if (cells > maxCells) throw new Error('表格有效区域过大，请按场次拆分后导入。');
      sheet['!ref'] = XLSX.utils.encode_range(range);
    }
    const csv = XLSX.utils.sheet_to_csv(sheet);
    if (csv.trim()) sheets.push(`# ${name}\n${csv}`);
  }
  return sheets.join("\n\n");
}

export async function extractTextFromBytes(
  bytes: Buffer,
  contentType: string,
  fileName: string,
  options: { maxChars?: number | null; signal?: AbortSignal; pdf?: boolean; scriptFormat?: 'html' | 'text' } = {},
): Promise<string | null> {
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  const ct = (contentType || "").toLowerCase();
  try {
    options.signal?.throwIfAborted();
    const finish = (text: string) => { options.signal?.throwIfAborted(); return cap(text, options.maxChars); };
    if (ext === 'pdf' || ct === 'application/pdf') {
      // Existing ordinary-chat providers keep their native PDF path. Canvas opts in.
      if (!options.pdf) return null;
      const { extractPdfText } = await import('./pdfText');
      return finish(await extractPdfText(bytes, options.signal));
    }
    // Legacy binary .doc is not a DOCX archive and must not be sent to Mammoth.
    if (ext === 'doc' || ct === 'application/msword') return null;
    if (ct.includes("wordprocessingml") || ext === "docx") return finish(await extractDocx(bytes));
    if (ct.includes("sheet") || ct.includes("excel") || ext === "xlsx" || ext === "xls") {
      return finish(await extractXlsx(bytes));
    }
    if (options.scriptFormat) {
      // Canvas previews share the full-script reader's text encodings and HTML parser.
      const { decodeScriptBytes, readPlainScriptText, readScriptMarkup } = await import('./scriptMarkup');
      return finish(options.scriptFormat === 'html' ? readScriptMarkup(decodeScriptBytes(bytes), 'html') : readPlainScriptText(bytes));
    }
    if (ct.startsWith("text/") || ct.includes('csv') || TEXT_ATTACHMENT_EXTENSIONS.has(ext)) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\0')) return null;
      return finish(text);
    }
    return null;
  } catch {
    options.signal?.throwIfAborted();
    return null;
  }
}

export async function extractTextFromLocalAsset(
  url: string,
  contentType: string,
  fileName: string,
): Promise<string | null> {
  const { readOxlycLocalAsset } = await import("../assets/localAssetFile");
  const asset = readOxlycLocalAsset(url);
  if (!asset) return null;
  return extractTextFromBytes(asset.bytes, contentType || asset.contentType, fileName || asset.fileName);
}
