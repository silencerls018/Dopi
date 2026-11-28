import type { ModelParameterControl } from "../modelCatalogMeta";
import type { ModelArchetype } from "./types";

// 逐模型对账实时 `libtv model <modelKey>`；模型目录与参数值域不得跨模型复用猜测。
const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));
const select = (key: string, label: string, values: string[], defaultValue: string): ModelParameterControl => ({ key, label, type: "select", options: opt(values), defaultValue });
const num = (key: string, label: string, min: number, max: number, defaultValue: number): ModelParameterControl => ({ key, label, type: "number", options: [], min, max, defaultValue });
const text = (key: string, label: string, placeholder: string): ModelParameterControl => ({ key, label, type: "text", options: [], defaultValue: "", placeholder });
const count = (values: number[], defaultValue = values[0]): ModelParameterControl => ({ key: "count", label: "生成数量", type: "select", options: values.map((value) => ({ value, label: String(value) })), defaultValue });
const toggle = (key: string, label: string, defaultValue = 0): ModelParameterControl => ({ key, label, type: "select", options: [{ value: 1, label: "开启" }, { value: 0, label: "关闭" }], defaultValue });

const imageModes = (params: ModelParameterControl[], minImages: number, maxImages: number, textSupported: boolean): ModelArchetype["modes"] => {
  const edit = { id: "i2i", intent: "single" as const, vendorTerm: "图生图", hint: `${minImages > 0 ? `${minImages}–` : "最多 "}${maxImages} 张参考图`, promptRequired: true, slots: [{ kind: "image_ref" as const, label: "参考图", min: Math.max(1, minImages), max: maxImages, inputKey: "libtv_images" }], params, fixedParams: { modeType: "image2image" }, transportTaskKind: "image_edit" as const };
  if (!textSupported) return [edit];
  return [
    { id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true, slots: [], params, transportTaskKind: "text_to_image" },
    edit,
  ];
};

const arch = (id: string, label: string, pattern: string, params: ModelParameterControl[], minImages: number, maxImages: number, textSupported = true): ModelArchetype => {
  const modes = imageModes(params, minImages, maxImages, textSupported);
  return { id, family: "libtv", label, kind: "image", defaultModeId: modes[0].id, transportTaskKind: modes[0].transportTaskKind ?? "text_to_image", identifierPatterns: [pattern], modes };
};

const standardRatios = ["1:1", "9:16", "16:9", "3:4", "4:3", "3:2", "2:3"];
const standardCount = () => count([1, 2, 4]);
const styleParams = (weirdDefault = 50): ModelParameterControl[] => [
  count([4], 4), select("ratio", "比例", standardRatios, "16:9"), select("quality", "分辨率", ["auto"], "auto"),
  text("personalisation", "个性化风格", "请输入你的个性化风格P值"), num("stylize", "风格化程度", 0, 1000, 100),
  num("weird", "怪异度", 0, 3000, weirdDefault), num("chaos", "多样性", 0, 100, 5),
];
const seedreamParams = (quality: string[], ratios = standardRatios): ModelParameterControl[] => [
  standardCount(), select("ratio", "比例", ratios, "16:9"), select("quality", "分辨率", quality, quality[0]), toggle("sequential", "组图模式", 1),
];

const image25Params = () => [standardCount(), select("ratio", "比例", ["1:1", "1:2", "2:1", ...standardRatios.slice(1), "5:4", "4:5", "21:9", "9:21"], "16:9"), select("quality", "画质", ["low", "medium", "high", "xhigh", "max"], "medium"), select("resolution", "清晰度", ["1K", "2K", "4K"], "2K"), select("background", "背景", ["auto", "opaque", "transparent"], "auto")];

