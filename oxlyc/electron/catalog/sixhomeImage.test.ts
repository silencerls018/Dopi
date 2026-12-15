// 6home **生图**通道的**契约层**单测：表单构造 / 上传响应解析 / 列表页解析 / 参数翻译 / catalog 种子。
//
// 全是纯函数（不碰网络、不碰 electron 运行时）——「字段名抄错」「档位没收窄」「状态文案认不出」
// 「mapping 路由到别的模型」这类问题在 CI 里就被拦住，而不是等真机提交时才发现。
//
// 契约来源：线上 https://createus.6home.cn/createimageTask/addorupdate 与 /createimageTask/list
//（2026-11-01 登录态实测：抓的是原始 HTML + 内联 JS 里服务端下发的 models 表）。
import { describe, expect, it } from "vitest";
import {
  SIXHOME_IMAGE_DEFAULT_MODEL_KEY,
  SIXHOME_IMAGE_ENDPOINTS,
  SIXHOME_IMAGE_FILE_MAX_BYTES,
  SIXHOME_IMAGE_FORM_FIELDS,
  SIXHOME_IMAGE_MODELS,
  SIXHOME_IMAGE_REFERENCE_MAX,
  SIXHOME_IMAGE_WIRE_PARAM_SOURCE,
  buildSixhomeImageSubmitForm,
  claimFreshSixhomeImageTask,
  maxSixhomeImageTaskId,
  parseSixhomeImageTaskList,
  parseSixhomeImageTaskUpload,
  pickFreshSixhomeImageTask,
  readSixhomeImageWireParam,
  sixhomeImageModelByKey,
  sixhomeImageSubmissionModel,
  type SixhomeImageSubmitInput,
} from "./sixhomeImageContract";
import {
  SIXHOME_IMAGE_CATALOG_MODELS,
  SIXHOME_IMAGE_MAPPINGS,
  SIXHOME_IMAGE_MODEL_KEYS,
  SIXHOME_IMAGE_PARAM_MAP,
} from "./sixhomeVendor";
import { consumedCanonicalKeys } from "./paramTranslate";

/** 一份合法的提交输入（各字段都取模型真实支持的档位）。 */
const baseInput = (): SixhomeImageSubmitInput => ({
  modelKey: "gpt-image-2.0",
  quality: "1080p",
  aspectRatio: "1:1",
  detailLevel: "medium",
  imageCount: 1,
  prompt: "灰蓝色，缺少一只龙角，腹部经过缝补的旧小龙布偶。真实摄影",
  referenceFileIds: [11, 12],
});

/** 线上列表页的一张真实卡片结构（2026-11-01 实测 HTML 精简版）。 */
const CARD_HTML = `
<div class="cv-card ci-card">
  <div class="ci-thumbs">
    <a class="ci-thumb" href="https://shortplay-resource.oss-cn-beijing.aliyuncs.com/pixverse/buildimage/202610/31/9422_0_1793428907727.png" target="_blank" rel="noopener">
      <img src="https://shortplay-resource.oss-cn-beijing.aliyuncs.com/pixverse/buildimage/202610/31/9422_0_1793428907727.png" alt="result1"/>
    </a>
  </div>
  <div class="cv-card-body">
    <div class="cv-card-meta">
      <span class="label label-default">#9422</span>
      <span class="label label-info">GPT Image 2.5 Sunburst</span>
      <span class="label label-success">成功</span>
    </div>
    <div class="cv-card-prompt" title="灰蓝色，缺少一只龙角，腹部经过缝补的旧小龙布偶。真实摄影">
      灰蓝色，缺少一只龙角，腹部经过缝补的旧小龙布偶。真实摄影
    </div>
    <div class="cv-card-actions">
      <a class="btn btn-xs btn-default" href="/createimageTask/addorupdate?copyFrom=9422">拷贝创作</a>
      <a class="btn btn-xs btn-primary" href="/createimageTask/addorupdate?id=9422">重新创作</a>
      <a class="btn btn-xs btn-success js-use-for-video" href="/createimageTask/useForVideo?id=9422&amp;index=0" data-id="9422" data-index="0">用此图创作视频</a>
      <a class="btn btn-xs btn-danger" href="/createimageTask/delete?id=9422">删除</a>
    </div>
    <div class="ci-credits">积分 40</div>
  </div>
</div>`;

