// 进程型 transport 执行器（P4 声明驱动）：当 mapping 的 op 声明了 `process`（本地 CLI 二进制，
// 如即梦官方 dreamina）时，runtime.executeProfileOperation 顶部分流到这里——而不是发 HTTP。
// 职责：渲染参数（与 HTTP body 同一套 renderTemplateValue）→ spawn → 用 op.process.parser 选的解码器把
// stdout 归一成「类 HTTP 响应」对象 → 喂回现有 buildProfileTaskResult/statusMapping（状态机/缓存/资产落盘零改）。
//
// writeAsset 由 runtime 注入（避免 processOperation ↔ runtime 循环依赖）；本地下载文件经它导入项目素材。

import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HttpOperation } from "./types";
import { runDreaminaCli, resolveDreaminaBin } from "./dreaminaCli";
import { normalizeDreaminaOutput, buildMultiframeArgs, splitTransitionLines, describeDreaminaFailure } from "./dreaminaCodec";
import { renderTemplateValue } from "../ai/requestPipeline";
import { contentTypeFromPath } from "../assets/assetPaths";
import { materializeInputFiles } from "./dreaminaInputFiles";
import type { JsonRecord } from "../jsonUtils";
import { queryCodexImageOperation, startCodexImageOperation } from "./codexCli";
import { startLibtvOperation } from "./libtvCli";
import { queryLibtvOperation } from "./libtvTaskResult";
import { startUpdreamOperation, queryUpdreamOperation } from './updreamJobs';
import { startOiioiiOperation, queryOiioiiOperation } from './oiioiiJobs';
import { startMediaCliOperation, queryMediaCliOperation } from './mediaCliJobs';
import { isMediaCliProvider } from './mediaCliContract';
import { isCreativeProvider } from './creativeMediaContract';
import { startCreativeOperation, queryCreativeOperation } from './creativeMediaJobs';
import { startSixhomeOperation, querySixhomeOperation } from './sixhomeJobs';
import { startSixhomeBrowserOperation } from './sixhomeBrowser';
import { startSixhomeImageOperation, querySixhomeImageOperation } from './sixhomeImageJobs';
import { readSixhomeConnectionMode } from './sixhomeSession';
import { startNativeMediaOperation, queryNativeMediaOperation } from '../ai/nativeMedia/jobs';
import { isNativeMediaVendor, type NativeMediaKind, type NativeMediaProvider } from '../ai/nativeMedia/contract';

/** runtime 注入的写资产原语（写本地字节进项目素材，返回含 data.url 的记录）。 */
export type WriteAsset = (projectId: string, bytes: Buffer, fileName: string, contentType: string, meta: JsonRecord) => unknown;

export type ProcessOperationInput = {
  process: NonNullable<HttpOperation["process"]>;
  /** 与 HTTP body 同源的模板 context（{{request.prompt}}/{{request.params.X}}/{{providerMeta.task_id}}）。 */
  context: JsonRecord;
  /** 项目 id：用于把 `--download_dir` 下载到的本地结果导入素材；空则仅取远端 URL。 */
  projectId: string;
  writeAsset: WriteAsset;
  timeoutMs?: number;
};

/** 归一后的「类 HTTP 响应」形状。response_mapping/statusMapping 据此读取（见 dreaminaVideos.ts）。 */
export type ProcessResponse = {
  submit_id: string;
  gen_status: string;
  fail_reason: string;
  queue_info: unknown;
  /** 结果媒体：远端 http(s) URL + 本地下载文件导入后的 oxlyc-local:// URL。 */
  video_url: string[];
  _stdout: string;
  _stderr: string;
};

