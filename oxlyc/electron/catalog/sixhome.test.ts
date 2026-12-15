// 6home 通道的**契约层**单测：表单构造 / 响应解析 / 列表页解析 / 参数翻译。
//
// 这些都是纯函数（不碰网络、不碰 electron 运行时），所以「字段名抄错」「越界没收窄」
// 「状态码映射错」这类问题能在 CI 里被机器拦住，而不是等真机提交时才发现。
//
// 契约来源：线上 https://createus.6home.cn 创建页与任务列表页（2026-10-31 实测）。
import { describe, expect, it } from "vitest";
import {
  SIXHOME_AUDIO_SLOT_DEFAULT,
  SIXHOME_AUDIO_SLOT_MAX,
  SIXHOME_AUDIO_SPEC,
  SIXHOME_FILE_MAX_BYTES,
  SIXHOME_FORM_FIELDS,
  SIXHOME_IMAGE_SPEC,
  SIXHOME_MENTION_LABELS,
  SIXHOME_MODELS,
  SIXHOME_REFERENCE_SLOT_DEFAULT,
  SIXHOME_REFERENCE_SLOT_MAX,
  SIXHOME_WIRE_PARAM_SOURCE,
  buildSixhomeSubmitForm,
  buildSixhomeSubmitFormFromPage,
  classifySixhomeResultPage,
  extractSixhomeErrorMessage,
  extractSixhomeSizeHints,
  extractSixhomeTaskId,
  looksLikeLoggedOut,
  looksLikeSixhomeErrorPage,
  parseSixhomeAudioUpload,
  parseSixhomeCreateForm,
  parseSixhomeImageUpload,
  parseSixhomeLogin,
  readSixhomeVideoOptions,
  readSixhomeWireParam,
  resolveSixhomeToggles,
  sixhomeModelByKey,
  type SixhomeSubmitInput,
} from "./sixhomeContract";
import { SIXHOME_STATUS_BY_CODE, claimFreshSixhomeTask, maxSixhomeTaskId, parseSixhomeTaskList, pickFreshSixhomeTask } from "./sixhomeJobs";
import { SIXHOME_PARAM_MAP, SIXHOME_MODEL_KEYS, SIXHOME_CATALOG_MODELS, SIXHOME_VIDEO_MAPPINGS, SIXHOME_LEGACY_MODEL_KEY } from "./sixhomeVendor";
import { buildMultipartBody } from "./sixhomeSession";
import { consumedCanonicalKeys } from "./paramTranslate";
import { getArchetypeById } from "../../src/config/modelArchetypes";

/** 一份合法的提交输入（各字段都取模型真实支持的档位）。 */
const baseInput = (): SixhomeSubmitInput => ({
  modelKey: "seedance-2.0-standard",
  quality: "720p",
  aspectRatio: "16:9",
  duration: 4,
  prompt: "一只猫在雨中的街道上奔跑",
  referenceFileIds: [11, 12, 13],
  audioFileIds: [],
  generateAudio: true,
  multiCamera: true,
  renderCount: 1,
});