describe("buildSixhomeImageSubmitForm：字段名与线上 #ciForm 完全一致", () => {
  it("所选模型行优先于共享档案默认值，未知行不能静默换成其他付费模型", () => {
    for (const key of ["gpt-image-2.5-sunburst", "gpt-image-2.5-flare", "gemini-3.1-flash"]) {
      const model = sixhomeImageSubmissionModel(key, SIXHOME_IMAGE_DEFAULT_MODEL_KEY);
      expect(buildSixhomeImageSubmitForm({ ...baseInput(), modelKey: model.modelKey }).modelKey).toBe(key);
    }
    expect(sixhomeImageSubmissionModel(undefined, "qwen-image").modelKey).toBe("qwen-image");
    expect(() => sixhomeImageSubmissionModel("missing-model", "gpt-image-2.5-flare")).toThrow("missing-model");
  });
  it("基本字段一次不少（含张数与参考图的 JSON 口径）", () => {
    const form = buildSixhomeImageSubmitForm(baseInput());
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.prompt]).toBe("灰蓝色，缺少一只龙角，腹部经过缝补的旧小龙布偶。真实摄影");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.modelKey]).toBe("gpt-image-2.0");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.quality]).toBe("1080p");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.aspectRatio]).toBe("1:1");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.detailLevel]).toBe("medium");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.imageCount]).toBe("1");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.referenceImages]).toBe("[11,12]");
  });

  it("不支持细节等级的模型：**不带** detailLevel 字段（线上那个控件整个隐藏了）", () => {
    const form = buildSixhomeImageSubmitForm({ ...baseInput(), modelKey: "gemini-3.1-flash", detailLevel: "high" });
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.modelKey]).toBe("gemini-3.1-flash");
    expect(SIXHOME_IMAGE_FORM_FIELDS.detailLevel in form).toBe(false);
  });

  it("档位越界时收窄到该模型线上真实支持的集合（不是照单全收）", () => {
    // Nano Banana 2 没有 2160p 以外的 720p，比例也不支持 21:9。
    const form = buildSixhomeImageSubmitForm({
      ...baseInput(),
      modelKey: "gemini-3.1-flash",
      quality: "720p",
      aspectRatio: "21:9",
    });
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.quality]).toBe("512p");
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.aspectRatio]).toBe("auto");
  });

  it("细节等级越界时回落到该模型的默认档（medium）", () => {
    const form = buildSixhomeImageSubmitForm({ ...baseInput(), modelKey: "gpt-image-2.5-sunburst", detailLevel: "low+ultra" });
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.detailLevel]).toBe("medium");
  });

  it("生成张数夹在 1-4（线上就是 4 档）", () => {
    expect(buildSixhomeImageSubmitForm({ ...baseInput(), imageCount: 0 })[SIXHOME_IMAGE_FORM_FIELDS.imageCount]).toBe("1");
    expect(buildSixhomeImageSubmitForm({ ...baseInput(), imageCount: 9 })[SIXHOME_IMAGE_FORM_FIELDS.imageCount]).toBe("4");
  });

  it("参考图 fileId 过滤掉无效值（0 / 负数 / NaN 不进表单）", () => {
    const form = buildSixhomeImageSubmitForm({ ...baseInput(), referenceFileIds: [7, 0, -3, Number.NaN] });
    expect(form[SIXHOME_IMAGE_FORM_FIELDS.referenceImages]).toBe("[7]");
  });
});

describe("parseSixhomeImageTaskUpload：线上 { code:200, data:{ fileId, previewUrl } }", () => {
  it("成功：取 fileId 与 previewUrl", () => {
    const parsed = parseSixhomeImageTaskUpload({ code: 200, data: { fileId: 9423, previewUrl: "https://x/y.png" } });
    expect(parsed.fileId).toBe(9423);
    expect(parsed.previewUrl).toBe("https://x/y.png");
  });

  it("失败：带上上游的人话原因", () => {
    expect(() => parseSixhomeImageTaskUpload({ code: 500, msg: "文件过大" })).toThrow(/文件过大/);
  });

  it("fileId 缺失/为 0 → 报错（不静默放过）", () => {
    expect(() => parseSixhomeImageTaskUpload({ code: 200, data: {} })).toThrow(/文件编号/);
    expect(() => parseSixhomeImageTaskUpload({ code: 200, data: { fileId: 0 } })).toThrow(/文件编号/);
  });
});

