import { record } from "./elevenLabsSchema";

export type MusicSlice = { song_id: string; range: { start_ms: number; end_ms: number } };
type LegacySource = MusicSlice & { negative_ranges?: MusicSlice["range"][] };
export type MusicSection = {
  name: string;
  duration_ms: number;
  lyrics: string;
  styles: string;
  avoid: string;
  context: string;
  keep?: MusicSlice;
  condition?: MusicSlice;
  strength?: string;
  source?: LegacySource;
};
export type Arrangement = { styles: string; avoid: string; sections: MusicSection[] };
export type PlanRequest = {
  model: string;
  prompt: string;
  duration?: number;
  source?: Arrangement;
  privateMode?: boolean;
};

export const emptySection = (name = "", duration_ms = 15000): MusicSection => ({
  name,
  duration_ms,
  lyrics: "",
  styles: "",
  avoid: "",
  context: "high",
});
export const blankArrangement = (): Arrangement => ({
  styles: "",
  avoid: "",
  sections: [emptySection("Intro"), emptySection("Verse")],
});
export function musicStyles(input: unknown) {
  const styles = String(input ?? "")
    .split(/[,，;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (styles.length > 50 || styles.join(",").length > 4100) throw new Error("每组风格最多 50 项、4100 字。");
  return styles;
}
export function musicDuration(ms: unknown) {
  const n = Number(ms);
  if (!Number.isInteger(n) || n < 3000 || n > 600000) throw new Error("配乐总时长须为 3–600 秒。");
  return n;
}
function slice(value: unknown, max = 600000): MusicSlice {
  const { song_id, range } = record(value);
  const start_ms = Number(record(range).start_ms),
    end_ms = Number(record(range).end_ms);
  if (
    typeof song_id !== "string" ||
    !song_id.trim() ||
    song_id.length > 100 ||
    !Number.isInteger(start_ms) ||
    !Number.isInteger(end_ms) ||
    start_ms < 0 ||
    end_ms - start_ms < 50 ||
    end_ms - start_ms > max
  )
    throw new Error("请检查原曲编号和选区，保留至少 0.05 秒，风格参考最长 30 秒。");
  return { song_id, range: { start_ms, end_ms } };
}
export function musicContext(value: unknown) {
  if (value == null) return "high";
  if (typeof value !== "string" || !["low", "medium", "high"].includes(value))
    throw new Error("请选择有效的衔接强度。");
  return value;
}
function legacySource(value: unknown): LegacySource {
  const source = slice(value);
  const ranges = record(value).negative_ranges;
  if (!ranges) return source;
  if (!Array.isArray(ranges) || ranges.length > 10) throw new Error("原曲排除区间最多 10 个。");
  return { ...source, negative_ranges: ranges.map((range) => slice({ song_id: source.song_id, range }).range) };
}
export function musicStrength(value: unknown) {
  if (value == null) return "medium";
  if (typeof value !== "string" || !["low", "medium", "high", "xhigh"].includes(value))
    throw new Error("请选择有效的参考强度。");
  return value;
}
export function buildArrangement(model: string, draft: unknown) {
  const plan = record(draft);
  if (!Array.isArray(plan.sections) || !plan.sections.length || plan.sections.length > 30)
    throw new Error("请安排 1–30 个段落。");
  const v1 = model === "music_v1";
  const positive_global_styles = musicStyles(plan.styles),
    negative_global_styles = musicStyles(plan.avoid);
  let total = 0;
  const parts = plan.sections.map((row, i) => {
    const s = record(row);
    if (s.keep) {
      if (v1) throw new Error("保留原曲片段需要 Music v2 或 v2.5。");
      const keep = slice(s.keep);
      total += keep.range.end_ms - keep.range.start_ms;
      return keep;
    }
    const name = String(s.name ?? "").trim();
    const lyrics = String(s.lyrics ?? "")
      .replace(/\r\n?/g, "\n")
      .trim();
    const lines = lyrics ? lyrics.split("\n") : [];
    const duration_ms = Number(s.duration_ms);
    const prefix = "第 " + (i + 1) + " 段";
    if (!Number.isInteger(duration_ms) || duration_ms < 3000 || duration_ms > 120000)
      throw new Error(prefix + "时长须为 3–120 秒。");
    total += duration_ms;
    if ((v1 && !name) || name.length > 100 || /[\n[\]]/.test(name))
      throw new Error(prefix + "名称请用 1–100 字，不含方括号。");
    const text = [name ? "[" + name + "]" : "", lyrics].filter(Boolean).join("\n");
    if (text.length > 6132 || lines.length > 30 || lines.some((line) => line.length > 200))
      throw new Error(prefix + "歌词最多 30 行，每行 200 字。");
    const positive_local_styles = musicStyles(s.styles),
      negative_local_styles = musicStyles(s.avoid);
    if (v1) {
      if (s.condition) throw new Error("风格参考需要 Music v2 或 v2.5。");
      return {
        section_name: name,
        duration_ms,
        positive_local_styles,
        negative_local_styles,
        lines,
        ...(s.source ? { source_from: legacySource(s.source) } : {}),
      };
    }
    if (s.source) throw new Error("此段带有 v1 原曲引用，请先移除引用或切回 v1。");
    const positive_styles = [...new Set([...positive_global_styles, ...positive_local_styles])];
    const negative_styles = [...new Set([...negative_global_styles, ...negative_local_styles])];
    if (positive_styles.length > 50 || negative_styles.length > 50)
      throw new Error(prefix + "与全曲合并后的风格或排除项超过 50 项。");
    return {
      text,
      duration_ms,
      positive_styles,
      negative_styles,
      context_adherence: musicContext(s.context),
      ...(s.condition
        ? { conditioning_ref: slice(s.condition, 30000), condition_strength: musicStrength(s.strength) }
        : {}),
    };
  });
  musicDuration(total);
  return v1 ? { positive_global_styles, negative_global_styles, sections: parts } : { chunks: parts };
}
const fromList = (value: unknown, sep = ", ") =>
  Array.isArray(value) ? value.filter((v) => typeof v === "string").join(sep) : "";
export function readArrangement(value: unknown): Arrangement {
  const data = record(value),
    rows = data.chunks ?? data.sections;
  if (!Array.isArray(rows) || !rows.length || rows.length > 30) throw new Error("未收到可编辑的编曲方案。");
  return {
    styles: fromList(data.positive_global_styles),
    avoid: fromList(data.negative_global_styles),
    sections: rows.map((item) => {
      const row = record(item);
      if (row.song_id) {
        const keep = slice(row);
        return { ...emptySection("", keep.range.end_ms - keep.range.start_ms), keep };
      }
      const raw = String(row.text ?? ""),
        match = /^\[([^\]\n]+)\]\s*/.exec(raw);
      return {
        ...emptySection(String(row.section_name ?? match?.[1] ?? ""), Number(row.duration_ms)),
        lyrics: Array.isArray(row.lines) ? fromList(row.lines, "\n") : raw.slice(match?.[0].length ?? 0),
        styles: fromList(row.positive_styles ?? row.positive_local_styles),
        avoid: fromList(row.negative_styles ?? row.negative_local_styles),
        context: musicContext(row.context_adherence),
        ...(row.source_from ? { source: legacySource(row.source_from) } : {}),
        ...(row.conditioning_ref
          ? { condition: slice(row.conditioning_ref, 30000), strength: musicStrength(row.condition_strength) }
          : {}),
      };
    }),
  };
}