describe("buildSixhomeSubmitForm：字段名与线上 #addform 完全一致", () => {
  it("基本字段一次不少（含开关与渲染数量的字符串口径）", () => {
    const form = buildSixhomeSubmitForm(baseInput());
    expect(form[SIXHOME_FORM_FIELDS.prompt]).toBe("一只猫在雨中的街道上奔跑");
    expect(form[SIXHOME_FORM_FIELDS.modelKey]).toBe("seedance-2.0-standard");
    expect(form[SIXHOME_FORM_FIELDS.quality]).toBe("720p");
    expect(form[SIXHOME_FORM_FIELDS.aspectRatio]).toBe("16:9");
    expect(form[SIXHOME_FORM_FIELDS.duration]).toBe("4");
    expect(form[SIXHOME_FORM_FIELDS.referenceImages]).toBe("[11,12,13]");
    // 线上是字符串 'true'/'false'，不是布尔。
    expect(form[SIXHOME_FORM_FIELDS.generateAudio]).toBe("true");
    expect(form[SIXHOME_FORM_FIELDS.multiCamera]).toBe("true");
    expect(form[SIXHOME_FORM_FIELDS.renderCount]).toBe("1");
    expect(form[SIXHOME_FORM_FIELDS.voiceMapJson]).toBe("[]");
  });

  it("两个开关关掉时发字符串 'false'（不是不发，也不是布尔）", () => {
    const form = buildSixhomeSubmitForm({ ...baseInput(), generateAudio: false, multiCamera: false });
    expect(form[SIXHOME_FORM_FIELDS.generateAudio]).toBe("false");
    expect(form[SIXHOME_FORM_FIELDS.multiCamera]).toBe("false");
  });

  it("自定义音频：前 3 段走 audio1/2/3，第 4 段起进 audioExtra（线上 syncAudioExtra 口径）", () => {
    const form = buildSixhomeSubmitForm({ ...baseInput(), audioFileIds: [21, 22, 23, 24, 25] });
    expect(form.audio1).toBe("21");
    expect(form.audio2).toBe("22");
    expect(form.audio3).toBe("23");
    expect(form[SIXHOME_FORM_FIELDS.audioExtra]).toBe('["24","25"]');
    // 不足 4 段时不该出现 audioExtra。
    const three = buildSixhomeSubmitForm({ ...baseInput(), audioFileIds: [21, 22, 23] });
    expect(three[SIXHOME_FORM_FIELDS.audioExtra]).toBeUndefined();
  });

  it("参考图 fileId 过滤掉无效值（0 / 负数 / NaN 不进表单）", () => {
    const form = buildSixhomeSubmitForm({ ...baseInput(), referenceFileIds: [0, 7, -3, Number.NaN] });
    expect(form[SIXHOME_FORM_FIELDS.referenceImages]).toBe("[7]");
  });

  it("越界的分辨率 / 比例 / 时长收窄到该模型真实支持的档位（不把非法值发给上游）", () => {
    // seedance-2.0-standard 支持 480p/720p/1080p/2160p，4~15 秒，6 种比例。
    const form = buildSixhomeSubmitForm({
      ...baseInput(),
      quality: "360p", // 该模型不支持
      aspectRatio: "3:2", // 该模型不支持
      duration: 99, // 超出 15 秒
    });
    expect(form[SIXHOME_FORM_FIELDS.quality]).toBe("480p");
    expect(form[SIXHOME_FORM_FIELDS.aspectRatio]).toBe("16:9");
    expect(form[SIXHOME_FORM_FIELDS.duration]).toBe("4");
  });

  it("渲染数量钳在 1~4（线上区间）", () => {
    expect(buildSixhomeSubmitForm({ ...baseInput(), renderCount: 0 })[SIXHOME_FORM_FIELDS.renderCount]).toBe("1");
    expect(buildSixhomeSubmitForm({ ...baseInput(), renderCount: 9 })[SIXHOME_FORM_FIELDS.renderCount]).toBe("4");
  });

  it("标题给了才带（线上 title 在 form 外，不给就不发）", () => {
    expect(buildSixhomeSubmitForm(baseInput())[SIXHOME_FORM_FIELDS.title]).toBeUndefined();
    expect(buildSixhomeSubmitForm({ ...baseInput(), title: "雨夜" })[SIXHOME_FORM_FIELDS.title]).toBe("雨夜");
  });
});

describe("上传 / 登录响应解析", () => {
  it("参考图上传：线上 { status: 0, data: { fileId } }", () => {
    const out = parseSixhomeImageUpload({ status: 0, data: { fileId: 88, originalName: "a.png" } });
    expect(out.fileId).toBe(88);
    expect(out.originalName).toBe("a.png");
  });

  it("参考图上传失败：带出服务端的人话原因", () => {
    expect(() => parseSixhomeImageUpload({ status: 1, message: "图片过大" })).toThrow(/图片过大/);
  });

  it("参考图上传缺 fileId → 报错（不静默发空 id）", () => {
    expect(() => parseSixhomeImageUpload({ status: 0, data: {} })).toThrow(/文件编号/);
  });

  it("自定义音频上传：线上 { code: 200, fileId }", () => {
    expect(parseSixhomeAudioUpload({ code: 200, fileId: 99 }).fileId).toBe(99);
    expect(() => parseSixhomeAudioUpload({ code: 500, msg: "格式不支持" })).toThrow(/格式不支持/);
  });

  it("登录：线上成功是**字符串** '0'（数字 0 也认）", () => {
    expect(parseSixhomeLogin({ status: "0" })).toBe(true);
    expect(parseSixhomeLogin({ status: 0 })).toBe(true);
    expect(() => parseSixhomeLogin({ status: "1", message: "账号或密码错误" })).toThrow(/账号或密码错误/);
  });

  it("掉线判据：跳登录页 / 401 / 登录页 HTML 三条都算掉线", () => {
    expect(looksLikeLoggedOut(302, "https://createus.6home.cn/login", "")).toBe(true);
    expect(looksLikeLoggedOut(401, "https://createus.6home.cn/cretevideoTask/list", "")).toBe(true);
    expect(looksLikeLoggedOut(200, "https://createus.6home.cn/login", '<input name="username"><input name="password">')).toBe(true);
    // 正常登录态：创建页 HTML 里没有登录表单。
    expect(looksLikeLoggedOut(200, "https://createus.6home.cn/cretevideoTask/addorupdate", '<form id="addform">')).toBe(false);
  });
});