describe("parseSixhomeImageTaskList：线上生图卡（没有 data-task-id，任务号在 label 里）", () => {
  it("解析出任务号 / 状态 / 模型名 / 成品图 / 提示词 / 积分", () => {
    const cards = parseSixhomeImageTaskList(CARD_HTML);
    expect(cards).toHaveLength(1);
    const card = cards[0];
    expect(card.id).toBe("9422");
    expect(card.status).toBe("succeeded");
    expect(card.statusLabel).toBe("成功");
    expect(card.modelName).toBe("GPT Image 2.5 Sunburst");
    expect(card.imageUrls).toEqual([
      "https://shortplay-resource.oss-cn-beijing.aliyuncs.com/pixverse/buildimage/202610/31/9422_0_1793428907727.png",
    ]);
    expect(card.prompt).toContain("缺少一只龙角");
    expect(card.credits).toBe(40);
  });

  it("兼容平台任务ID和旧编号同页出现，区分模型、编号和排队状态", () => {
    const queued = CARD_HTML
      .replace('<span class="label label-default">#9422', '<span class="label label-default" title="平台任务ID">平台#9423')
      .replace('<span class="label label-success">成功', '<span class="label label-default">排队');
    const cards = parseSixhomeImageTaskList(queued + CARD_HTML);
    expect(cards.map(({ id, status, modelName }) => [id, status, modelName])).toEqual([
      ["9423", "queued", "GPT Image 2.5 Sunburst"], ["9422", "succeeded", "GPT Image 2.5 Sunburst"],
    ]);
  });

  it("没有卡的页面 → 空数组（不是抛错）", () => {
    expect(parseSixhomeImageTaskList("<html><body>没有任务</body></html>")).toEqual([]);
  });

  it("认状态文案而不是 CSS class（线上不同状态的 class 不稳定）", () => {
    const pending = CARD_HTML.replace('<span class="label label-success">成功</span>', '<span class="label label-warning">生成中</span>');
    expect(parseSixhomeImageTaskList(pending)[0].status).toBe("running");
    const queued = CARD_HTML.replace('<span class="label label-success">成功</span>', '<span class="label label-default">排队</span>');
    expect(parseSixhomeImageTaskList(queued)[0].status).toBe("queued");
    const failed = CARD_HTML.replace('<span class="label label-success">成功</span>', '<span class="label label-danger">失败</span>');
    expect(parseSixhomeImageTaskList(failed)[0].status).toBe("failed");
  });
});