export const LIBTV_IMAGE_ARCHETYPES: ModelArchetype[] = [
  arch("libtv-lib-image-25-pro", "LibTV Lib Image 2.5 Pro", "lib-image-2.5-s", image25Params(), 0, 14),
  arch("libtv-lib-image-25-fast", "LibTV Lib Image 2.5 Fast", "lib-image-2.5-f", image25Params(), 0, 14),
  arch("libtv-lib-image", "LibTV Lib Image", "lib-image-2", [standardCount(), select("ratio", "比例", ["1:1", "1:2", "2:1", ...standardRatios.slice(1), "5:4", "4:5", "21:9", "9:21"], "16:9"), select("quality", "画质", ["low", "medium", "high"], "medium"), select("resolution", "清晰度", ["1K", "2K", "4K"], "2K")], 0, 10),
  arch("libtv-general-image-pro", "LibTV General Image Pro", "nebula-ultra", [standardCount(), select("ratio", "比例", ["auto", ...standardRatios, "4:5", "5:4", "21:9"], "16:9"), select("quality", "分辨率", ["1K", "2K", "4K"], "2K"), toggle("searchable", "联网搜索")], 0, 7),
  arch("libtv-general-image-v2", "LibTV General Image V2", "nebula-2-flash", [standardCount(), select("ratio", "比例", ["auto", ...standardRatios, "4:5", "5:4", "8:1", "1:8", "4:1", "1:4", "21:9"], "16:9"), select("quality", "分辨率", ["1K", "2K", "4K"], "2K"), toggle("search_enabled", "联网搜索")], 0, 7),
  arch("libtv-seedream-50", "LibTV Seedream 5.0 Pro", "doubao-seedream-5-0-pro", [standardCount(), select("ratio", "比例", [...standardRatios, "21:9"], "16:9"), select("quality", "分辨率", ["1K", "2K"], "2K")], 0, 10),
  arch("libtv-qwen-image-3", "LibTV Qwen Image 3.0", "qwen-image-3", [standardCount(), select("ratio", "比例", ["auto", ...standardRatios], "16:9"), select("quality", "图片质量", ["std", "pro"], "std"), select("resolution", "清晰度", ["1K", "2K"], "2K")], 1, 3),
  arch("libtv-style-image-82", "LibTV Style Image V8.2", "mj-v8.2", styleParams(), 0, 6),
  arch("libtv-style-image-81", "LibTV Style Image V8.1", "mj-v8.1", styleParams(), 0, 6),
  arch("libtv-style-image-7", "LibTV Style Image V7", "mj-v7", styleParams(), 0, 6),
  arch("libtv-style-image-niji7", "LibTV Style Image Niji 7", "mj-niji7", styleParams(100), 0, 4),
  arch("libtv-seedream-46", "LibTV Seedream 4.6", "jimeng-4.6", seedreamParams(["2K", "4K"], [...standardRatios, "21:9", "9:21"]), 0, 6),
  arch("libtv-seedream-50-lite", "LibTV Seedream 5.0 Lite", "seedream-5", seedreamParams(["2K", "3K"]), 0, 6),
  arch("libtv-seedream-45", "LibTV Seedream 4.5", "seedream-4.5", seedreamParams(["2K", "4K"]), 0, 14),
  arch("libtv-z-image", "LibTV Z-image Turbo", "z-image", [standardCount(), select("ratio", "比例", ["1:1", "9:16", "16:9", "3:4", "4:3"], "16:9"), select("quality", "分辨率", ["1K", "2K", "4K"], "1K")], 0, 1),
  arch("libtv-general-image", "LibTV General Image", "nebula-core", [standardCount(), select("ratio", "比例", [...standardRatios, "4:5", "5:4", "21:9"], "16:9"), select("quality", "分辨率", ["auto"], "auto")], 0, 10),
  arch("libtv-qwen-image", "LibTV Qwen Image", "qwen", [standardCount(), select("ratio", "比例", standardRatios, "16:9"), select("quality", "分辨率", ["auto"], "auto")], 0, 2),
  arch("libtv-qwen-edit", "LibTV Qwen Edit", "qwen-edit", [standardCount(), select("ratio", "比例", standardRatios, "16:9"), select("quality", "分辨率", ["auto"], "auto")], 1, 2, false),
  arch("libtv-seedream-40", "LibTV Seedream 4.0", "seedream-4", seedreamParams(["2K", "4K"], [...standardRatios, "21:9"]), 0, 6),
];