describe("列表页解析（轮询真相源）", () => {
  const html = `
    <div class="panel panel-default cv-task-card" data-task-id="15691" data-task-status="2">
      <div class="panel-body">
        <img src="https://cdn.6home.cn/cover/15691.jpg" />
        <span class="fa fa-cube"></span>seedance-2.5
        <span class="fa fa-film"></span>720p
        <span class="fa fa-arrows-alt"></span>16:9
        <span class="fa fa-clock-o"></span>4 秒
        <a onclick="playVideo('https://cdn.6home.cn/15691_0_abc.mp4', this)">播放</a>
      </div>
    </div>
    <div class="panel panel-default cv-task-card" data-task-id="15690" data-task-status="3">
      <div class="panel-body">
        <span class="label label-danger cv-status-badge--fail">失败</span>
        <div class="font-size-10">积分不足，请充值</div>
        <span class="fa fa-clock-o"></span>5 秒
      </div>
    </div>`;

  it("解析出任务 id / 状态 / 成片 URL / 失败原因", () => {
    const cards = parseSixhomeTaskList(html);
    expect(cards).toHaveLength(2);
    expect(cards[0].id).toBe("15691");
    expect(cards[0].status).toBe(2);
    expect(cards[0].videoUrl).toBe("https://cdn.6home.cn/15691_0_abc.mp4");
    expect(cards[0].coverUrl).toBe("https://cdn.6home.cn/cover/15691.jpg");
    expect(cards[0].modelKey).toBe("seedance-2.5");
    expect(cards[0].quality).toBe("720p");
    expect(cards[0].aspectRatio).toBe("16:9");
    expect(cards[0].duration).toBe(4);
    expect(cards[1].status).toBe(3);
    expect(cards[1].error).toBe("积分不足，请充值");
  });

  it("取最大任务 ID（提交后等一个更大的 ID 出现，不依赖提交响应形状）", () => {
    expect(maxSixhomeTaskId(parseSixhomeTaskList(html))).toBe(15691);
    expect(maxSixhomeTaskId([])).toBe(0);
  });

  it("线上状态码 → Dopi 状态词", () => {
    expect(SIXHOME_STATUS_BY_CODE[0]).toBe("queued");
    expect(SIXHOME_STATUS_BY_CODE[1]).toBe("running");
    expect(SIXHOME_STATUS_BY_CODE[2]).toBe("succeeded");
    expect(SIXHOME_STATUS_BY_CODE[3]).toBe("failed");
    expect(SIXHOME_STATUS_BY_CODE[4]).toBe("cancelled");
  });

  it("空列表页 → 空数组（不抛）", () => {
    expect(parseSixhomeTaskList("<html><body>暂无任务</body></html>")).toEqual([]);
  });
});