describe("任务归属：提交前后比最大任务号（线上提交是 303 跳列表页）", () => {
  const cards = parseSixhomeImageTaskList(
    CARD_HTML.replace(/#9422/g, "#9422") +
      CARD_HTML.replace(/#9422/g, "#9390").replace(/#9422/g, "#9390"),
  );

  it("取列表里最大的任务号", () => {
    expect(maxSixhomeImageTaskId(cards)).toBe(9422);
  });

  it("挑出比提交前更大的那张（挑最大号）", () => {
    const fresh = pickFreshSixhomeImageTask(cards, 9300);
    expect(fresh?.id).toBe("9422");
  });

  it("没有更大的 → null（提交没建出任务）", () => {
    expect(pickFreshSixhomeImageTask(cards, 9999)).toBeNull();
  });
});

describe("并发提交按提示词认领新卡", () => {
  const PROMPT_A = "社区服务中心会议室，白天上午，无人物，真实摄影";
  const PROMPT_B = "临街快递代收点门面，下午，无人物，真实摄影";
  const cardOf = (id: string, prompt: string) =>
    parseSixhomeImageTaskList(
      CARD_HTML.replace(/#9422/g, `#${id}`).replace(/灰蓝色，缺少一只龙角，腹部经过缝补的旧小龙布偶。真实摄影/g, prompt),
    )[0];

  it("提示词对得上 → 认它（哪怕它不是最大 ID：这才是并发时的正解）", () => {
    const cards = [cardOf("9686", PROMPT_A), cardOf("9687", PROMPT_B)];
    const claimed = claimFreshSixhomeImageTask(cards, 9685, PROMPT_A);
    expect(claimed?.card.id).toBe("9686");
    expect(claimed?.strategy).toBe("prompt");
  });

  it("提示词对不上时继续等待自己的任务", () => {
    const cards = [cardOf("9686", PROMPT_A), cardOf("9687", PROMPT_B)];
    expect(pickFreshSixhomeImageTask(cards, 9685, "完全不相干的另一条提示词")).toBeNull();
  });
});

describe("catalog：8 个生图模型行 + 每模型两条 mapping", () => {
  it("模型行与线上一一对应（kind=image、档案 id、canonical 去重键）", () => {
    expect(SIXHOME_IMAGE_CATALOG_MODELS).toHaveLength(8);
    expect(SIXHOME_IMAGE_MODEL_KEYS).toEqual(SIXHOME_IMAGE_MODELS.map((m) => m.modelKey));
    for (const row of SIXHOME_IMAGE_CATALOG_MODELS) {
      expect(row.kind).toBe("image");
      expect(row.archetypeId).toBe("sixhome-image");
      // 不与其他家的同名模型合并成「N 家」——否则选了模型会发到别家。
      expect(row.canonicalModelId).toBe(`sixhome/${row.modelKey}`);
    }
  });

  it("每个模型两条 mapping（文生图 + 图生图），modelKey 精确路由", () => {
    expect(SIXHOME_IMAGE_MAPPINGS).toHaveLength(16);
    for (const model of SIXHOME_IMAGE_MODELS) {
      const rows = SIXHOME_IMAGE_MAPPINGS.filter((m) => m.modelKey === model.modelKey);
      expect(rows.map((m) => m.taskKind).sort()).toEqual(["image_edit", "text_to_image"]);
      for (const row of rows) {
        expect(row.vendorKey).toBe("sixhome");
        expect(row.enabled).toBe(true);
        expect(row.create.process?.parser).toBe("sixhome-image");
        expect(row.query?.process?.parser).toBe("sixhome-image");
      }
    }
  });

  it("paramMap 消费档案声明的每个 canonical 参数（铁律：不被静默丢弃）", () => {
    expect(consumedCanonicalKeys(SIXHOME_IMAGE_PARAM_MAP).sort()).toEqual(
      ["aspect_ratio", "count", "detail_level", "resolution"].sort(),
    );
  });

  it("wire 参数表与契约同源（quality←resolution / aspectRatio←aspect_ratio …）", () => {
    expect(SIXHOME_IMAGE_WIRE_PARAM_SOURCE).toEqual({
      quality: "resolution",
      aspectRatio: "aspect_ratio",
      detailLevel: "detail_level",
      imageCount: "count",
    });
    // wire 键优先，回落 canonical 键。
    expect(readSixhomeImageWireParam({ quality: "1080p" }, "quality")).toBe("1080p");
    expect(readSixhomeImageWireParam({ resolution: "2160p" }, "quality")).toBe("2160p");
  });
});

describe("契约常量：与线上一致", () => {
  it("端点就是官网那几个路径（别写错 Task 家族）", () => {
    expect(SIXHOME_IMAGE_ENDPOINTS.createPage).toBe("/createimageTask/addorupdate");
    expect(SIXHOME_IMAGE_ENDPOINTS.submit).toBe("/createimageTask/save");
    expect(SIXHOME_IMAGE_ENDPOINTS.uploadImage).toBe("/createimageTask/upload");
    expect(SIXHOME_IMAGE_ENDPOINTS.taskList).toBe("/createimageTask/list");
  });

  it("参考图 4 张、上传闸门 20MB（线上客户端硬拦口径）", () => {
    expect(SIXHOME_IMAGE_REFERENCE_MAX).toBe(4);
    expect(SIXHOME_IMAGE_FILE_MAX_BYTES).toBe(20 * 1024 * 1024);
  });

  it("默认模型 = 线上 isDefault 那一档", () => {
    expect(SIXHOME_IMAGE_DEFAULT_MODEL_KEY).toBe("gpt-image-2.0");
    expect(sixhomeImageModelByKey(SIXHOME_IMAGE_DEFAULT_MODEL_KEY).name).toBe("GPT Image 2");
    // 认不出的 key 回落到默认档（与通道层兜底一致）。
    expect(sixhomeImageModelByKey("不存在的模型").modelKey).toBe("gpt-image-2.0");
  });
});