export async function executeProcessOperation(input: ProcessOperationInput): Promise<{ response: unknown; request: unknown }> {
  // 6home：两套实现由用户选（连接方式存本地）。两套共用同一持久分区与同一套列表页解析器。
  if (input.process.parser === 'sixhome') {
    if (input.process.args[0] === 'query') return querySixhomeOperation(input);
    return readSixhomeConnectionMode() === 'browser'
      ? startSixhomeBrowserOperation(input)
      : startSixhomeOperation(input);
  }
  // 6home 生图：与视频**分开**的一条链路（不同端点 / 不同表单 / 不同列表页）。
  // 只有纯 HTTP 一种实现——浏览器驱动那条路是给视频写的，生图另起一套不值得（生图表单极简）。
  if (input.process.parser === 'sixhome-image') {
    if (input.process.args[0] === 'query') return querySixhomeImageOperation(input);
    return startSixhomeImageOperation(input);
  }
  if (input.process.parser === 'creative-media') {
    const provider = input.process.args[1];
    if (!isCreativeProvider(provider)) throw new Error('未知创作服务。');
    return input.process.args[0] === 'query' ? queryCreativeOperation(provider, input) : startCreativeOperation(provider, input);
  }
  if (input.process.parser === 'media-cli') {
    const provider = input.process.args[1];
    if (!isMediaCliProvider(provider)) throw new Error('未知媒体服务。');
    return input.process.args[0] === 'query' ? queryMediaCliOperation(provider, input) : startMediaCliOperation(provider, input);
  }
  if (input.process.parser === 'updream-cli') return input.process.args[0] === 'query' ? queryUpdreamOperation(input) : startUpdreamOperation(input);
  if (input.process.parser === 'oiioii-cli') return input.process.args[0] === 'query' ? queryOiioiiOperation(input) : startOiioiiOperation(input);
  if (input.process.parser === 'tapnow-mcp') {
    const { executeTapnowOperation } = await import('./tapnowJobs');
    return executeTapnowOperation(input);
  }
  if (input.process.parser === 'native-media') {
    const [action, provider, kind] = input.process.args;
    if (!isNativeMediaVendor(`${provider}-native-${kind}`) || !['create', 'query_result'].includes(action)) throw new Error('原生媒体映射无效');
    return action === 'query_result'
      ? queryNativeMediaOperation(input, provider as NativeMediaProvider, kind as NativeMediaKind)
      : startNativeMediaOperation(input, provider as NativeMediaProvider, kind as NativeMediaKind);
  }
  if (input.process.parser === "codex-cli-image") {
    const request = (input.context.request as JsonRecord) ?? {};
    const params = (request.params as JsonRecord) ?? {};
    const providerMeta = (input.context.providerMeta as JsonRecord) ?? {};
    const prompt = String(request.prompt ?? "");
    if (input.process.args[0] === "query_result") {
      return queryCodexImageOperation({
        taskId: String(providerMeta.task_id ?? providerMeta.query_id ?? ""),
        projectId: input.projectId,
        writeAsset: input.writeAsset,
      });
    }
    return startCodexImageOperation({
      prompt,
      referenceImages: params.reference_images,
      params,
      projectId: input.projectId,
      writeAsset: input.writeAsset,
    });
  }

  // LibTV（Live TV 无线画布）：同 codex 一样是「自带命令构建」的 CLI，提前 return。
  // 命令在 startLibtvOperation 内拼（含 modelName + prompt + 时间戳节点名 + -t nodeType + -s 参数）。
  if (input.process.parser === "libtv-cli") {
    if (input.process.args[0] === 'query') {
      const meta = input.context.providerMeta as JsonRecord | undefined;
      return queryLibtvOperation(input.projectId, String(meta?.task_id || meta?.query_id || ''));
    }
    const request = (input.context.request as JsonRecord) ?? {};
    const modelCtx = (input.context.model as JsonRecord) ?? {};
    const meta = (modelCtx.meta as JsonRecord | undefined) ?? {};
    // libtv `-s model=` 只收模型**名字**（modelName，如 "Lib Image"），不收 modelKey。
    // modelName 由 seed 存在 meta.modelName（electron/catalog/libtv.ts），这里优先取它，兜底回落。
    const modelName = String(meta.modelName ?? modelCtx.modelName ?? modelCtx.modelKey ?? "");
    // nodeType 决定 libtv `-t image|video`：从 model.kind 派生（libtv 种子 image/video 模型 kind 明确）。
    const nodeType: "image" | "video" = String(modelCtx.kind ?? "image") === "video" ? "video" : "image";
    // LibTV 除标量设置外还需要参考素材数组；完整交给适配层按 schema/modeType 组装。
    const rawParams = (request.params as JsonRecord | undefined) ?? {};
    return startLibtvOperation({
      prompt: String(request.prompt ?? ""),
      modelName,
      nodeType,
      params: rawParams,
      projectId: input.projectId,
      writeAsset: input.writeAsset,
    });
  }

  const bin = resolveDreaminaBin();
  if (!bin) {
    throw new Error("未找到即梦 CLI（dreamina）。请在「模型设置 · 即梦会员」卡里一键安装。");
  }

  // 输入文件吞入：把槽给的资产 URL 物化成本地路径写回 params[expose]（spawn 后清理 temp）。
  const tempInputs: string[] = [];
  let inputDir = "";
  if (input.process.fileParams?.length) {
    inputDir = mkdtempSync(path.join(os.tmpdir(), "oxlyc-dreamina-in-"));
    const reqParams = (((input.context.request as JsonRecord)?.params) ?? {}) as Record<string, unknown>;
    tempInputs.push(...(await materializeInputFiles(reqParams, input.process.fileParams, input.projectId, inputDir)));
  }

  // 多帧：args 按图数变形（模板表达不了），分派给纯函数构建器（读已物化的图路径数组 + 主提示 + 过渡行）。
  let args: string[];
  if (input.process.build === "multiframe") {
    const reqParams = (((input.context.request as JsonRecord)?.params) ?? {}) as Record<string, unknown>;
    const imagePaths = Array.isArray(reqParams.mf_image_paths) ? (reqParams.mf_image_paths as unknown[]).map(String) : [];
    const prompt = String((input.context.request as JsonRecord)?.prompt ?? "");
    // 过渡描述用节点提示词（本就是多行 textarea）：2 图用整段当主提示；3+ 图按行拆，每行一句相邻图过渡。
    args = buildMultiframeArgs({ imagePaths, prompt, transitionLines: splitTransitionLines(prompt), duration: reqParams.duration });
  } else {
    // 渲染参数（与 HTTP body 同一套 renderTemplateValue）；空值参数（`--flag=`）丢弃 → dreamina 回落该项默认。
    // 数组结果（repeat-flag 模式：`["--image=/a","--image=/b"]`）展开成多参数。
    args = [];
    for (const tpl of input.process.args) {
      const rendered = renderTemplateValue(tpl, input.context);
      const items = Array.isArray(rendered) ? rendered : [rendered];
      for (const item of items) {
        const s = String(item ?? "");
        if (s && !/=$/.test(s)) args.push(s);
      }
    }
  }

  let downloadDir = "";
  // `--download_dir` 只有 query_result 子命令支持（实查 CLI：text2image/text2video/image2video… 全部 unknown flag）。
  // 提交子命令此刻也无结果可下，语义上本就不该带它。结构性兜底：即便某 op 误标 appendDownloadDir，
  // 也只在真正取结果的子命令上追加，杜绝「提交即 unknown flag 秒挂」这类复发（根因 P2，非逐 op 修症状）。
  if (input.process.appendDownloadDir && args[0] === "query_result") {
    downloadDir = mkdtempSync(path.join(os.tmpdir(), "oxlyc-dreamina-"));
    args.push(`--download_dir=${downloadDir}`);
  }

  try {
    const ran = await runDreaminaCli(args, { timeoutMs: input.timeoutMs ?? 300_000, bin });
    const normalized = normalizeDreaminaOutput(ran.stdout, ran.stderr);

    // 「三无」（submit_id / gen_status / 结果媒体全解析不到）= 这次调用没产生任何可用信息 = 真·调用失败，
    // **不看退出码**。实测（2026-07-06）现役 CLI 会 exit=0 只吐一行错误文本——登录态失效
    // （authsdk: refresh failed）、首用合规拦截（AigcComplianceConfirmationRequired）等；旧判定只拦
    // exit≠0，这类被 taskStatusFromResponse 兜成 queued → 节点「仍在生成」空转到 20 分钟硬超时
    // （群用户报「扣了积分一直生成不出来」的 oxlyc 侧根因）。describeDreaminaFailure 按输出签名给
    // 人话指引（会员/首用授权/登录态/网络），其余原话透传。非会员静默失败（exit=1、输出全空）同样
    // 落在这里（旧 case 的超集）。
    const hasAnySignal = Boolean(
      normalized.submitId || normalized.genStatus || normalized.remoteUrls.length || normalized.localPaths.length,
    );
    if (!hasAnySignal) {
      throw new Error(describeDreaminaFailure(ran.code, ran.stdout, ran.stderr));
    }

    // 本地下载文件导入项目素材 → oxlyc-local://；远端 URL 直接交给现有 buildProfileTaskResult 下载。
    const localUrls: string[] = [];
    if (input.projectId) {
      for (const p of normalized.localPaths) {
        if (!existsSync(p)) continue;
        try {
          const written = input.writeAsset(input.projectId, readFileSync(p), path.basename(p), contentTypeFromPath(p), { kind: "generated" }) as { data?: { url?: string } };
          const url = String(written.data?.url || "");
          if (url && !localUrls.includes(url)) localUrls.push(url);
        } catch {
          /* 单个文件导入失败不阻断其余结果 */
        }
      }
    }

    const response: ProcessResponse = {
      submit_id: normalized.submitId,
      gen_status: normalized.genStatus,
      fail_reason: normalized.failReason,
      queue_info: normalized.queueInfo,
      video_url: Array.from(new Set([...normalized.remoteUrls, ...localUrls])),
      _stdout: ran.stdout,
      _stderr: ran.stderr,
    };
    return { response, request: { bin: path.basename(bin), args } };
  } finally {
    if (downloadDir) {
      try { rmSync(downloadDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    if (inputDir) {
      try { rmSync(inputDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
    void tempInputs; // temp 输入随 inputDir 整体清理（列表留作未来按文件粒度清理/排错）
  }
}
