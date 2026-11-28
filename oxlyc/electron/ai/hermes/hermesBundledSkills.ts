// Hermes 原生（bundled）skills 扫描模块。
//
// Hermes 自带一批开箱即用的 skill（terminal / file / web / github / llm-wiki /
// obsidian …），位于 Hermes 源码目录的 `skills/` 下。oxlyc 的角色 Profile 在
// 「路线 A」下应能继承这些原生能力。
//
// 本模块负责：
//   1. 定位 Hermes 源码目录（优先 OXLYC_HERMES_SOURCE_DIR，回退到 bundle 内
//      `Hermes/` 或 cwd 相邻目录），得到 bundled skills 根目录。
//   2. 递归扫描该目录下所有 `SKILL.md`，解析 frontmatter 的 name / description /
//      category，按一级分类分组返回，供前端「原生 skill」折叠面板展示。
//
// 该扫描是只读的，不改动 Hermes 源码，也不触碰任何 Profile —— 只是给前端
// 提供一份「Hermes 自带哪些 skill、它们各自干嘛」的目录视图。

import fs from "node:fs";
import path from "node:path";

// Hermes 内置（bundled）skill 的一句话说明中文翻译映射。
//
// Hermes 是一个以英文为第一语言的工程，其 skills/*/SKILL.md 的 frontmatter
// description 基本都是英文。为了让 oxlyc 的角色设置「原生 skill」面板对中文
// 用户更友好，这里按 skill 目录名（directoryName）提供一份中文一句话说明。
// 面板优先展示中文，找不到翻译时才回退到英文 description。
//
// 该映射是展示层的本地化补充，不修改 Hermes 源码，也不影响 skill 的功能行为。
const BUNDLED_SKILL_DESCRIPTION_ZH: Record<string, string> = {
  // apple
  'apple-notes': '通过 memo CLI 管理 Apple 备忘录：创建、搜索、编辑。',
  'apple-reminders': '通过 remindctl 管理 Apple 提醒事项：添加、列出、完成。',
  findmy: '在 macOS 上通过 FindMy.app 追踪 Apple 设备 / AirTag。',
  imessage: '在 macOS 上通过 imsg CLI 发送和接收 iMessage / 短信。',
  // autonomous-ai-agents
  'claude-code': '把编码任务委派给 Claude Code CLI（功能 / PR）。',
  codex: '把编码任务委派给 OpenAI Codex CLI（功能 / PR）。',
  'computer-use': '通过模型控制计算机屏幕、鼠标与键盘完成任务。',
  'hermes-agent': '使用、配置、主题化、扩展和编排 Hermes Agent。',
  opencode: '把编码任务委派给 OpenCode CLI（功能 / PR 评审）。',
  // creative
  'architecture-diagram': '生成深色主题的 SVG 架构 / 云 / 基础设施图（HTML）。',
  'ascii-art': 'ASCII 艺术：pyfiglet、cowsay、boxes、图片转 ASCII。',
  'ascii-video': 'ASCII 视频：把视频 / 音频转成彩色 ASCII MP4 / GIF。',
  'baoyu-infographic': '信息图：21 种版式 x 21 种风格（信息图、可视化）。',
  'claude-design': '设计一次性 HTML 制品（落地页、演示稿、原型）。',
  comfyui: '通过扩散工作流生成图像、视频和音频。',
  'design-md': '编写 / 校验 / 导出 Google DESIGN.md token 规范文件。',
  excalidraw: '手绘风格 Excalidraw JSON 图表（架构、流程、时序）。',
  humanizer: '文本人性化：去掉 AI 腔，注入真实语气。',
  'manim-video': 'Manim CE 动画：3Blue1Brown 风格的数学 / 算法视频。',
  p5js: 'p5.js 草图：生成艺术、着色器、交互、3D。',
  'popular-web-designs': '54 套真实设计系统（Stripe、Linear、Vercel）转 HTML / CSS。',
  pretext: '用免 DOM 文本排版构建创意浏览器演示。',
  sketch: '一次性 HTML 线稿：2-3 种设计变体对比。',
  'songwriting-and-ai-music': '写歌技巧与 Suno AI 音乐提示词。',
  'touchdesigner-mcp': '通过 twozero MCP 控制 TouchDesigner。',
  // email
  'email-inbox-triage': '收件箱整理：区分优先级、安全起草回复。',
  himalaya: 'Himalaya CLI：在终端收发 IMAP / SMTP 邮件。',
  // github
  'codebase-inspection': '用 pygount 检查代码库：代码行、语言、比例。',
  'github-auth': 'GitHub 认证配置：HTTPS token、SSH 密钥、gh CLI 登录。',
  'github-code-review': '评审 PR：diff 与行内评论（gh 或 REST）。',
  'github-issue-to-pr': '把一个 GitHub issue 落地成带诚实 CI 状态的 PR。',
  'github-issues': '用 gh 或 REST 创建、分诊、打标签、指派 GitHub issue。',
  'github-pr-workflow': 'GitHub PR 全生命周期：建分支、提交、开 PR、CI、合并。',
  'github-repo-management': '克隆 / 创建 / fork 仓库；管理 remote 与 release。',
  // media
  'gif-search': '通过 curl + jq 从 Tenor 搜索 / 下载 GIF。',
  songsee: '通过 CLI 分析音频频谱图 / 特征（mel、chroma、MFCC）。',
  'youtube-content': '把 YouTube 字幕转成摘要、帖子、博客。',
  // mlops
  'evaluating-llms-harness': 'lm-eval-harness：给 LLM 跑基准（MMLU、GSM8K 等）。',
  'weights-and-biases': 'W&B：记录 ML 实验、超参扫描、模型注册、仪表盘。',
  'huggingface-hub': 'HuggingFace hf CLI：搜索 / 下载 / 上传模型与数据集。',
  'llama-cpp': 'llama.cpp 本地 GGUF 推理 + HF Hub 模型发现。',
  'serving-llms-vllm': 'vLLM：高吞吐 LLM 服务、OpenAI API、量化。',
  // note-taking
  obsidian: '在 Obsidian 笔记库中读取、搜索、创建、编辑笔记。',
  // productivity
  airtable: '通过 curl 调用 Airtable REST API：增删改查、筛选、upsert。',
  'document-to-action-items': '从文档中提取带引用的义务、截止时间与任务。',
  docx: '创建、读取、编辑、模板化、评审 Word .docx 文件。',
  'google-workspace': '通过 gws CLI 或 Python 操作 Gmail、日历、Drive、Docs、表格。',
  maps: '通过 OpenStreetMap / OSRM 做地理编码、POI、路线、时区。',
  'meeting-action-items': '把会议纪要转成带引用的决策、负责人、工单。',
  'nano-pdf': '用自然语言在现有 PDF 中编辑文本。',
  notion: 'Notion API + ntn CLI：页面、数据库、markdown、Workers。',
  'ocr-and-documents': '从 PDF / 扫描件中抽取文本（pymupdf、marker-pdf）。',
  pdf: '创建、读取、合并、填写、加密 PDF 文件。',
  powerpoint: '用 python-pptx 创建、读取、编辑 .pptx 演示文稿。',
  'product-price-monitor': '监控商品 / 机票 / 商品列表价格，达标提醒。',
  'teams-meeting-pipeline': 'Teams 会议摘要、任务回放、Graph 订阅。',
  'weekly-review-planning': '每周复盘：承诺事项、卡住的工作、下周计划。',
  xlsx: '创建、读取、编辑 Excel .xlsx 工作簿和 CSV。',
  // research
  arxiv: '按关键词、作者、分类或 ID 检索 arXiv 论文。',
  blogwatcher: '通过 blogwatcher-cli 监控博客和 RSS / Atom 订阅源。',
  'grounded-citations': '让回答和文档建立在可核验的引用来源之上。',
  'llm-wiki': 'Karpathy 的 LLM Wiki：构建 / 检索互链的 Markdown 知识库。',
  'research-paper-writing': '写 NeurIPS / ICML / ICLR 论文：从设计到投稿。',
  // smart-home
  openhue: '通过 OpenHue CLI 控制飞利浦 Hue 灯、场景、房间。',
  // social-media
  xurl: '通过 xurl CLI 使用 X / Twitter：帖子搜索、发布、DM、媒体。',
  // software-development
  dogfood: '对 Web 应用做探索性 QA：找 bug、留证据、出报告。',
  'hermes-agent-skill-authoring': '编写仓库内 SKILL.md：frontmatter 与结构。',
  'inspecting-hermes-desktop-dom': '通过 CDP 读取 Hermes 桌面端实时 DOM / CSS。',
  'node-inspect-debugger': '通过 --inspect + Chrome DevTools Protocol CLI 调试 Node.js。',
  plan: '把计划写成 .hermes/plans/ 下的 markdown；不执行。',
  'python-debugpy': '调试 Python：pdb REPL + debugpy 远程（DAP）。',
  'requesting-code-review': '提交前评审：安全扫描、质量门槛、自动修复。',
  'simplify-code': '4 个 Agent 并行清理最近的代码改动。',
  spike: '先做一次性实验验证想法，再动手正式实现。',
  'systematic-debugging': '四阶段根因调试：先理解 bug 再动手修。',
  'test-driven-development': 'TDD：先写测试，再进入 RED-GREEN-REFACTOR 循环。',
}