describe("提交响应 → 新任务 ID（真机失败后补的多形状识别）", () => {  it("JSON 的 taskId / task_id / id / data.id 都认", () => {
    expect(extractSixhomeTaskId('{"taskId":123}')).toBe("123");
    expect(extractSixhomeTaskId('{"task_id":"456"}')).toBe("456");
    expect(extractSixhomeTaskId('{"id":789}')).toBe("789");
    expect(extractSixhomeTaskId('{"status":0,"data":{"id":321}}')).toBe("321");
  });

  it("跳详情页时从 URL 的 id 里取", () => {
    expect(extractSixhomeTaskId("<html><a href=\"/cretevideoTask/edit?id=555\">查看</a></html>")).toBe("555");
  });

  it("列表页 HTML 不认（可能拿到旧任务）——列表页走 pickFreshSixhomeTask 比对最大 ID", () => {
    expect(extractSixhomeTaskId('<div class="panel panel-default cv-task-card" data-task-id="15691"></div>')).toBe("");
  });

  it("空串 / 无意义内容 → 空", () => {
    expect(extractSixhomeTaskId("")).toBe("");
    expect(extractSixhomeTaskId("<html>404</html>")).toBe("");
  });
});

describe("挑新任务卡：必须比提交前的最大 ID 更新", () => {
  const cards = parseSixhomeTaskList(`
    <div class="panel panel-default cv-task-card" data-task-id="15691" data-task-status="2"></div>
    <div class="panel panel-default cv-task-card" data-task-id="15690" data-task-status="2"></div>`);

  it("挑出比 beforeMax 大的那张（多张时取最大 ID）", () => {
    expect(pickFreshSixhomeTask(cards, 15690)?.id).toBe("15691");
    expect(pickFreshSixhomeTask(cards, 0)?.id).toBe("15691");
  });

  it("没有更新的 → null（调用方据此报错，而不是默默拿旧任务当新任务）", () => {
    expect(pickFreshSixhomeTask(cards, 15691)).toBeNull();
    expect(pickFreshSixhomeTask([], 0)).toBeNull();
  });
});

describe("任务身份（并发修复）：卡片提示词 + 按提示词认领", () => {
  const PROMPT_A = "社区服务中心会议室，白天上午，无人物，真实摄影";
  const PROMPT_B = "临街快递代收点门面，下午，无人物，真实摄影";
  /** 线上视频卡：title 属性存全文，内层正文被 CSS 截断（2026-11-01 实测 20/20 张卡都截断）。 */
  const cardHtml = (id: string, prompt: string, inner: string) => `
    <div class="panel panel-default cv-task-card" data-task-id="${id}" data-task-status="2">
      <div class="panel-body">
        <h5 class="cv-task-prompt" title="${prompt}">${inner}</h5>
      </div>
    </div>`;

  it("提示词取 title 属性的全文（不是被截断的内层正文）", () => {
    const cards = parseSixhomeTaskList(cardHtml("15691", PROMPT_A, "社区服务中心会议室，白天"));
    expect(cards[0].prompt).toBe(PROMPT_A);
  });

  it("提示词对得上 → 认它（哪怕它不是最大 ID）", () => {
    const cards = parseSixhomeTaskList(
      cardHtml("9686", PROMPT_A, PROMPT_A) + cardHtml("9687", PROMPT_B, PROMPT_B),
    );
    const claimed = claimFreshSixhomeTask(cards, 9685, PROMPT_A);
    expect(claimed?.card.id).toBe("9686");
    expect(claimed?.strategy).toBe("prompt");
  });

  it("提示词对不上 → 回落最大 ID（老行为）", () => {
    const cards = parseSixhomeTaskList(
      cardHtml("9686", PROMPT_A, PROMPT_A) + cardHtml("9687", PROMPT_B, PROMPT_B),
    );
    expect(pickFreshSixhomeTask(cards, 9685, "完全不相干的另一条提示词")?.id).toBe("9687");
  });
});

describe("multipart 拼装（字段名与线上脚本一致：图=imgfile、音频=file）", () => {
  it("body 里带 boundary 与文件字段名", () => {
    const { body, contentType } = buildMultipartBody({}, [
      { field: "imgfile", fileName: "a.png", contentType: "image/png", bytes: Buffer.from("PNGDATA") },
    ]);
    const text = body.toString("utf8");
    expect(contentType.startsWith("multipart/form-data; boundary=")).toBe(true);
    expect(text).toContain('name="imgfile"');
    expect(text).toContain('filename="a.png"');
    expect(text).toContain("PNGDATA");
  });
});

