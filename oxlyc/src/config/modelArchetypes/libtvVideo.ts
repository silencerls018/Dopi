import type { ModelParameterControl } from "../modelCatalogMeta";
import type { ArchetypeMode, ModelArchetype } from "./types";

// 逐模型对账实时 `libtv model <modelKey>`；模式、设置、count 与媒体上限均不跨模型猜测。
const options = (values: Array<string | number>): ModelParameterControl["options"] => values.map((value) => ({ value, label: String(value) }));
const select = (key: string, label: string, values: Array<string | number>, defaultValue: string | number): ModelParameterControl => ({ key, label, type: "select", options: options(values), defaultValue });
const num = (key: string, label: string, min: number, max: number, defaultValue: number): ModelParameterControl => ({ key, label, type: "number", options: [], min, max, defaultValue });
const toggle = (key: string, label: string, defaultValue: boolean | number): ModelParameterControl => ({ key, label, type: "select", options: [{ value: 1, label: "开启" }, { value: 0, label: "关闭" }], defaultValue });
const count = (values: number[]): ModelParameterControl => select("count", "生成数量", values, values[0]);
const sound = select("enableSound", "生成音频", ["on", "off"], "on");
const mode = (value: Omit<ArchetypeMode, "promptRequired" | "transportTaskKind">): ArchetypeMode => ({ promptRequired: true, transportTaskKind: value.id === "t2v" ? "text_to_video" : "image_to_video", ...value });
const arch = (id: string, label: string, pattern: string, modes: ArchetypeMode[]): ModelArchetype => ({ id, family: "libtv", label, kind: "video", defaultModeId: "t2v", transportTaskKind: "text_to_video", identifierPatterns: [pattern], modes });