/** 单个 Hermes 原生 skill 的展示信息。 */
export type HermesBundledSkill = {
  /** 一级分类（Hermes/skills 下的顶层目录名，如 research / github / creative）。 */
  category: string;
  /** skill 目录名（如 llm-wiki / plan）。 */
  directoryName: string;
  /** frontmatter 里的稳定 name（缺则回退目录名）。 */
  name: string;
  /** frontmatter 里的一句话描述（用于卡片/功能介绍）。 */
  description: string;
  /** SKILL.md 绝对路径（诊断用）。 */
  filePath: string;
};

/** 按分类分组后的结构：{ category: HermesBundledSkill[] }。 */
export type HermesBundledSkillGroup = {
  category: string;
  description: string;
  skills: HermesBundledSkill[];
};

/** 解析 SKILL.md frontmatter 的单行字段。 */
function parseFrontmatterField(markdown: string, field: string): string {
  const match = markdown.match(/^---\s*\n([\s\S]*?)\n---/);
  const frontmatter = match?.[1] || "";
  const lineMatch = frontmatter.match(new RegExp(`^${field}:\\s*["']?(.+?)["']?\\s*$`, "m"));
  return String(lineMatch?.[1] || "").trim();
}

/** 定位 Hermes 源码目录，返回其绝对路径；找不到返回 null。 */
export function resolveHermesSourceDir(cwd = process.cwd()): string | null {
  const configured = String(process.env.OXLYC_HERMES_SOURCE_DIR || "").trim();
  if (configured && path.isAbsolute(configured) && fs.existsSync(configured)) {
    return path.normalize(configured);
  }
  const candidates = [
    // cwd 即 bundle 根（Hermes/ 与 oxlyc/ 平级）。
    path.resolve(cwd, "Hermes"),
    // cwd 是 oxlyc 应用子目录，Hermes 在其上级。
    path.resolve(cwd, "..", "Hermes"),
    path.resolve(cwd, "..", "hermes-agent-main"),
    path.join(process.env.HOME || "", ".hermes", "hermes-agent"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "skills")) && fs.existsSync(path.join(candidate, "pyproject.toml"))) {
      return path.normalize(candidate);
    }
  }
  return null;
}

