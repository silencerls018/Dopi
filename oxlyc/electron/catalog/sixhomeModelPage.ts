import { WebContentsView } from "electron";
import { SIXHOME_BASE_URL, SIXHOME_ENDPOINTS, SIXHOME_SESSION_PARTITION } from "./sixhomeContract";
import { SIXHOME_IMAGE_ENDPOINTS } from "./sixhomeImageContract";
import type { SixhomeKind } from "./sixhomeModels";

// 在独立脚本环境中只切换模型下拉，读取官网自己联动出的选项。不上传文件、不触发提交。
async function readChoices() {
  const select = (key: string) => document.querySelector<HTMLSelectElement>(
    'select#' + key + 'Select, select#' + key + ', select[name="' + key + '"]',
  );
  const values = (name: string) => Array.from(select(name)?.options ?? [])
    .filter(item => !item.disabled && item.value).map(item => item.value);
  const models = select("model") ?? select("modelKey") ?? document.querySelector<HTMLSelectElement>('select[id*="model" i]');
  if (!models || models.length > 256) return [];
  const results = [];
  for (const option of Array.from(models.options)) {
    if (!option.value || option.disabled) continue;
    models.selectedIndex = option.index;
    models.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 25));
    const hidden = document.querySelector<HTMLInputElement>('input[name="modelKey"],input#modelKey');
    const modelKey = hidden?.value || option.dataset.modelKey || (/^\d+$/.test(option.value) ? "" : option.value);
    results.push({
      modelKey, name: option.label, index: option.value,
      imageCap: Number(document.body.innerText.match(/当前模型最多\s*(\d+)\s*张参考图/)?.[1]),
      qualities: values("quality"), aspectRatios: values("aspectRatio"),
      durations: values("duration"), detailLevels: values("detailLevel"),
    });
  }
  return results;
}

/** 只在用户点击同步时加载固定创建页。没有可见窗口、preload 或 Node 权限。 */
export async function readSixhomeModelControls(kind: SixhomeKind): Promise<unknown[]> {
  const target = new URL(kind === "video" ? SIXHOME_ENDPOINTS.createPage : SIXHOME_IMAGE_ENDPOINTS.createPage, SIXHOME_BASE_URL);
  const view = new WebContentsView({
    webPreferences: { partition: SIXHOME_SESSION_PARTITION, nodeIntegration: false, sandbox: true, contextIsolation: true,
      backgroundThrottling: false, disableDialogs: true },
  });
  const page = view.webContents;
  page.setWindowOpenHandler(() => ({ action: "deny" }));
  page.on("will-navigate", event => event.preventDefault());
  page.on("will-redirect", event => event.preventDefault());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        await page.loadURL(target.href, { extraHeaders: "Cache-Control: no-cache\n" });
        if (page.getURL() !== target.href) throw new Error("6home 创建页未就绪。");
        // 视频 option.value 是数组下标。只提取对应的键和音频上限，不把网页对象带入主进程。
        const keys: {modelKey?: string; audioCap?: number}[] = kind === "video" ? await page.executeJavaScript(
          "Array.isArray(window.CRETEVIDEO_MODELS) ? window.CRETEVIDEO_MODELS.slice(0,256).map(m => ({modelKey: String(m.modelKey || ''), audioCap: Number(m.fusionAudioCap)})) : []",
        ) : [];
        const rows: Awaited<ReturnType<typeof readChoices>> = await page.executeJavaScriptInIsolatedWorld(1001, [
          { code: "(" + readChoices.toString() + ")()" },
        ]);
        return rows.map(row => {
          const model = keys[Number(row.index)];
          return model?.modelKey ? { ...row, modelKey: model.modelKey, audioCap: model.audioCap } : row;
        });
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("6home 模型选项加载超时。")), 20_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false });
  }
}
