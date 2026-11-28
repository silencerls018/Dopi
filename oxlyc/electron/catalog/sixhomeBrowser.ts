// 6home 任务链路：**浏览器模式**——后台开一个隐藏窗口，驱动 6home 真实网页完成
// 登录 / 填表 / 上传 / 点「提交构建」/ 读结果。
//
// 为什么留这一套：纯 HTTP 模式（sixhomeJobs.ts）走的是同源接口，快且省资源；但如果平台加了
// 风控/验证码/改版，纯 HTTP 会直接失灵。这一套走真实浏览器，兼容性最高。**两套由用户在设置里选。**
//
// 与纯 HTTP 模式共用：同一个持久分区（persist:sixhome，cookie 互通）、同一套列表页解析器
// （parseSixhomeTaskList）、同一份参数契约（buildSixhomeSubmitForm 的字段口径）。
//
// 页面结构全部来自线上实测（2026-10-31）：
//   - 模型下拉 #modelSelect（option 的 value 是 models 数组下标，不是 modelKey）
//   - 分辨率 #qualitySelect / 宽高比 #aspectRatioSelect / 时长 #durationSelect
//   - 提示词 #prompt、音频开关 input[name=audioRadio]、多镜头 input[name=multiCameraRadio]、渲染数量 #renderCount
//   - 参考图槽 #image{n}File（dropify，change 事件触发上传）/ 自定义音频槽 #audio{n}File
//   - 提交按钮 #addform button[type=submit]

import path from "node:path";
import { BrowserWindow } from "electron";
import { SIXHOME_BASE_URL, SIXHOME_ENDPOINTS, SIXHOME_SESSION_PARTITION, readSixhomeWireParam, type SixhomeWireParam } from "./sixhomeContract";
import { sixhomeLoggedIn, sixhomeSession } from "./sixhomeSession";
import { claimFreshSixhomeTask, maxSixhomeTaskId, parseSixhomeTaskList, pickFreshSixhomeTask } from "./sixhomeJobs";
import { writeSixhomeDiagnostics } from "./sixhomeDiagnostics";
import { normalizeSixhomeMentions } from "./sixhomeMentions";
import { materializeAssetToPath } from "./dreaminaInputFiles";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import os from "node:os";
import type { ProcessOperationInput } from "./processOperation";
import type { JsonRecord } from "../jsonUtils";

const createUrl = (): string => new URL(SIXHOME_ENDPOINTS.createPage, SIXHOME_BASE_URL).toString();
const listUrl = (): string => new URL(SIXHOME_ENDPOINTS.taskList, SIXHOME_BASE_URL).toString();

function createWindow(show: boolean): BrowserWindow {
  return new BrowserWindow({
    show,
    width: 1280,
    height: 900,
    title: "6home",
    autoHideMenuBar: true,
    webPreferences: {
      partition: SIXHOME_SESSION_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询直到脚本返回真值（或超时）。 */
async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value as T;
    if (Date.now() > deadline) throw new Error("6home 页面未在预期时间内就绪，请稍后重试。");
    await sleep(500);
  }
}

/**
 * 浏览器模式登录：开一个**可见**窗口让用户自己在 6home 官网登录（登录态落进共用分区，
 * 于是纯 HTTP 模式也能复用这份 cookie）。
 */
export async function sixhomeBrowserLogin(): Promise<{ loggedIn: boolean }> {
  const win = createWindow(true);
  try {
    await win.loadURL(new URL("/login", SIXHOME_BASE_URL).toString());
    await waitFor(async () => (await sixhomeLoggedIn().catch(() => false)) || false, 10 * 60_000);
    return { loggedIn: true };
  } finally {
    if (!win.isDestroyed()) win.close();
  }
}

/** 用 debugger 的 DOM.setFileInputFiles 给 <input type=file> 塞真实文件（触发页面的 change 处理）。 */
async function setFileInput(win: BrowserWindow, selector: string, filePath: string): Promise<void> {
  const dbg = win.webContents.debugger;
  if (!dbg.isAttached()) dbg.attach("1.3");
  await dbg.sendCommand("DOM.enable");
  const { root } = await dbg.sendCommand("DOM.getDocument");
  const { nodeId } = await dbg.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`6home 页面上找不到文件输入框：${selector}`);
  await dbg.sendCommand("DOM.setFileInputFiles", { files: [filePath], nodeId });
  try {
    dbg.detach();
  } catch {
    /* best-effort */
  }
}

/** 在页面里执行脚本并取回 JSON 值。 */
async function evalJson<T>(win: BrowserWindow, code: string): Promise<T> {
  const value = await win.webContents.executeJavaScript(code, true);
  return value as T;
}

/** 把画布侧的参数翻译成页面上的具体取值（模型按 models 数组下标，其余按下拉值）。 */
function readSubmitPlan(input: ProcessOperationInput): {
  prompt: string;
  modelKey: string;
  quality: string;
  aspectRatio: string;
  duration: number;
  generateAudio: boolean;
  multiCamera: boolean;
  renderCount: number;
  imageUrls: string[];
  audioUrls: string[];
} {
  const request = (input.context.request as JsonRecord | undefined) ?? {};
  const params = (request.params as JsonRecord | undefined) ?? {};
  const modelCtx = (input.context.model as JsonRecord | undefined) ?? {};
  // 6home wire 参数（wire 键优先，回落 canonical 键——与纯 HTTP 链路共用同一张表）。
  const str = (wire: SixhomeWireParam): string => {
    const value = readSixhomeWireParam(params, wire);
    return value === undefined || value === null ? "" : String(value).trim();
  };
  const bool = (wire: SixhomeWireParam, fallback: boolean): boolean => {
    const value = readSixhomeWireParam(params, wire);
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value === "boolean") return value;
    const text = String(value).toLowerCase();
    return text === "true" || text === "1" || text === "on" || text === "yes";
  };
  const list = (key: string): string[] => {
    const value = params[key];
    return Array.isArray(value) ? (value as unknown[]).map(String).filter(Boolean) : [];
  };
  return {
    prompt: String(request.prompt ?? ""),
    modelKey: String(params.model ?? modelCtx.modelKey ?? "").trim() || "seedance-2.0-standard",
    quality: str("quality"),
    aspectRatio: str("aspectRatio"),
    duration: Number.parseInt(str("duration"), 10) || 0,
    generateAudio: bool("generateAudio", true),
    multiCamera: bool("multiCamera", true),
    renderCount: Number.parseInt(str("renderCount"), 10) || 1,
    imageUrls: list("reference_image_urls"),
    audioUrls: list("reference_audio_urls"),
  };
}