describe("参数翻译层（铁律：档案声明的每个参数都被 6home 消费）", () => {
  it("paramMap 覆盖档案 sixhome-video 声明的全部 canonical 参数", () => {
    const archetype = getArchetypeById("sixhome-video");
    expect(archetype).toBeTruthy();
    const canonical = archetype!.modes[0].params.map((p) => p.key);
    const consumed = consumedCanonicalKeys(SIXHOME_PARAM_MAP);
    expect(canonical.filter((key) => !consumed.includes(key))).toEqual([]);
  });

  it("wire 字段名就是 6home 的表单字段名（不是另起一套）", () => {
    // 表的键 = wire 字段（6home 的表单字段名），值 = 中性 canonical 键。
    expect(SIXHOME_WIRE_PARAM_SOURCE.quality).toBe("resolution");
    expect(SIXHOME_WIRE_PARAM_SOURCE.aspectRatio).toBe("aspect_ratio");
    expect(SIXHOME_WIRE_PARAM_SOURCE.generateAudio).toBe("generate_audio");
    expect(SIXHOME_WIRE_PARAM_SOURCE.multiCamera).toBe("multi_camera");
    expect(SIXHOME_WIRE_PARAM_SOURCE.renderCount).toBe("count");
    // wire 侧字段名与 SIXHOME_FORM_FIELDS 对齐。
    expect(Object.keys(SIXHOME_WIRE_PARAM_SOURCE)).toContain(SIXHOME_FORM_FIELDS.quality);
    expect(Object.keys(SIXHOME_WIRE_PARAM_SOURCE)).toContain(SIXHOME_FORM_FIELDS.aspectRatio);
    expect(Object.keys(SIXHOME_WIRE_PARAM_SOURCE)).toContain(SIXHOME_FORM_FIELDS.generateAudio);
    expect(Object.keys(SIXHOME_WIRE_PARAM_SOURCE)).toContain(SIXHOME_FORM_FIELDS.multiCamera);
    expect(Object.keys(SIXHOME_WIRE_PARAM_SOURCE)).toContain(SIXHOME_FORM_FIELDS.renderCount);
  });

  it("读参数：wire 键优先，回落 canonical 键", () => {
    expect(readSixhomeWireParam({ quality: "1080p" }, "quality")).toBe("1080p");
    expect(readSixhomeWireParam({ resolution: "720p" }, "quality")).toBe("720p");
    // 空串算「没有值」，回落 canonical。
    expect(readSixhomeWireParam({ quality: "", resolution: "480p" }, "quality")).toBe("480p");
    expect(readSixhomeWireParam({}, "duration")).toBeUndefined();
  });

  it("normalizes the same video options for HTTP and browser submission", () => {
    expect(readSixhomeVideoOptions({})).toEqual({
      quality: "", aspectRatio: "", duration: 0, generateAudio: true, multiCamera: true, renderCount: 1,
    });
    expect(readSixhomeVideoOptions({
      quality: " 1080p ", resolution: "720p", aspect_ratio: "16:9", duration: "8",
      generateAudio: false, generate_audio: true, multi_camera: "off", count: "2",
    })).toEqual({
      quality: "1080p", aspectRatio: "16:9", duration: 8, generateAudio: false, multiCamera: false, renderCount: 2,
    });
  });
});

