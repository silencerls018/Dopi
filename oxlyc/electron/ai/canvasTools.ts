import { tool } from "ai";
import { z } from "zod";

/**
 * Zod schemas for the generation canvas tools the LLM is allowed to call.
 *
 * The schemas mirror the existing `GenerationCanvasNode` shape (see
 * `src/workbench/generationCanvas/model/...`). They intentionally use a
 * `clientId` (LLM-supplied) instead of the real node id so the model can
 * reference nodes it just proposed before the user has confirmed creation.
 *
 * The Vercel AI SDK `tool({ ... })` helper only requires `description` +
 * `parameters` for the LLM-side schema. We deliberately omit `execute` here:
 * actual mutation happens in the renderer once the user confirms, so the main
 * process emits the tool-call to the UI and feeds the user's decision back to
 * the model as the tool result.
 */

export const canvasNodeKindSchema = z.enum([
  "text",
  "character",
  "scene",
  "image",
  "keyframe",
  "video",
  "shot",
  "output",
  "panorama",
]);

export const plannedNodeSchema = z.object({
  clientId: z.string().min(1),
  kind: canvasNodeKindSchema,
  title: z.string().min(1),
  // ⑤ 结构化骨架（唯一真相源；系统提示/skill 只放指向这里的指针，不重写，避免三处漂移）。
  // 文本须稳定、不含动态值（进 tools 块前缀，一次性 byte 变更后命中缓存）。
  prompt: z
    .string()
    .describe(
      "High-quality generation prompt, in the SAME language as the user (Chinese user → Chinese prompt). Write it as a STRUCTURED skeleton, not a run-on sentence:\n" +
        "- character/scene reference card: stable appearance/environment description + unified style keywords (neutral full-body pose for a character, empty wide establishing shot for a scene; no plot action).\n" +
        "- image / keyframe shot: scene·time·light → subject·action·expression → shot language (wide / close-up / low-angle…) → style keywords.\n" +
        "- video shot: camera move (push / pull / pan / track…) → on-screen action progression → rhythm & duration feel; do NOT restate the static keyframe description.\n" +
        "Keep the same subject's appearance description consistent across shots.",
    ),
  // 可省略：批量布局由渲染层 derive 成紧凑网格（applyCanvasToolCall.gridPosition），
  // 不再信任 LLM 手写的像素坐标（硬编码单行会溢出视口）。
  position: z
    .object({
      x: z.number(),
      y: z.number(),
    })
    .optional(),
  // bug①：agent 为节点建议模型 + 模式 + 标量参数（比例/清晰度…），用户在计划卡可改可确认。
  // modelKey/modeId 必须取自系统提示词给出的「可用模型清单」；params 是宽松键值（schema 不按
  // 单个模型严格——一次 batch 可含多模型），合法性在写入时按档案逐字段校验（单字段，跨字段留二期）。
  modelKey: z.string().optional(),
  modeId: z.string().optional(),
  params: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export const plannedEdgeSchema = z.object({
  sourceClientId: z.string().min(1),
  targetClientId: z.string().min(1),
  // T1 轨迹语义：边的参考槽语义。character_ref=角色定妆参考、style_ref=场景/风格参考、
  // composition_ref=构图参考、first_frame=源图像作为目标视频首帧（源为视频节点时＝
  // 用源视频尾帧接力，须用户在计划卡单独勾选）、last_frame=尾帧约束、reference=通用参考。
  mode: z
    .enum(["reference", "first_frame", "last_frame", "style_ref", "character_ref", "composition_ref"])
    .optional()
    .describe(
      "Reference-slot semantics: character_ref (cast sheet feeds keyframe), style_ref (scene/style feeds keyframe), composition_ref, first_frame (keyframe image feeds the video's first frame; when the source is a VIDEO node this means last-frame relay and must be opted-in by the user), last_frame, reference (generic). Omit for a generic reference edge. Only connect a reference the TARGET model actually supports — see each model's per-mode reference slots in the available-models list; text/shot/output nodes cannot be a reference source. Unsupported edges are skipped and reported back in skippedEdges.",
    ),
});

// ── 分镜方案 schema（propose_storyboard_plan 的参数；镜像渲染层 StoryboardPlan，
// electron/renderer 进程隔离故两处各一份，与 plannedNodeSchema 同例）。──
const storyboardAnchorSchema = z.object({
  id: z.string().min(1).describe("Stable id; used as the clientId when the plan lands on the canvas (e.g. 'anchor-1')."),
  kind: z.enum(["character", "scene", "prop", "style"]),
  name: z.string().describe("Display name & shot-reference key ('林夏' / '天台' / '红书包' / '全片风格')."),
  description: z
    .string()
    .describe(
      "Standard description. Visual anchor (carrier=visual) → reference-card / cast-sheet prompt (stable appearance/environment, neutral). Text anchor (carrier=text) → folded into the prompt of every shot that references it.",
    ),
  carrier: z
    .enum(["visual", "text"])
    .describe(
      "visual = generate a reference image and hang it on the shot's reference slot (faces / specific scenes / props that prompt words can't pin down). text = describe in words only, folded into shot prompts (tone / brand color / wardrobe words). character/scene/prop default visual; style defaults text.",
    ),
  scope: z.enum(["all", "selective"]).optional().describe("all = every shot (style/brand); selective = only named shots."),
})

const storyboardShotSchema = z.object({
  index: z.number().int().describe("1-based shot number in script order."),
  shotKind: z
    .enum(["image", "video"])
    .optional()
    .describe(
      "Shot kind: 'image' = still image-storyboard frame (image-to-image, no duration, no camera move / transition / dialogue), 'video' = video shot (has duration + camera motion). Match ALL shots to the storyboard mode requested by the user; default to 'image' unless the user explicitly wants video.",
    ),
  durationSec: z.number().describe("Shot duration in seconds (video shots only; for image shots emit 0). Clamped to the chosen model's max when it lands."),
  anchorIds: z.array(z.string()).describe("Which anchors this shot uses (by anchor.id) → visual anchors become reference edges, text anchors fold into the prompt."),
  prompt: z.string().describe("Directly-generatable prompt: camera move + action progression; do NOT restate the anchors' static descriptions."),
  // P0-9:让 AI 一并产出每镜的模型/模式/参数(含负面词)。取值必须来自用户消息里的「可用模型」清单,
  // 不要编不存在的 modelKey/参数名;不确定就留空,落画布时系统用默认视频模型兜底。
  modelKey: z.string().optional().describe("Video model key for this shot, chosen from the 「可用模型」 list in the user message. Omit to use the default video model."),
  modeId: z.string().optional().describe("Model mode/variant id (paired with modelKey), from the same list. Omit to use the model's default mode."),
  params: z.record(z.unknown()).optional().describe("Per-shot generation params keyed exactly as the chosen model exposes them in the 「可用模型」 list (e.g. aspect_ratio, resolution, and negative_prompt where the model supports it). Only use param keys that model actually lists; omit unknowns."),
  keyframe: z
    .object({
      enabled: z.boolean().optional().describe("Set true only for 图片+视频 mode: create a first-frame image before the video."),
      prompt: z.string().optional().describe("Static first-frame image prompt: composition, shot size, light, character pose/expression, environment. No camera movement, action progression, dialogue, subtitles, or sound."),
      modelKey: z.string().optional().describe("Image model key for the first-frame image, chosen from the available image models. Omit to use the default image model."),
      modeId: z.string().optional().describe("Image model mode id for the first-frame image. Prefer an image_ref/edit mode when this shot references visual anchors."),
      params: z.record(z.unknown()).optional().describe("First-frame image params, using only keys supported by the chosen image model/mode."),
    })
    .optional()
    .describe("Optional first-frame plan. In 图片+视频 mode keep this as part of the same logical shot instead of emitting a separate image shot."),
})

function parseJsonArrayString(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return value;
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
}

export const storyboardPlanParamsSchema = z.object({
  title: z.string().describe("Short plan title in the user's language."),
  anchors: z.array(storyboardAnchorSchema).max(24),
  shots: z.preprocess(parseJsonArrayString, z.array(storyboardShotSchema).min(1).max(24)),
})

// ── 站位参考 schema（create_staging_reference 的参数；镜像渲染层 stagingBuilder 的 StagingSpec，
// 进程隔离故两处各一份，与 storyboardPlan 同例。pose 枚举=已校准的预设 id）。──
export const stagingReferenceParamsSchema = z.object({
  shotClientId: z
    .string()
    .optional()
    .describe(
      "clientId or real node id of the shot's KEYFRAME IMAGE node. Required for customBlocking; a replacement provider may support standalone rendering requests.",
    ),
  characters: z
    .array(
      z.object({
        name: z.string().optional().describe("Character label, e.g. '林夏' / '角色A'."),
        pose: z
          .enum([
            "standing", "t-pose", "walk", "run", "sit", "squat", "crouch",
            "single-knee", "double-knee", "hands-on-hips", "point", "wave", "cheer",
          ])
          .optional()
          .describe("Body pose preset (default standing). squat=deep squat, crouch=upright half-crouch, single-knee=proposal kneel, hands-on-hips, point, wave, cheer=arms up."),
        facing: z
          .enum(["toward", "away", "camera", "left", "right"])
          .optional()
          .describe("Facing direction. toward = face the partner / circle center."),
      }),
    )
    .max(6)
    .optional()
    .describe("Structured character request retained for a replacement 3D provider. The legacy renderer is unavailable. Omit characters when using customBlocking."),
  layout: z
    .enum(["solo", "facing", "side-by-side", "line", "behind", "circle"])
    .optional()
    .describe("Spatial arrangement. side-by-side = shoulder-to-shoulder in a row (并排/一排/一字排开, e.g. a lineup or saluting row); line = a single-file queue front-to-back (纵队/列队前后排); facing = two face each other (对峙/对坐/对话); behind = one in front of another (一前一后/跟踪); circle = around a center (围绕/环绕)."),
  camera: z
    .object({
      angle: z.enum(["front", "three-quarter", "side", "back"]).optional(),
      height: z.enum(["eye", "low", "high", "overhead"]).optional().describe("low = low-angle look up; high = high-angle look down; overhead = top-down."),
      shot: z.enum(["wide", "medium", "close"]).optional(),
    })
    .optional(),
  environment: z.enum(["studio", "day", "night"]).optional(),
  crowd: z
    .object({ rows: z.number().int(), columns: z.number().int() })
    .optional()
    .describe("Optional background crowd grid behind the main characters."),
  // 灰模布景（走 UI 同一套 builder）：整套场景模板 + 单件语义道具，给参考图一个可读的环境/尺度背景。
  sceneTemplate: z
    .enum(["street", "room"])
    .optional()
    .describe("Optional gray-model backdrop laid under the characters: street = city street (road/lane-lines/sidewalk/buildings/trees/streetlamps/cars), room = interior (three walls/bed/table/sofa/ceiling light). Use when the shot needs a legible environment + scale reference. Set environment=day for street (sky) if you want it lit."),
  props: z
    .array(
      z.object({
        kind: z.enum(["car", "building", "tree", "streetlamp", "wall", "suv", "bus", "bicycle", "scooter", "sofa", "diningTable", "fridge", "washingMachine", "trashBins", "atm", "backpack"]),
        position: z.array(z.number()).length(2).optional().describe("[x, z] ground position in meters. Character(s) are at origin; omit to auto-spread props to the character's right."),
        rotationY: z.number().optional().describe("Yaw in degrees."),
        scale: z.number().optional().describe("Uniform scale (0.1–10, default 1)."),
      }),
    )
    .max(12)
    .optional()
    .describe("Optional individual gray-model props (a car beside the character, a tree behind, etc.). Prefer sceneTemplate for a full backdrop; use props for a few specific placed objects."),
  // 词表外逃生口（站位）：词表(layout/pose/facing…)是精确首选，但站位/构图意图不在词表里时
  // 不要硬塞最近的词——填自由文本，执行器不渲站位图、把它当 composition 指令追加进关键帧图 prompt。
  customBlocking: z
    .string()
    .optional()
    .describe(
      "Blocking/composition instruction appended to the shot's KEYFRAME IMAGE prompt. Use film/composition terms, provide shotClientId and omit characters. This text-only operation works without a 3D provider and does not render a reference image.",
    ),
});

// ── 运镜参考 schema（create_camera_move 的参数；镜像渲染层 cameraMoveBuilder 的 CameraMoveSpec，
// 进程隔离故两处各一份，与 staging 同例。move/speed/shot 枚举=S1 cameraMoveVocab 词表）。──
export const cameraMoveParamsSchema = z.object({
  shotClientId: z
    .string()
    .describe(
      "clientId or real node id of the shot's VIDEO node. customMove appends its instruction to this node's prompt.",
    ),
  move: z
    .enum([
      "orbit_left", "orbit_right", "push_in", "pull_out", "crane_up", "crane_down",
      "track_left", "track_right", "arc_left", "arc_right",
      "zoom_in", "zoom_out", "dolly_zoom",
    ])
    .optional()
    .describe(
      "The single dominant camera move for this shot. orbit_left/right = camera circles the subject (~300°); push_in/pull_out = dolly toward/away; crane_up/down = boom up/down; track_left/right = lateral tracking; arc_left/right = short arc (~90°); zoom_in/zoom_out = lens zoom with the camera static (FOV ramp); dolly_zoom = Hitchcock/vertigo effect (camera pulls back while zooming in, subject size constant, background stretches away). " +
        "Structured rendering requires a replacement 3D provider; the legacy renderer is unavailable. Without a provider, omit move and use customMove instead.",
    ),
  // 词表外逃生口（运镜）：enum 是精确首选(确定性渲 3D 参考)，但意图不在 enum 里时
  // 不要硬塞最近的词——填自由文本，执行器不渲小片、把它当运镜指令追加进目标视频 prompt。
  customMove: z
    .string()
    .optional()
    .describe(
      "Camera-motion instruction appended to the shot's VIDEO prompt. Use film terms and omit move. This text-only operation works without a 3D provider and does not render a reference clip.",
    ),
  speed: z
    .enum(["slow", "medium", "fast"])
    .optional()
    .describe("Move speed → clip duration (slow≈8s, medium≈5s, fast≈3s). Default medium."),
  shot: z
    .enum(["wide", "medium", "close"])
    .optional()
    .describe("Framing of the move (wide / medium / close). Default medium."),
  subjectPose: z
    .enum([
      "standing", "t-pose", "walk", "run", "sit", "squat", "crouch",
      "single-knee", "double-knee", "hands-on-hips", "point", "wave", "cheer",
    ])
    .optional()
    .describe("Optional body-pose preset id for the subject mannequin the camera moves around (e.g. standing / sit / walk). Default standing."),
  // 灰模布景（走站位/UI 同一套 builder）：让运镜小片的参考里带上环境/尺度背景。相机仍绕主体运镜。
  sceneTemplate: z
    .enum(["street", "room"])
    .optional()
    .describe("Optional gray-model backdrop under the subject: street (road/buildings/trees/cars) or room (walls/furniture). Use when the camera move should read as happening in an environment (e.g. 'push in on a person standing on a street'). The camera still orbits/pushes the subject at origin."),
  props: z
    .array(
      z.object({
        kind: z.enum(["car", "building", "tree", "streetlamp", "wall", "suv", "bus", "bicycle", "scooter", "sofa", "diningTable", "fridge", "washingMachine", "trashBins", "atm", "backpack"]),
        position: z.array(z.number()).length(2).optional().describe("[x, z] ground position in meters. Subject is at origin; omit to auto-spread props to its right."),
        rotationY: z.number().optional().describe("Yaw in degrees."),
        scale: z.number().optional().describe("Uniform scale (0.1–10, default 1)."),
      }),
    )
    .max(12)
    .optional()
    .describe("Optional individual gray-model props placed in the move's scene (a car beside the subject, a tree behind). Prefer sceneTemplate for a full backdrop."),
});

export const canvasToolNames = [
  "read_canvas_state",
  "propose_storyboard_plan",
  "create_canvas_nodes",
  "connect_canvas_edges",
  "set_node_prompt",
  "delete_canvas_nodes",
  "run_generation_batch",
  "tidy_canvas",
  "create_staging_reference",
  "create_camera_move",
] as const;
export type CanvasToolName = (typeof canvasToolNames)[number];

export const canvasTools = {
  read_canvas_state: tool({
    description:
      "Read the current generation canvas: returns all nodes (id, kind, title, prompt, position) and all edges (source, target). Use this first when you need to know what is already on the canvas before planning new work.",
    parameters: z.object({}),
  }),
  // 分镜方案规划专用:产出结构化方案对象,落创作区给用户审/改(不碰画布、不花钱),用户确认后才落画布。
  propose_storyboard_plan: tool({
    description:
      "Produce a STRUCTURED storyboard plan (cross-shot anchors + shots) for the user to review and edit in the creation area BEFORE anything is created on the canvas. Does NOT touch the canvas and costs nothing — planning is free and editable; the user confirms later to land it. Use this (not create_canvas_nodes) when planning a story into a consistent multi-shot video. Emit exactly ONE call with the whole plan.",
    parameters: storyboardPlanParamsSchema,
  }),
  create_canvas_nodes: tool({
    description:
      "Propose a batch of new canvas nodes AND the reference edges between them, in this ONE call. Nodes are NOT auto-executed; they appear on the canvas as idle/draft and the user manually clicks generate. Always include the plan's edges via the `edges` field — never split them into a separate connect_canvas_edges call (the user approves the whole plan once).",
    parameters: z.object({
      summary: z
        .string()
        .describe("One-sentence summary of the plan, shown to the user before confirmation."),
      nodes: z.array(plannedNodeSchema).min(1).max(24),
      edges: z
        .array(plannedEdgeSchema)
        .max(48)
        .optional()
        .describe(
          "Reference edges between this plan's nodes (use their clientId) and/or existing real node ids. Submit together with nodes in this same call.",
        ),
    }),
  }),
  connect_canvas_edges: tool({
    description:
      "Connect EXISTING canvas nodes with reference edges (source feeds context into target). Only for follow-up edits to nodes already on the canvas — when proposing new nodes, put their edges in create_canvas_nodes instead.",
    parameters: z.object({
      edges: z.array(plannedEdgeSchema).min(1).max(48),
    }),
  }),
  set_node_prompt: tool({
    description:
      "Rewrite the prompt of a single existing node. Use this in refine/polish flows. Do not use to create new nodes.",
    parameters: z.object({
      nodeId: z.string().min(1),
      prompt: z.string().min(1),
    }),
  }),
  delete_canvas_nodes: tool({
    description:
      "Delete one or more existing canvas nodes by id. Always destructive — the user must confirm.",
    parameters: z.object({
      nodeIds: z.array(z.string().min(1)).min(1).max(24),
    }),
  }),
  // S6b 受理语义:确认前零网络调用零扣费;批准 = 受理并启动,返回受理回执,
  // 生成进度走画布 run 域事件给用户看,不回喂 LLM(长生成不阻塞对话回合)。
  run_generation_batch: tool({
    description:
      "Start real generation for a batch of existing canvas nodes (costs credits — the user must confirm). Provide real node ids from read_canvas_state, or clientIds from this turn's create_canvas_nodes. Nodes are scheduled in dependency waves (references generate first). Returns an acceptance receipt; generation progress is shown to the user on the canvas, not returned to you.",
    parameters: z.object({
      nodeIds: z.array(z.string().min(1)).min(1).max(24),
    }),
  }),
  // 一键整理画布：支持素材盘点(type)与引用流程(flow)两种布局。零扣费、非破坏、⌘Z 可撤销。
  tidy_canvas: tool({
    description:
      "Tidy one canvas category using one of two deterministic layouts. mode='type' groups images, video, audio, and text; images are further grouped as characters, scenes, props, and shots, while generated video is ordered by creation time. mode='flow' (default) places source/reference assets on the left and downstream/final results to the right while reducing edge crossings. Non-destructive, costs nothing, and can be undone with ⌘Z. Omit categoryId to tidy the category currently being viewed.",
    parameters: z.object({
      categoryId: z
        .string()
        .optional()
        .describe("Optional canvas category id to tidy. Omit to tidy the category the user is currently viewing."),
      mode: z
        .enum(["type", "flow"])
        .optional()
        .describe("Layout mode: 'type' groups media by type; 'flow' lays out references to results left-to-right. Defaults to 'flow'."),
    }),
  }),
  // Request schema is retained for replacement providers; customBlocking remains a text operation.
  create_staging_reference: tool({
    description:
      "Append a character-blocking instruction to a shot keyframe IMAGE prompt. Set shotClientId to the image node, use customBlocking and omit characters. The legacy 3D renderer has been removed: characters/layout/camera rendering requests require a separately registered replacement provider and otherwise fail without creating nodes. Do not promise a generated staging image.",
    parameters: stagingReferenceParamsSchema,
  }),
  // Request schema is retained for replacement providers; customMove remains a text operation.
  create_camera_move: tool({
    description:
      "Append a camera-motion instruction to a shot VIDEO prompt. Set shotClientId to the video node, use customMove and omit move. Use only for intended camera motion, not static shots. The legacy 3D renderer has been removed: enum-based move rendering requests require a separately registered replacement provider and otherwise fail without creating nodes. Do not promise a rendered reference clip.",
    parameters: cameraMoveParamsSchema,
  }),
} as const;

export type CanvasTools = typeof canvasTools;

export type PlannedNode = z.infer<typeof plannedNodeSchema>;
export type PlannedEdge = z.infer<typeof plannedEdgeSchema>;
