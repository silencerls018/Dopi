import { app, ipcMain } from "electron";
import { setUiTextLocale } from "./i18n/uiText";

export type DesktopLocale = "zh-CN" | "en";

const translations = {
  "zh-CN": {
    "workspace.selectTitle": "选择 Dopi 项目文件夹",
    "workspace.selectParentTitle": "选择项目保存位置",
    "workspace.selectParentButton": "选择此位置",
    "workspace.exportPackage": "保存项目压缩包",
    "workspace.openPackage": "打开项目压缩包",
    "workspace.packageFilter": "DOPI 项目压缩包",
    "workspace.invalidPackage": "未找到有效的 DOPI 项目清单。请选择完整的项目压缩包或项目文件夹。",
    "workspace.projectUnavailable": "找不到项目文件夹，请检查项目位置。",
    "workspace.duplicateTitle": "项目库中已有此项目，要打开本地版本吗？",
    "workspace.duplicateDetail": "本地项目位于 {{path}}。打开本地版本会使用这个文件夹中的内容。要打开收到的版本，请先从项目库移除本地项目，再重新打开收到的文件。",
    "workspace.openExisting": "打开本地版本",
    "workspace.openButton": "打开文件夹",
    "workspace.invalidFolder": "未选择有效的文件夹",
    "workspace.protectedFolder": "“{{path}}” 是主目录或系统关键目录，不能作为 Dopi 项目文件夹（会污染你的照片/音乐/系统文件）。请新建或另选一个空文件夹。",
    "workspace.initializeTitle": "初始化 Dopi 项目文件夹？",
    "workspace.initializeDetail": "Dopi 会在此文件夹创建 .oxlyc/，并把生成的图片、视频保存到 assets/ 和 exports/.\n\n{{path}}",
    "common.cancel": "取消",
    "common.initialize": "初始化",
    "common.unknownError": "未知错误",
    "dreamina.reusedLogin": "即梦已复用本机登录态，无需重新扫码。Dopi 会刷新当前登录状态。",
    "dreamina.loginStartFailed": "发起即梦登录失败：{{message}}",
    "dreamina.missingDeviceCode": "缺少 device_code",
    "dreamina.loginSuccess": "登录成功",
    "dreamina.waiting": "等待授权中…",
    "dreamina.loginFailed": "登录失败",
    "dreamina.installed": "即梦 CLI 已安装",
    "dreamina.windowsArch": "即梦官方目前提供 Windows x64 组件。当前架构为 {{arch}}。",
    "dreamina.invalidDownload": "即梦官方组件校验失败，请重新安装。",
    "dreamina.installTimeout": "安装超时，请稍后重试或终端手动安装。",
    "dreamina.installFailed": "安装失败：{{message}}",
    "dreamina.installComplete": "即梦 CLI 安装完成。",
    "dreamina.installIncomplete": "安装未完成：{{message}}",
    "libtv.notInstalled": "未找到 LibTV 本机组件（libtv）。",
    "libtv.updateRequired": "LibTV {{version}} 版本过旧，请先更新到 {{required}}。",
    "libtv.loginSuccess": "LibTV 登录成功",
    "libtv.mcpConfirmMessage": "允许 Agent 执行 LibTV 工具「{{tool}}」？",
    "libtv.mcpConfirmDetail": "这项操作可能修改 LibTV 远程项目，生成任务可能消耗你的账户额度。以下是本次请求参数：",
    "libtv.mcpConfirmRun": "允许本次操作",
    "tapnow.confirm": "使用 {{model}} 生成，预计消耗 {{amount}} Tapies",
    "tapnow.detail": "本次生成将使用已授权的 TapNow 账号或团队，成品也会保留在 TapNow 画布。实际消耗以 TapNow 结算为准。",
    "tapnow.run": "确认生成",
    "tapnow.upload": "将 {{count}} 张参考图上传至 TapNow？",
    "tapnow.uploadDetail": "为获取准确报价，参考图需先上传到已授权的 TapNow 画布，画布成员可能看到这些图片。上传后仍需确认才会开始生成。",
    "tapnow.uploadRun": "上传并估价",
    "libtv.loginTimeout": "LibTV 登录超时，请在浏览器完成授权后重试。",
    "libtv.installExtractFailed": "LibTV Skill 解压失败：{{message}}",
    "libtv.installPackageIncomplete": "官方 LibTV Skill 包不完整，缺少说明或当前平台安装脚本。",
    "libtv.installDocsInvalid": "官方 LibTV Skill 的登录/安装说明校验失败。",
    "libtv.installFailed": "LibTV 安装失败：{{message}}",
    "libtv.installVerifyFailed": "LibTV 已执行安装但验证失败：{{message}}",
    "libtv.installComplete": "LibTV {{version}} 安装完成",
    "tasks.trackingLost": "本地任务追踪已丢失（可能因并发过高被清理）。该任务可能已在供应商侧完成——请稍后重试或在供应商后台查看。",
    "tasks.unknown": "未知任务：该任务不在本地待办缓存中（可能从未受理或 id 有误）。",
    "updater.devUnavailable": "开发模式下不可用，请在安装版中检查更新",
    "updater.releaseUnavailable": "暂未找到适用于此系统的更新包。安装包可能尚未发布，或发布页暂时无法访问。",
    "updater.accessDenied": "更新服务器拒绝访问，请确认 CNB 安装包已开放下载。",
    "agent.confirmTimeout": "工具确认超时（长时间无响应，已自动跳过）",
    "agent.sessionCancelled": "会话已取消",
    "agent.hermesRetry": "Hermes 连接中断，Dopi 正在重试",
    "agent.waitingOxlycConfirmation": "等待 Dopi 确认",
    "agent.hermesReasoning": "Hermes 正在思考",
    "agent.hermesTool": "Hermes 工具",
    "agent.apiNotConfigured": "所选文本 API 不可用：请检查“AI 与模型”的通用默认项，或角色设置中选择的已接入／自定义 API（模型、平台开关、地址和密钥）。系统未自动切换到其他 API。",
    "scriptImport.title": "导入剧本",
    "scriptImport.documentFilter": "剧本文档",
    "scriptImport.allFilesFilter": "所有文件",
    "scriptImport.readFailed": "无法读取剧本，请检查文件是否完整并包含可提取的正文。",
    "crewContract.finalTaskMissing": "找不到最终任务",
    "promptExport.finalTitle": "最终提示词",
    "promptExport.validationUnavailable": "剧组交付校验无法运行：{{message}}",
    "promptExport.invalidFinalResult": "最终结果缺少可导出的提示词正文或文件格式字段；完成摘要不能替代正文",
    "promptExport.missingProjectId": "无法从任务会话标识中解析项目 ID",
    "promptExport.projectResolveFailed": "项目路径解析失败：{{message}}",
    "promptExport.projectRootUnavailable": "项目根目录不可用：{{projectId}}",
    "promptExport.shaVerificationFailed": "写入 {{destination}} 副本后 SHA-256 校验失败",
    "export.fullVideoTitle": "导出完整视频",
    "export.mp4Filter": "MP4 视频",
    "browser.promptCategory.image": "图片提示词",
    "browser.promptCategory.video": "视频提示词",
    "bot.defaultTitle": "独立创作 BOT",
    "bot.defaultDescription": "独立完成当前项目工作，不参与剧组协作。",
  },
  en: {
    "workspace.selectTitle": "Choose an Dopi project folder",
    "workspace.selectParentTitle": "Choose where to save the project",
    "workspace.selectParentButton": "Select folder",
    "workspace.exportPackage": "Save project archive",
    "workspace.openPackage": "Open project archive",
    "workspace.packageFilter": "DOPI project archive",
    "workspace.invalidPackage": "No valid DOPI project manifest was found. Choose a complete project archive or project folder.",
    "workspace.projectUnavailable": "Could not find the project folder. Check the project location.",
    "workspace.duplicateTitle": "This project is already in your library. Open the local version?",
    "workspace.duplicateDetail": "The local version uses the files in {{path}}. To open the incoming version, first remove the local project from your library, then open the incoming file again.",
    "workspace.openExisting": "Open local version",
    "workspace.openButton": "Open folder",
    "workspace.invalidFolder": "No valid folder was selected",
    "workspace.protectedFolder": "“{{path}}” is your home folder or a protected system folder and cannot be used as an Dopi project folder. Choose or create an empty folder instead.",
    "workspace.initializeTitle": "Initialize this Dopi project folder?",
    "workspace.initializeDetail": "Dopi will create .oxlyc/ here and save generated images and videos in assets/ and exports/.\n\n{{path}}",
    "common.cancel": "Cancel",
    "common.initialize": "Initialize",
    "common.unknownError": "Unknown error",
    "dreamina.reusedLogin": "Dreamina reused the existing local sign-in. No new QR scan is needed; Dopi will refresh the current status.",
    "dreamina.loginStartFailed": "Could not start Dreamina sign-in: {{message}}",
    "dreamina.missingDeviceCode": "Missing device_code",
    "dreamina.loginSuccess": "Signed in",
    "dreamina.waiting": "Waiting for authorization…",
    "dreamina.loginFailed": "Sign-in failed",
    "dreamina.installed": "Dreamina CLI is installed",
    "dreamina.windowsArch": "The official Dreamina component is available for Windows x64. Current architecture: {{arch}}.",
    "dreamina.invalidDownload": "The official Dreamina component could not be verified. Please retry installation.",
    "dreamina.installTimeout": "Installation timed out. Try again later or install it manually in a terminal.",
    "dreamina.installFailed": "Installation failed: {{message}}",
    "dreamina.installComplete": "Dreamina CLI installation completed.",
    "dreamina.installIncomplete": "Installation did not complete: {{message}}",
    "libtv.notInstalled": "LibTV local component (libtv) not found.",
    "libtv.updateRequired": "LibTV {{version}} is outdated. Update to {{required}} first.",
    "libtv.loginSuccess": "Signed in to LibTV",
    "libtv.mcpConfirmMessage": "Allow the Agent to run LibTV tool “{{tool}}”?",
    "libtv.mcpConfirmDetail": "This operation may change your remote LibTV project. Generation can use your account credits. Request parameters:",
    "libtv.mcpConfirmRun": "Allow this operation",
    "tapnow.confirm": "Generate with {{model}} for an estimated {{amount}} Tapies?",
    "tapnow.detail": "TapNow charges your connected account or team and keeps the results on its canvas. The final charge is determined by TapNow.",
    "tapnow.run": "Generate",
    "tapnow.upload": "Upload {{count}} reference images to TapNow?",
    "tapnow.uploadDetail": "To calculate the price, TapNow first adds these images to your connected canvas. Its members may see them. You will review the cost before generation.",
    "tapnow.uploadRun": "Upload and estimate",
    "libtv.loginTimeout": "LibTV sign-in timed out. Finish authorizing in the browser and try again.",
    "libtv.installExtractFailed": "Could not extract the LibTV Skill: {{message}}",
    "libtv.installPackageIncomplete": "The official LibTV Skill is missing its instructions or platform installer.",
    "libtv.installDocsInvalid": "The official LibTV Skill installation or sign-in instructions could not be validated.",
    "libtv.installFailed": "LibTV installation failed: {{message}}",
    "libtv.installVerifyFailed": "LibTV installation ran but verification failed: {{message}}",
    "libtv.installComplete": "LibTV {{version}} installed",
    "tasks.trackingLost": "Local task tracking was lost, possibly because too many tasks were running. The provider may still have completed it; try again later or check the provider dashboard.",
    "tasks.unknown": "Unknown task: it is not in the local pending-task cache. It may never have been accepted, or its ID may be incorrect.",
    "updater.devUnavailable": "Updates are unavailable in development mode. Check for updates in an installed build.",
    "updater.releaseUnavailable": "No update package is available for this system. It may not have been published yet, or the release page may be inaccessible.",
    "updater.accessDenied": "The update server denied access. Check that the CNB release assets are available for download.",
    "agent.confirmTimeout": "Tool confirmation timed out and the action was skipped",
    "agent.sessionCancelled": "The session was cancelled",
    "agent.hermesRetry": "Hermes disconnected. Dopi is retrying",
    "agent.waitingOxlycConfirmation": "Waiting for Dopi confirmation",
    "agent.hermesReasoning": "Hermes is reasoning",
    "agent.hermesTool": "Hermes tool",
    "agent.apiNotConfigured": "The selected text API is unavailable. Check the general default in AI & models or this role's connected/custom API (model, provider status, URL and key). No automatic API switch occurred.",
    "scriptImport.title": "Import script",
    "scriptImport.documentFilter": "Script documents",
    "scriptImport.allFilesFilter": "All files",
    "scriptImport.readFailed": "Could not read the script. Check that the file is complete and contains readable text.",
    "crewContract.finalTaskMissing": "The final task could not be found",
    "promptExport.finalTitle": "Final prompt",
    "promptExport.validationUnavailable": "Crew delivery validation could not run: {{message}}",
    "promptExport.invalidFinalResult": "The final result is missing prompt text or required file-format fields; a completion summary cannot replace the prompts",
    "promptExport.missingProjectId": "The project ID could not be parsed from the task session identifier",
    "promptExport.projectResolveFailed": "Project path resolution failed: {{message}}",
    "promptExport.projectRootUnavailable": "Project root is unavailable: {{projectId}}",
    "promptExport.shaVerificationFailed": "SHA-256 verification failed after writing the {{destination}} copy",
    "export.fullVideoTitle": "Export full video",
    "export.mp4Filter": "MP4 video",
    "browser.promptCategory.image": "Image prompts",
    "browser.promptCategory.video": "Video prompts",
    "bot.defaultTitle": "Standalone creative BOT",
    "bot.defaultDescription": "Works independently in the current project without crew collaboration.",
  },
} as const;