describe("模型目录与槽位常量（抄自线上，不是猜的）", () => {
  it("13 个模型，catalog 各成一行（模型下拉里直接列出，与官网一致）", () => {
    expect(SIXHOME_MODELS).toHaveLength(13);
    expect(SIXHOME_MODEL_KEYS).toEqual(SIXHOME_MODELS.map((m) => m.modelKey));
    // 每个模型一行 catalog 模型 + 一条 mapping（(vendor, taskKind, modelKey) 精确路由）。
    expect(SIXHOME_CATALOG_MODELS).toHaveLength(13);
    expect(SIXHOME_CATALOG_MODELS.map((m) => m.modelKey)).toEqual(SIXHOME_MODELS.map((m) => m.modelKey));
    expect(SIXHOME_VIDEO_MAPPINGS).toHaveLength(13);
    expect(SIXHOME_VIDEO_MAPPINGS.map((m) => m.modelKey)).toEqual(SIXHOME_MODELS.map((m) => m.modelKey));
    expect(SIXHOME_VIDEO_MAPPINGS.every((m) => m.taskKind === "image_to_video" && m.enabled)).toBe(true);
  });

  it("catalog 行的去重键各自独立（不与其他家的同名模型合并成「N 家」）", () => {
    const ids = SIXHOME_CATALOG_MODELS.map((m) => m.canonicalModelId);
    expect(new Set(ids).size).toBe(13);
    expect(ids.every((id) => id.startsWith("sixhome/"))).toBe(true);
  });

  it("伪模型行 'sixhome' 退役（老装机的残留行会被 prune 掉）", () => {
    expect(SIXHOME_LEGACY_MODEL_KEY).toBe("sixhome");
    expect(SIXHOME_CATALOG_MODELS.map((m) => m.modelKey)).not.toContain(SIXHOME_LEGACY_MODEL_KEY);
  });

  it("认不出的 modelKey 回落到线上默认档 seedance-2.0-standard", () => {
    expect(sixhomeModelByKey("not-a-model").modelKey).toBe("seedance-2.0-standard");
    expect(sixhomeModelByKey("v6").modelKey).toBe("v6");
  });

  it("Seedance 2.0 的自定义音频上限是 3 段、2.5 是 10 段", () => {
    expect(sixhomeModelByKey("seedance-2.0-standard").audioCap).toBe(3);
    expect(sixhomeModelByKey("seedance-2.5").audioCap).toBe(10);
  });

  it("参考图 7 张起、可到 30；自定义音频 3 段起、可到 10", () => {
    expect(SIXHOME_REFERENCE_SLOT_DEFAULT).toBe(7);
    expect(SIXHOME_REFERENCE_SLOT_MAX).toBe(30);
    expect(SIXHOME_AUDIO_SLOT_DEFAULT).toBe(3);
    expect(SIXHOME_AUDIO_SLOT_MAX).toBe(10);
  });

  it("档案声明了 6home 的 @ 提及标签（线上校验 @ 引用，写法不对直接拒）", () => {
    const archetype = getArchetypeById("sixhome-video");
    expect(archetype?.mentionLabels).toEqual({ image: "图", audio: "音频" });
    expect(SIXHOME_MENTION_LABELS).toEqual({ image: "图", audio: "音频" });
  });
});

/**
 * 线上创建页的真实表单（片段）。
 *
 * 这份 fixture 是 2026-10-31 真机提交失败后补的：服务器回了 errors.css 错误页，说明手抄的字段名
 * 少了一样（hidden 的 CSRF 字段、或 radio 的真实 name/取值口径）。所以改成**以线上页面为准**。
 */
const createFormHtml = `
<html><body>
  <form id="addform" method="post" action="/cretevideoTask/insertOrupdate">
    <input type="hidden" name="csrfToken" value="TOKEN-ABC" />
    <input type="hidden" name="title" value="" />
    <input type="hidden" name="referenceImages" value="" />
    <input type="hidden" name="voiceMapJson" value="[]" />
    <textarea name="prompt"></textarea>
    <select name="modelKey"><option value="seedance-2.5" selected>Seedance 2.5</option></select>
    <select name="quality"><option value="480p" selected>480p</option><option value="720p">720p</option></select>
    <input type="radio" name="audioRadio" value="1" checked />
    <input type="radio" name="audioRadio" value="0" />
    <input type="radio" name="multiCameraRadio" value="1" />
    <input type="radio" name="multiCameraRadio" value="0" checked />
    <button type="submit">提交构建</button>
  </form>
</body></html>`;