const seedanceParams = (durationMax: number, resolutions: string[]) => [count([1, 2, 4]), select("ratio", "比例", ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], "16:9"), select("resolution", "清晰度", resolutions, "720p"), num("duration", "时长(秒)", 4, durationMax, 5), sound, toggle("searchEnabled", "联网搜索", 1), toggle("autoCompliance", "自动校验素材", 1)];
const seedanceModes = (params: ModelParameterControl[], cap: { images: number; videos: number; audios: number }, edit = false): ArchetypeMode[] => {
  const result = [
    mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字描述生成视频", slots: [], params, fixedParams: { modeType: "text2video" } }),
    mode({ id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "单张首帧驱动视频", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_images", asArray: true }], params, fixedParams: { modeType: "singleImage2video" } }),
    mode({ id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "尾帧可选", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_first" }, { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "libtv_last" }], combineSlotsInto: { key: "libtv_images", flat: true }, params, fixedParams: { modeType: "frames2video" } }),
    mode({ id: "image-reference", intent: "character", vendorTerm: "图片参考", hint: `最多 ${cap.images} 张图片`, slots: [{ kind: "image_ref", label: "参考图", min: 1, max: cap.images, characterIndexed: true, inputKey: "libtv_images" }], params, fixedParams: { modeType: "image2video" } }),
    mode({ id: "multimodal", intent: "character", vendorTerm: "全能参考", hint: `最多 ${cap.images} 图 / ${cap.videos} 视频 / ${cap.audios} 音频`, slots: [{ kind: "image_ref", label: "参考图", min: 0, max: cap.images, characterIndexed: true, inputKey: "libtv_images" }, { kind: "video_ref", label: "参考视频", min: 0, max: cap.videos, inputKey: "libtv_videos" }, { kind: "audio_ref", label: "参考音频", min: 0, max: cap.audios, inputKey: "libtv_audios" }], params, fixedParams: { modeType: "mixed2video" } }),
    mode({ id: "audio", intent: "character", vendorTerm: "音频驱动", hint: `最多 ${cap.audios} 条音频`, slots: [{ kind: "audio_ref", label: "驱动音频", min: 1, max: cap.audios, inputKey: "libtv_audios" }], params, fixedParams: { modeType: "audio2video" } }),
  ];
  if (edit) {
    const editParams = [
      ...params.filter((param) => ["count", "resolution", "enableSound", "searchEnabled", "autoCompliance"].includes(param.key)),
      select("ratio_auto", "比例", ["adaptive"], "adaptive"),
      select("duration_auto", "时长", [0], 0),
    ];
    result.push(mode({ id: "video-edit", intent: "edit", vendorTerm: "视频编辑", hint: "1 条源视频，可附加参考图", slots: [{ kind: "source_video", label: "源视频", min: 1, max: 1, inputKey: "libtv_videos" }, { kind: "image_ref", label: "参考图", min: 0, max: cap.images, inputKey: "libtv_images" }], params: editParams, fixedParams: { modeType: "videoEdit2video" } }));
  }
  return result;
};

const h3Base = [count([1, 2, 4]), select("resolution", "清晰度", ["768P", "2K"], "2K"), num("duration", "时长(秒)", 5, 15, 5)];
const h3TextParams = [select("ratio_t2v", "比例", ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], "16:9"), ...h3Base];
const h3AutoParams = [select("ratio_auto", "比例", ["adaptive"], "adaptive"), ...h3Base];
const h3MixedParams = [select("ratio", "比例", ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], "16:9"), ...h3Base];
const h3Modes: ArchetypeMode[] = [
  mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成", slots: [], params: h3TextParams, fixedParams: { modeType: "text2video" } }),
  mode({ id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "单张首帧", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_images", asArray: true }], params: h3AutoParams, fixedParams: { modeType: "singleImage2video" } }),
  mode({ id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "尾帧可选", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_first" }, { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "libtv_last" }], combineSlotsInto: { key: "libtv_images", flat: true }, params: h3AutoParams, fixedParams: { modeType: "frames2video" } }),
  mode({ id: "multimodal", intent: "character", vendorTerm: "全能参考", hint: "最多 9 图 / 3 视频 / 3 音频", slots: [{ kind: "image_ref", label: "参考图", min: 0, max: 9, inputKey: "libtv_images" }, { kind: "video_ref", label: "参考视频", min: 0, max: 3, inputKey: "libtv_videos" }, { kind: "audio_ref", label: "参考音频", min: 0, max: 3, inputKey: "libtv_audios" }], params: h3MixedParams, fixedParams: { modeType: "mixed2video" } }),
];

export const LIBTV_VIDEO_ARCHETYPES: ModelArchetype[] = [
  arch("libtv-generic-video", "LibTV 视频模型", "libtv-generic-video", [
    mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "参数由当前 LibTV 模型实时校验", slots: [], params: [], fixedParams: { modeType: "text2video" } }),
    mode({ id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "单张首帧驱动", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_images", asArray: true }], params: [], fixedParams: { modeType: "singleImage2video" } }),
  ]),
  arch("libtv-seedance-25", "LibTV Seedance 2.5", "star-video2.5", seedanceModes(seedanceParams(30, ["480p", "720p", "1080p"]), { images: 30, videos: 10, audios: 10 }, true)),
  arch("libtv-seedance-20", "LibTV Seedance 2.0 VIP", "star-video2", seedanceModes(seedanceParams(15, ["480p", "720p", "1080p", "4k"]), { images: 9, videos: 3, audios: 3 })),
  arch("libtv-kling-30", "LibTV Kling 3.0", "kling-video-o3", [
    mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成", slots: [], params: [count([1]), select("ratio_auto", "比例", [" ", "16:9", "1:1", "9:16"], " "), select("quality", "品质", ["low", "high", "4k"], "low"), num("duration", "时长(秒)", 5, 15, 5), sound, toggle("smartStoryboard", "智能分镜", false)], fixedParams: { modeType: "text2video" } }),
    mode({ id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "单张首帧驱动", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_images", asArray: true }], params: [count([1]), select("quality", "品质", ["low", "high", "4k"], "low"), num("duration", "时长(秒)", 5, 15, 5), sound, toggle("smartStoryboard", "智能分镜", false)], fixedParams: { modeType: "singleImage2video" } }),
    mode({ id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "必须提供两帧", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_first" }, { kind: "last_frame", label: "尾帧", min: 1, max: 1, inputKey: "libtv_last" }], combineSlotsInto: { key: "libtv_images", flat: true }, params: [count([1]), select("quality", "品质", ["low", "high", "4k"], "low"), num("duration", "时长(秒)", 5, 15, 5), sound], fixedParams: { modeType: "frames2video" } }),
  ]),
  arch("libtv-minimax-h3", "LibTV Minimax H3", "MiniMax-Hailuo-H3", h3Modes),
  arch("libtv-vidu-q3", "LibTV Vidu Q3 Pro", "viduq3-pro", [
    mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成", slots: [], params: [count([1]), select("ratio", "比例", ["16:9", "1:1", "3:4", "4:3", "9:16"], "16:9"), select("resolution", "清晰度", ["540p", "720p", "1080p"], "720p"), num("duration", "时长(秒)", 1, 16, 8), sound, select("style", "风格", ["general", "anime"], "general")], fixedParams: { modeType: "text2video" } }),
    mode({ id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "最多一张参考图", slots: [{ kind: "first_frame", label: "参考图", min: 0, max: 1, inputKey: "libtv_images", asArray: true }], params: [count([1]), select("ratio_auto", "比例", ["auto"], "auto"), select("resolution", "清晰度", ["540p", "720p", "1080p"], "720p"), num("duration", "时长(秒)", 1, 16, 8), sound, select("style", "风格", ["general", "anime"], "general")], fixedParams: { modeType: "singleImage2video" } }),
  ]),
  arch("libtv-wan-27", "LibTV Wan 2.7", "wanx2.7-video", [
    mode({ id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成", slots: [], params: [count([1]), select("ratio", "比例", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"), select("resolution", "清晰度", ["720P", "1080P"], "1080P"), num("duration", "时长(秒)", 2, 10, 5)], fixedParams: { modeType: "text2video" } }),
    mode({ id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "尾帧可选", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "libtv_first" }, { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "libtv_last" }], combineSlotsInto: { key: "libtv_images", flat: true }, params: [count([1]), select("ratio_auto", "比例", ["auto"], "auto"), select("resolution", "清晰度", ["720P", "1080P"], "1080P"), num("duration", "时长(秒)", 2, 10, 5)], fixedParams: { modeType: "frames2video" } }),
    mode({ id: "video-reference", intent: "edit", vendorTerm: "视频参考", hint: "1 条参考视频", slots: [{ kind: "source_video", label: "参考视频", min: 1, max: 1, inputKey: "libtv_videos" }], params: [count([1]), select("ratio", "比例", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"), select("resolution", "清晰度", ["720P", "1080P"], "1080P"), num("duration", "时长(秒)", 2, 10, 5), sound], fixedParams: { modeType: "video2video" } }),
    mode({ id: "audio", intent: "character", vendorTerm: "音频驱动", hint: "最多 1 条音频", slots: [{ kind: "audio_ref", label: "驱动音频", min: 1, max: 1, inputKey: "libtv_audios" }], params: [count([1]), select("ratio", "比例", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"), select("resolution", "清晰度", ["720P", "1080P"], "1080P"), num("duration", "时长(秒)", 2, 10, 5)], fixedParams: { modeType: "audio2video" } }),
    mode({ id: "multimodal", intent: "character", vendorTerm: "全能参考", hint: "最多 4 图 + 1 视频", slots: [{ kind: "image_ref", label: "参考图", min: 0, max: 4, inputKey: "libtv_images" }, { kind: "video_ref", label: "参考视频", min: 0, max: 1, inputKey: "libtv_videos" }], params: [count([1]), select("ratio", "比例", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"), select("resolution", "清晰度", ["720P", "1080P"], "1080P"), num("duration", "时长(秒)", 2, 10, 5)], fixedParams: { modeType: "mixed2video" } }),
  ]),
];