/**
 * 浏览器模式提交：填表 → 上传 → 点提交 → 从列表页取新任务 ID。
 * 返回新建任务的 ID（与纯 HTTP 模式同形，runtime 不感知差异）。
 */
export async function submitSixhomeTaskInBrowser(input: ProcessOperationInput): Promise<string> {
  const plan = readSubmitPlan(input);
  const diag: Record<string, unknown> = { mode: "browser", modelKey: plan.modelKey };
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "oxlyc-sixhome-browser-"));
  const win = createWindow(false);
  try {
    await win.loadURL(createUrl());
    // 线上页面用 alert 报错（登录页就是 alert）。原生模态框会**卡住** executeJavaScript，
    // 所以在页面里接管 alert/confirm：把文案存进 window.__oxlycAlerts 并**不再弹原生框**。
    // 失败时这些文案就是上游给的人话原因。
    await evalJson<boolean>(
      win,
      `(() => {
        window.__oxlycAlerts = window.__oxlycAlerts || [];
        const origAlert = window.alert;
        window.alert = function (msg) { window.__oxlycAlerts.push(String(msg)); };
        const origConfirm = window.confirm;
        window.confirm = function (msg) { window.__oxlycAlerts.push(String(msg)); return true; };
        void origAlert; void origConfirm;
        return true;
      })()`,
    );
    // 模型下拉要等服务端注入的 models 渲染完（option 数 == models 数）。
    await waitFor(
      () => evalJson<number>(win, "document.querySelectorAll('#modelSelect option').length"),
      30_000,
    );
    const before = maxSixhomeTaskId(parseSixhomeTaskList(await readListHtml(win)));

    // 填进网页的是**纯文本**（不是官网的 chip），官网不会替我们补 @ 引用——
    // 所以这里先按纯 HTTP 链路同一套规则把 @ 引用补齐 + 规范化，否则上游照样拒。
    const mentions = normalizeSixhomeMentions(plan.prompt, {
      images: plan.imageUrls.length,
      audios: plan.audioUrls.length,
    });
    diag.mentions = { existing: mentions.existing, added: mentions.added };

    // ── 填表 ──
    await evalJson<boolean>(
      win,
      `(() => {
        const set = (sel, value) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.value = value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        };
        const prompt = document.querySelector('#prompt');
        if (prompt) {
          prompt.value = ${JSON.stringify(mentions.prompt)};
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const models = window.CRETEVIDEO_MODELS || [];
        const idx = models.findIndex((m) => m && m.modelKey === ${JSON.stringify(plan.modelKey)});
        if (idx >= 0) {
          const sel = document.querySelector('#modelSelect');
          sel.value = String(idx);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        set('#qualitySelect', ${JSON.stringify(plan.quality)});
        set('#aspectRatioSelect', ${JSON.stringify(plan.aspectRatio)});
        set('#durationSelect', ${JSON.stringify(String(plan.duration))});
        set('#renderCount', ${JSON.stringify(String(plan.renderCount))});
        const radio = (name, on) => {
          const el = document.querySelector('input[name="' + name + '"][value="' + (on ? '1' : '0') + '"]');
          if (!el) return;
          el.checked = true;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        radio('audioRadio', ${plan.generateAudio ? "true" : "false"});
        radio('multiCameraRadio', ${plan.multiCamera ? "true" : "false"});
        return true;
      })()`,
    );

    // ── 上传参考图（槽 1..N，按顺序）──
    for (let i = 0; i < plan.imageUrls.length; i += 1) {
      const { filePath, temp } = await materializeAssetToPath(plan.imageUrls[i], input.projectId, tmpDir);
      if (!filePath) continue;
      try {
        await setFileInput(win, `#image${i + 1}File`, filePath);
        const slot = i + 1;
        await waitFor(
          () =>
            evalJson<string>(
              win,
              `document.querySelector('#image${slot}') ? document.querySelector('#image${slot}').value : ''`,
            ),
          180_000,
        );
      } finally {
        if (temp) {
          try {
            rmSync(filePath, { force: true });
          } catch {
            /* best-effort */
          }
        }
      }
    }

    // ── 上传自定义音频 ──
    for (let i = 0; i < plan.audioUrls.length; i += 1) {
      const { filePath, temp } = await materializeAssetToPath(plan.audioUrls[i], input.projectId, tmpDir);
      if (!filePath) continue;
      try {
        await setFileInput(win, `#audio${i + 1}File`, filePath);
        const slot = i + 1;
        await waitFor(
          () =>
            evalJson<string>(
              win,
              `document.querySelector('#audio${slot}') ? document.querySelector('#audio${slot}').value : ''`,
            ),
          180_000,
        );
      } finally {
        if (temp) {
          try {
            rmSync(filePath, { force: true });
          } catch {
            /* best-effort */
          }
        }
      }
    }

    // ── 提交 ──
    await evalJson<boolean>(
      win,
      `(() => {
        const btn = document.querySelector('#addform button[type=submit]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    );
    // 提交后页面会跳到列表页；等新任务出现（与纯 HTTP 链路共用同一条判据）。
    // 认领时按**提示词**对账（并发提交时「id 更大」会领走别人的任务）。
    await waitFor(async () => {
      const cards = parseSixhomeTaskList(await readListHtml(win));
      return pickFreshSixhomeTask(cards, before, mentions.prompt) !== null;
    }, 60_000);
    const listHtml = await readListHtml(win);
    const cards = parseSixhomeTaskList(listHtml);
    const claimed = claimFreshSixhomeTask(cards, before, mentions.prompt);
    const fresh = claimed?.card ?? null;
    const alerts = await evalJson<string[]>(win, "window.__oxlycAlerts || []").catch(() => [] as string[]);
    diag.listAfter = {
      htmlLength: listHtml.length,
      cardCount: cards.length,
      maxId: maxSixhomeTaskId(cards),
      snippet: listHtml.slice(0, 1200),
    };
    diag.taskId = fresh?.id ?? "";
    diag.taskIdStrategy = claimed?.strategy ?? "";
    diag.alerts = alerts;
    writeSixhomeDiagnostics(diag);
    if (!fresh) {
      throw new Error(
        alerts.length
          ? `6home 拒绝了这次提交：${alerts.join(" / ").slice(0, 300)}`
          : "6home 提交后没有找到新任务，请到官网任务列表核对。",
      );
    }
    return fresh.id;
  } catch (error) {
    writeSixhomeDiagnostics({ ...diag, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    if (!win.isDestroyed()) win.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** 读当前窗口的列表页 HTML（必要时先导航过去）。 */
async function readListHtml(win: BrowserWindow): Promise<string> {
  const current = win.webContents.getURL();
  if (!current.includes(SIXHOME_ENDPOINTS.taskList)) {
    await win.loadURL(listUrl());
  }
  const html = await win.webContents.executeJavaScript(
    "document.documentElement.outerHTML",
    true,
  );
  return typeof html === "string" ? html : "";
}

/** 浏览器模式入口：复用 HTTP 模式的轮询（同一分区 → cookie 通用）。 */
export async function startSixhomeBrowserOperation(input: ProcessOperationInput): Promise<{
  response: unknown;
  request: unknown;
}> {
  const taskId = await submitSixhomeTaskInBrowser(input);
  return {
    response: {
      submit_id: taskId,
      gen_status: "queued",
      fail_reason: "",
      queue_info: null,
      video_url: [],
    },
    request: { transport: "sixhome-browser", task_id: taskId },
  };
}

/** 浏览器模式下也允许直接读会话（用户可能只在浏览器里登过）。 */
export function sixhomeBrowserSession(): Electron.Session {
  return sixhomeSession();
}

/** 读本地文件字节（供上传）。 */
export function readLocalBytes(filePath: string): Buffer {
  return readFileSync(filePath);
}