describe("线上创建页表单解析（以页面为准，不再手抄字段名）", () => {
  it("抓出 hidden / select / textarea / radio 的真实名字与取值", () => {
    const fields = parseSixhomeCreateForm(createFormHtml);
    const byName = new Map(fields.map((field) => [field.name, field]));
    expect(byName.get("csrfToken")?.value).toBe("TOKEN-ABC");
    expect(byName.get("prompt")?.type).toBe("textarea");
    expect(byName.get("modelKey")?.value).toBe("seedance-2.5");
    expect(byName.get("quality")?.value).toBe("480p");
    expect(byName.get("quality")?.options).toEqual(["480p", "720p"]);
    // radio 组：取选中项的值，选项并集保留。
    expect(byName.get("audioRadio")?.value).toBe("1");
    expect(byName.get("audioRadio")?.options).toEqual(["1", "0"]);
    expect(byName.get("multiCameraRadio")?.value).toBe("0");
  });

  it("没有表单的页面 → 空数组（调用方据此回落到契约手写字段名）", () => {
    expect(parseSixhomeCreateForm("<html><body>暂无表单</body></html>")).toEqual([]);
    expect(parseSixhomeCreateForm("")).toEqual([]);
  });

  it("布尔开关：radio 用 1/0，hidden 用 true/false", () => {
    const fields = parseSixhomeCreateForm(createFormHtml);
    expect(resolveSixhomeToggles(fields, ["audioRadio"], true)).toEqual([{ name: "audioRadio", value: "1" }]);
    expect(resolveSixhomeToggles(fields, ["multiCameraRadio"], false)).toEqual([
      { name: "multiCameraRadio", value: "0" },
    ]);
    expect(resolveSixhomeToggles(fields, ["voiceMapJson"], true)).toEqual([
      { name: "voiceMapJson", value: "true" },
    ]);
    expect(resolveSixhomeToggles(fields, ["notThere"], true)).toEqual([]);
  });

  it("拼提交表单：线上 hidden 原样带上 + 我方语义值覆盖上去", () => {
    const fields = parseSixhomeCreateForm(createFormHtml);
    const form = buildSixhomeSubmitFormFromPage(fields, {
      prompt: "P",
      modelKey: "seedance-2.5",
      quality: "720p",
      aspectRatio: "16:9",
      duration: "4",
      referenceImages: "[11,12]",
      generateAudio: "true",
      multiCamera: "false",
      renderCount: "1",
      voiceMapJson: "[]",
      audio1: "99",
    });
    // 线上页面的 hidden（CSRF 之类）必须原样带上——手抄字段名永远抄不到这一份。
    expect(form.csrfToken).toBe("TOKEN-ABC");
    // 我方语义覆盖上去了。
    expect(form.prompt).toBe("P");
    expect(form.quality).toBe("720p");
    expect(form.referenceImages).toBe("[11,12]");
    expect(form.audio1).toBe("99");
    // 线上没声明但我方要发的，也照样带上（服务器忽略不认识的参数，少发才致命）。
    expect(form.aspectRatio).toBe("16:9");
    expect(form.duration).toBe("4");
    expect(form.renderCount).toBe("1");
    // 开关：radio 按线上口径填（1/0），hidden 口径也补一份。
    expect(form.audioRadio).toBe("1");
    expect(form.generateAudio).toBe("true");
    expect(form.multiCameraRadio).toBe("0");
    expect(form.multiCamera).toBe("false");
  });
});

describe("线上错误页（errors.css 模板）", () => {
  const errorPage = `<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/css/errors.css"></head>
    <body><div class="page-errors"><div class="page-error"><header class="error-mark">
      <span class="icon"></span><h1>500</h1><h3>系统繁忙</h3><p>提示词不能为空</p>
    </header></div></div></body></html>`;

  it("认得出错误页（引了 errors.css）", () => {
    expect(looksLikeSixhomeErrorPage(errorPage)).toBe(true);
    expect(looksLikeSixhomeErrorPage("<html>正常页</html>")).toBe(false);
  });

  it("把错误页里的人话原因抠出来", () => {
    expect(extractSixhomeErrorMessage(errorPage)).toContain("提示词不能为空");
    expect(extractSixhomeErrorMessage(errorPage)).toContain("系统繁忙");
  });
});

/**
 * 结果页分类（2026-10-31 真机实测踩到的坑）：**成功页和失败页共用同一套 Admui 模板**——
 * 都引 errors.css、都带 page-error class。所以「引了 errors.css 就算失败」会把成功页判成失败。
 * 唯一可靠的区分是页面文案。
 */