/** 解析某个一级分类目录的简介（读 DESCRIPTION.md）。兼容两种格式：
 *  YAML frontmatter（`---\ndescription: ...\n---`）与普通纯文本首行。 */
function readCategoryDescription(categoryDir: string): string {
  try {
    const text = fs.readFileSync(path.join(categoryDir, "DESCRIPTION.md"), "utf8");
    const fm = text.match(/^---\s*\n([\s\S]*?)\n---/);
    if (fm) {
      const desc = fm[1].match(/^description:\s*["']?(.+?)["']?\s*$/m);
      if (desc) return String(desc[1]).trim();
    }
    const firstLine = text.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("---") && !line.startsWith("description:"));
    return String(firstLine || "").trim();
  } catch {
    return "";
  }
}

/**
 * 扫描 Hermes 源码目录下的 bundled skills，按一级分类分组返回。
 * 找不到 Hermes 源码目录时返回空数组。
 */
export function listHermesBundledSkills(cwd = process.cwd()): HermesBundledSkillGroup[] {
  const sourceDir = resolveHermesSourceDir(cwd);
  if (!sourceDir) return [];

  const skillsRoot = path.join(sourceDir, "skills");
  if (!fs.existsSync(skillsRoot)) return [];

  const groups: HermesBundledSkillGroup[] = [];
  const categoryNames = fs
    .readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "index-cache")
    .map((entry) => entry.name)
    .sort();

  for (const category of categoryNames) {
    const categoryDir = path.join(skillsRoot, category);
    const skills: HermesBundledSkill[] = [];
    // 只扫一级子目录（如 research/llm-wiki/SKILL.md），跳过嵌套更深的（如
    // mlops/evaluation/evaluating-llms-harness —— 这类也会被扫到，但保持一级
    // 遍历，SKILL.md 在更深层仍可被 find 拿到）。
    const walk = (dir: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === ".git" || entry.name === "node_modules") continue;
        const sub = path.join(dir, entry.name);
        const skillMd = path.join(sub, "SKILL.md");
        if (fs.existsSync(skillMd)) {
          let content: string;
          try {
            content = fs.readFileSync(skillMd, "utf8");
          } catch {
            content = "";
          }
          const name = parseFrontmatterField(content, "name") || entry.name;
          // 优先展示中文一句话说明；未收录翻译的 skill 回退到英文 description。
          const description =
            BUNDLED_SKILL_DESCRIPTION_ZH[entry.name] || parseFrontmatterField(content, "description");
          skills.push({
            category,
            directoryName: entry.name,
            name,
            description,
            filePath: skillMd,
          });
        } else {
          walk(sub); // 嵌套目录继续深入。
        }
      }
    };
    walk(categoryDir);
    if (skills.length === 0) continue;
    groups.push({
      category,
      description: readCategoryDescription(categoryDir),
      skills: skills.sort((a, b) => a.directoryName.localeCompare(b.directoryName)),
    });
  }
  return groups;
}

/** 返回原生 skill 总数（跨分类）。 */
export function countHermesBundledSkills(groups: HermesBundledSkillGroup[]): number {
  return groups.reduce((sum, group) => sum + group.skills.length, 0);
}