type DesktopTranslationKey = keyof (typeof translations)["zh-CN"];

let currentLocale: DesktopLocale = "zh-CN";

export function setDesktopLocale(value: unknown): void {
  currentLocale = value === "en" || (typeof value === "string" && value.toLowerCase().startsWith("en")) ? "en" : "zh-CN";
  setUiTextLocale(currentLocale);
}

export function desktopT(key: DesktopTranslationKey, values: Record<string, string | number> = {}): string {
  let text: string = translations[currentLocale][key];
  for (const [name, value] of Object.entries(values)) {
    text = text.replaceAll(`{{${name}}}`, String(value));
  }
  return text;
}

// i18n 相关 IPC 一处收口（避免主进程巨壳继续膨胀，R9）：
//  · set-locale：渲染层切语言 → 同步桌面侧（原生菜单/对话框文案）。
//  · get-system-locale：首启无存储偏好时，渲染层同步探测 OS 语言（app.getLocale() 由 --lang/系统设定）。
export function registerI18nIpc(): void {
  ipcMain.on("oxlyc:i18n:set-locale", (_event, locale: unknown) => setDesktopLocale(locale));
  ipcMain.on("oxlyc:i18n:get-system-locale", (event) => {
    try {
      event.returnValue = { ok: true, value: app.getLocale() };
    } catch (error) {
      event.returnValue = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