describe("结果页分类：成功页 vs 失败页（同一套模板，只能看文案）", () => {
  // 真机抓到的成功页全文（2026-10-31 23:24）。
  const successPage = `<!DOCTYPE html><html><head>
    <link rel="stylesheet" href="/assets/css/errors.css">
    <meta http-equiv="refresh" content="1;url=/cretevideoTask/list">
    </head><body>
    <div class="page vertical-align text-center animation-fade page-error">
      <div class="page-content vertical-align-middle">
        <div class="panel panel-default">
          <h2 class="page-header">创建构建视频任务成功</h2>
          <div class="panel-body">1秒以后将跳转到下一页面。<a class="btn btn-danger" href="/cretevideoTask/list"> 返回</a></div>
        </div>
      </div>
    </div></body></html>`;

  // 真机抓到的失败页（标题就是失败原因）。
  const failurePage = `<!DOCTYPE html><html><head>
    <link rel="stylesheet" href="/assets/css/errors.css">
    </head><body>
    <div class="page vertical-align text-center animation-fade page-error">
      <div class="panel panel-default">
        <h2 class="page-header">提示词中的 @ 引用无效，请检查参考图</h2>
        <div class="panel-body">1秒以后将跳转到下一页面。<a href="/cretevideoTask/list"> 返回</a></div>
      </div>
    </div></body></html>`;

  it("成功页判为 success（不能因为它引了 errors.css 就当失败）", () => {
    const out = classifySixhomeResultPage(successPage);
    expect(out.outcome).toBe("success");
    expect(out.message).toBe("创建构建视频任务成功");
  });

  it("失败页判为 failure，并带出人话原因", () => {
    const out = classifySixhomeResultPage(failurePage);
    expect(out.outcome).toBe("failure");
    expect(out.message).toContain("提示词中的 @ 引用无效");
  });

  it("两页都引 errors.css —— 模板相同，只有文案能区分", () => {
    expect(looksLikeSixhomeErrorPage(successPage)).toBe(true);
    expect(looksLikeSixhomeErrorPage(failurePage)).toBe(true);
  });
});

/**
 * 生成侧的文件闸门：真机实测 10MB。
 *
 * 口径差是这一轮最坑的地方：线上区块小字写「≤30MB」（上传口），但**创建任务**时还有一道 10MB 的闸，
 * 而且是「先建任务、先扣积分、再失败」（真机任务 15762 / 15763 的失败原因就是
 * "File too large (19MB). Max: 10MB"）。所以本通道按 10MB 兜底：图超了自动压缩，音频超了提交前拦下。
 */
describe("生成侧文件闸门（实测 10MB，不是上传口文案的 30MB）", () => {
  it("参考图与自定义音频都按 10MB 兜底", () => {
    expect(SIXHOME_FILE_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(SIXHOME_IMAGE_SPEC.maxBytes).toBe(SIXHOME_FILE_MAX_BYTES);
    expect(SIXHOME_AUDIO_SPEC.maxBytes).toBe(SIXHOME_FILE_MAX_BYTES);
  });

  it("上传口文案口径单独留着（只作展示参考，不作闸门）", () => {
    expect(SIXHOME_IMAGE_SPEC.uploadHintMaxBytes).toBe(30 * 1024 * 1024);
    expect(SIXHOME_AUDIO_SPEC.uploadHintMaxBytes).toBe(15 * 1024 * 1024);
  });

  it("面板不声明 constraint：规格说明对用户没有可操作性（超限自动压 / 提交前报错）", () => {
    const archetype = getArchetypeById("sixhome-video");
    const imageSlot = archetype?.modes[0].slots.find((slot) => slot.kind === "image_ref");
    const audioSlot = archetype?.modes[0].slots.find((slot) => slot.kind === "audio_ref");
    // 参考图超 10MB 通道会自动压缩，音频超 10MB 提交前报错——都不需要写给用户看。
    expect(imageSlot?.constraint).toBeUndefined();
    expect(audioSlot?.constraint).toBeUndefined();
  });
});

/**
 * 线上创建页的尺寸提示抠取：用来跟生成侧的 10MB 闸**对账**，而不是靠推断。
 * 每次提交都会把抠出来的原文写进诊断（createPage.sizeHints）。
 */
describe("创建页尺寸提示（拿官网原文对账）", () => {
  it("把带 MB / px / 秒 的提示抠出来", () => {
    const hints = extractSixhomeSizeHints(
      `<div class="hint">分辨率：300-6000px，长宽比：0.4-2.5，大小：≤30MB</div>` +
        `<div class="hint">单段 2~30 秒、≤15MB</div>`,
    );
    expect(hints.join(" | ")).toContain("30MB");
    expect(hints.join(" | ")).toContain("6000px");
    expect(hints.join(" | ")).toContain("15MB");
  });

  it("script/style 里的数字不算提示", () => {
    expect(extractSixhomeSizeHints(`<script>var maxSize = 999MB;</script>`)).toEqual([]);
  });
});
