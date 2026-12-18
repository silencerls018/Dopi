![Dopi V6 · AI 影视创作工作台](oxlyc/docs/media/dopi-v6.svg)

<p align="center"><strong>一张画布，排分镜、试运镜、配声音</strong></p>

<p align="center">
  <a href="#创作示例">图解</a> · <a href="#智能体与平台">平台</a> · <a href="#版权与使用">版权</a> · <a href="#反馈与联系">定制</a> · <a href="oxlyc/README.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe"><strong>下载 Windows x64 版</strong></a> · <a href="#快速开始">安装与源码启动</a><br>
  <sub>图解基于 0.19.24 源码版，公开安装包为 0.19.19</sub>
</p>

![《潮汐之门》分镜画布，角色参考图连接五个分镜](oxlyc/docs/screenshots/canvas.jpg)

<p align="center"><sub>《潮汐之门》　/　角色参考与五个分镜</sub></p>

<p align="center">
  <strong>如果 Dopi 帮你做出了一个喜欢的镜头，欢迎请我喝杯咖啡。</strong><br>
  <sub>支付宝 · 自愿支持　｜　<a href="#反馈与联系">定制开发请加微信 lc78lc</a></sub>
</p>
<p align="center"><a href="oxlyc/docs/screenshots/alipay.jpg"><img src="oxlyc/docs/screenshots/alipay.jpg" width="156" alt="支付宝自愿支持作者，点击查看收款码原图"></a></p>

> **版权声明 · 侵权必究**　个人自用免费，商用请遵守 [AGPL-3.0-only](oxlyc/LICENSE)。请勿冒充官方收费、虚构授权或违规分发软件。[查看授权说明](#版权与使用)

**Dopi 是一款面向影视创作者的 AI 桌面软件。** 你可以在画布上拆解剧本、整理角色设定、比较运镜，还能剪出想要的那句对白。

银发旅人伊岚提灯走上断桥，巨鲸从头顶掠过。下一镜，是跟着她走进大殿，还是先让观众看见水里的星空？

把同一张参考图连到两个视频节点。一版从肩后跟拍，一版从倒影缓缓抬头。两版的构图、提示词和参考图都留在画布上，随时可以回头比较。

## 快速开始

**本页图解基于 0.19.24 源码版。** [公开安装包 0.19.19](https://github.com/silencerls018/Dopi/releases/tag/v0.19.19) 尚未包含全部新功能。

1. **安装并新建项目**　从 [GitHub 发布页](https://github.com/silencerls018/Dopi/releases/latest) 下载 Windows x64 安装包。0.19.19 未签名，请先核对 SHA-256，再运行 `Dopi-win-x64.exe`。升级前请备份项目并退出旧版。
2. **放进第一张参考图**　把图片拖进画布。从图片节点右侧拉出一条线，接到支持图片参考的视频节点。
3. **试拍五秒**　在「设置 → 模型与服务」接入平台，选一个支持五秒视频的模型。写下镜头怎么动，核对参考图、时长和费用，再提交生成。

0.19.19 的内置更新可能提示无权访问。请通过 [GitHub Releases](https://github.com/silencerls018/Dopi/releases) 获取更新。想先体验下文的新版功能，可以从源码启动。

<details>
<summary>从源码启动、离线依赖与项目备份</summary>

Windows x64 用户可下载并解压完整源码，在本地 NTFS 磁盘预留至少 8 GB 空间，双击根目录的 `启动-Dopi.cmd`。首次启动会检查依赖、补齐缺失文件并编译。

| 需要做什么 | 在仓库根目录运行 |
| --- | --- |
| 启动当前版本 | `启动-Dopi.cmd` |
| 更新当前分支后启动 | `启动-Dopi.cmd --update` |
| 只准备环境并编译 | `启动-Dopi.cmd --prepare-only` |
| 开发时热更新 | `启动-Dopi.cmd --dev` |

更新前请保存项目并退出 Dopi。`--update` 适用于已安装 Git 且配置了上游分支的克隆目录，只做快进更新。源码 ZIP 用户请重新下载对应分支。

启动器会查找项目的 `dependencies`、启动入口所在目录和当前用户的 `Downloads`，也支持通过 `OXLYC_DEPENDENCY_DIR` 指定缓存目录。没有匹配的依赖包时会联网下载，支持断点续传和备用地址。使用远端模型仍需网络和对应账号。

移动开发目录前先退出应用，再整体移动 `.runtime`、`dependencies` 和 `oxlyc`。重新启动可修复依赖路径。单独保存在目录外的项目请另行备份。更改默认位置不会搬动已有项目。

分享源码或依赖时请排除整个 `.runtime`。其中的 `electron-user-data` 和 `hermes-home` 可能包含设置、聊天记录和账号凭据。

</details>

## 创作示例

### 01　从一场戏里找出要拍的镜头

把剧本文档拖给画布助手，选择「读剧本」或「拆资产」。想拆分镜，点「拆分镜」并选择已安装的分镜技能。已有分镜表时，可以直接选「铺图片节点」或「铺视频节点」，先排好镜头，再决定生成哪些画面。铺节点本身不会提交图片或视频生成任务。

![画布助手收到《潮汐之门》第三场剧本，显示拆资产、拆分镜和铺节点等操作](oxlyc/docs/screenshots/assistant-script.png)

### 02　记住伊岚在哪一场提起了灯

第 1 场，伊岚身披深色肩甲。到了第 2 场，她手里多了一盏铜灯。打开 **全剧资产库**，对照角色卡上的场次与定稿状态，就能看出哪些造型可以沿用、哪些还要补图。已有的设定图，可以通过「添加资产」补进来。

![全剧资产库按场次列出伊岚的三套造型、守门人和四处场景](oxlyc/docs/screenshots/assets.png)

### 03　把一张图交给助手，试两种运镜

在「设置 → 通用」开启画布助手的宠物模式，把「星穹大殿」图片节点拖给助手，原图会留在画布上。可以从图片反推提示词，带有原提示词的图片节点还可以继续优化。

![画布助手带着星穹大殿参考图，提供优化提示词和反推提示词两种操作](oxlyc/docs/screenshots/assistant.jpg)

> 请写两版五秒运镜。第一版从伊岚肩后跟拍，第二版从水中倒影抬头看穹顶。两版都保留拱门里的行星和冷蓝色水面。先给我看文字，等我选好再生成。

### 04　一次连好一组参考图

框选图片，从**选框右侧的「＋」**拖到视频节点。缩小画布看全局时，加号依然清晰。下图演示连线过程，实际能用几张图取决于模型和参考模式。

![多选图片后拖动选框右侧加号，多条连线汇入同一个视频节点](oxlyc/docs/screenshots/batch-connect.png)

### 05　先看预计消耗，再决定生成几版

将鼠标停在生成按钮上，或用键盘聚焦按钮。支持估价的任务会显示预计总消耗。图中的 **5 Tapies** 仅为示例，实际扣费以服务平台为准。

![生成按钮旁显示所选参数对应的预计消耗](oxlyc/docs/screenshots/cost.png)

**没有报价也可能收费。** 部分任务要先上传参考图或提交内容才能估价。TapNow 参考图会上传到账号的默认画布，其他画布成员可能看到。

[查看估价范围](oxlyc/docs/generation-cost-preview.md)　·　[接入 TapNow](oxlyc/docs/tapnow-integration.md)

### 06　把对白留下，把不需要的声音剪掉

选中视频，点击「分离音频」，就能得到独立的音频节点。多音轨视频可以指定其中一轨，原视频和原声都会保留。

![音频工具栏提供一键净化、去音乐、去噪音和去混响](oxlyc/docs/screenshots/audio-cleanup.png)

- **对白听不清**　用「一键净化」尝试去音乐、降噪。想单独听节奏，展开「更多」提取鼓声或贝斯。首次使用会按需下载处理模型。
- **只想保留一句台词**　在「裁剪音频」里拖动波形两端，试听选段后另存为新音频。图中从第 2 秒剪到第 6 秒，留下了 4 秒。

<p align="center">
  <img src="oxlyc/docs/screenshots/audio-stems.png" width="300" alt="音乐分轨可提取伴奏、鼓声和贝斯">
  <img src="oxlyc/docs/screenshots/audio-trim.png" width="503" alt="裁剪音频窗口中选中四秒，试听后可另存为新音频">
</p>

## 智能体与平台

在 **设置 → 模型与服务** 里按需接入。想讨论分镜，先连一个助手。只想做图或视频，可以直接接入生成平台。已有客户端或平台账号，从「本机智能体与账号」开始。使用密钥或本地模型时，查看「API 与模型」。

### 画布智能体

把参考图交给助手，先让它写出两版运镜。选定一版后，再请支持画布工具的助手创建节点、连接素材。能否看图和操作画布，取决于所选客户端、模型和授权。

<p align="center">
  <img src="oxlyc/docs/media/integrations/agents-1.png" width="276" alt="Hermes 对话与画布操作，Codex 可用 ChatGPT 账号登录，WorkBuddy 通过 CodeBuddy CLI 接入">
  <img src="oxlyc/docs/media/integrations/agents-2.png" width="276" alt="豆包 桌面端或官方 CLI，Gemini 通过 Antigravity 接入，TRAE 个人桌面版或企业 CLI">
  <img src="oxlyc/docs/media/integrations/agents-3.png" width="276" alt="Qoder 连接本机客户端，MiniMax Code 通过官方 CLI 接入，ZCode 连接桌面版与可用模型">
</p>

<details>
<summary>怎样连接助手？</summary>

- **Hermes**　先在「API 与模型」配置文本模型。选择 Hermes 并点击「打开 Hermes 官方页面」，保持 Dopi 运行。可以试着说「看一下当前画布，列出还没连接参考图的视频节点，先别修改」。
- **本机智能体**　在「本机智能体与账号」检查客户端，按提示安装、登录并验证连接。回到画布，在助手对话框里切换。Gemini 通过 Antigravity 接入，TRAE CN 个人桌面版和 TRAE 企业命令行版的接入条件不同。
- **授权范围**　外部助手可能读取你交给它的项目内容。启用能读写项目的工具前，请核对授权范围。涉及未公开的素材时，先确认可以发给所选服务。

</details>

### 图片、视频与声音

用 **RunningHub** 生成伊岚提灯的首帧，连到 **TapNow** 视频节点试一段五秒跟拍。再到 **OiiOii** 做一段没有人声的配乐，或用 **ElevenLabs** 为旁白配音。

<p align="center">
  <img src="oxlyc/docs/media/integrations/media-1.png" width="276" alt="RunningHub 图片、视频与 3D 模型，TapNow 图片、视频与音频，OiiOii 生图、视频与配乐，LibTV 用参考素材生成图片和视频">
  <img src="oxlyc/docs/media/integrations/media-2.png" width="276" alt="即梦 AI 高级会员可接入视频模型，6home 登录账号生成图片和视频，小云雀 连接漫剧画布制作图像和视频，纳逗 Pro 在个人或团队空间创作">
  <img src="oxlyc/docs/media/integrations/media-3.png" width="276" alt="Flova 用文字发起图片或视频任务，Seko 确认策划案后生成视频，天工 · Skywork 生成图片或编辑已有图片，ElevenLabs 为镜头配音、配乐">
</p>

<img src="oxlyc/src/assets/account-login/updream.png" width="22" alt="Updream"> **[Updream](oxlyc/docs/updream-integration.md)**　选择个人或团队空间，把本地项目绑定到已有的 Updream 项目，也可以新建一个。按账号权限使用图片、视频、语音、音乐与文字模型，生成前可查看预计积分。

<img src="oxlyc/src/assets/account-login/doubao.png" width="34" alt="豆包"> **豆包桌面端**　制作视频时，可按模型支持的范围选择时长、画幅和分辨率。查询中断后，若原任务支持「重新拉取」，请先查询原任务，避免重复提交。

<details>
<summary>查看 Updream 接入界面</summary>

![模型与服务中的 Updream 个人或团队空间连接面板](oxlyc/docs/screenshots/updream.png)

</details>

### 模型接口与本地工作流

已有模型密钥，可以直接选对应的服务。已有 **ComfyUI** 工作流，可以把它连进画布。**C-Think AI** 查询中断后，可用「继续查询」追踪保存了编号的任务，避免重复提交。

<p align="center">
  <img src="oxlyc/docs/media/integrations/tools-1.png" width="276" alt="APIMart 用一个密钥调用多种模型，Kie.ai 接入平台提供的生成模型，Agnes AI 文字、图片与视频模型">
  <img src="oxlyc/docs/media/integrations/tools-2.png" width="276" alt="魔搭社区 按账号权限接入模型，火山方舟 Seedream 生图、Seedance 视频，火山豆包语音 用文字调节配音情绪">
  <img src="oxlyc/docs/media/integrations/tools-3.png" width="276" alt="Replicate 把一张图拆成可编辑图层，ComfyUI 在本机运行自定义工作流，C-Think AI 连接本地工作台，续查原任务">
</p>

各平台独立授权和计费，部分功能需要指定会员、密钥或额外安装客户端。图标用于识别服务，商标归各自权利人所有。

[逐项查看接入条件和用途](oxlyc/docs/media/integrations/README.md)　·　[ComfyUI 工作流](oxlyc/docs/comfyui-workflow-integration.md)　·　[估价范围](oxlyc/docs/generation-cost-preview.md)　·　[TapNow 接入](oxlyc/docs/tapnow-integration.md)

## 分镜与画布

### 把六个镜头放在一起看

《霓裳六景》把六张竖图排成一行。先看衣袖从哪边扬起，动作能不能接上，再看整段色彩怎样从青绿过渡到深红。

![《霓裳六景》六个竖屏镜头，竹影、回雪、流云、听澜、惊鸿和余烬](oxlyc/docs/screenshots/vertical-shots.jpg)

- **整理**　在左下角按制作流程或素材类型整理画布，整理后可撤销。
- **聚焦**　选中节点后，无关画面会变成点阵剪影。鼠标悬停可暂时看清原图。
- **截图**　在通用设置启用全局截图热键。框选后点击「选区加入画布」，只保存选区。按 Esc 取消不会新增截图文件。

### 给画布换个背景

右下角的「画布设置 → 动态背景」可以切换或关闭背景。下图是三款背景的静帧，点击图片可放大查看。

| 雨夜霓虹港 | 风过眼睫 | 暮光天使 |
| :---: | :---: | :---: |
| ![霓虹灯与雨夜水面](oxlyc/docs/screenshots/neon-harbor.jpg) | ![发丝与轻落的花瓣](oxlyc/docs/screenshots/daybreak.jpg) | ![暮光天使动态背景预览](oxlyc/public/canvas-scenes/vesper.webp) |

## 版权与使用

> **侵权必究**
>
> 请勿冒充 Dopi 官方发布软件、以作者名义收费或虚构合作关系。对侵犯著作权、侵害标识权益及违反许可分发软件等行为，相关权利人保留依法追究责任的权利。

**个人自用免费，允许合规商用。** Dopi 桌面端代码采用 [GNU AGPL-3.0-only](oxlyc/LICENSE)。第三方模型和算力服务可能另行收费。

| 使用场景 | 需要注意什么 |
| --- | --- |
| 创作与商用 | 个人和企业均可免费运行原版软件。仅使用 Dopi 创作，作品通常无需按 AGPL 发布。商用前请核实素材、字体、音乐及模型服务的授权。 |
| 分发软件 | 保留版权声明与许可证，修改版须注明改动和日期，按协议授权。分发安装包时，须按协议提供完整对应源码。 |
| 提供网络服务 | 若修改版支持远程交互，须显著提供让所有远程交互用户免费获取该版本对应源码的途径。 |

示例作品和品牌标识的权利归各自权利人所有。需要开源许可之外的权利，请事先联系相关权利人。具体以[许可原文](oxlyc/LICENSE)为准。[Hermes](Hermes/LICENSE) 与[第三方组件](oxlyc/docs/licenses/)沿用各自许可。

## 反馈与联系

[报告问题](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E9%97%AE%E9%A2%98%5D%20&body=%3C!--%20%E8%AF%B7%E5%85%88%E6%90%9C%E7%B4%A2%E5%B7%B2%E6%9C%89%E9%97%AE%E9%A2%98%E3%80%82%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E9%81%AE%E4%BD%8F%E5%AF%86%E9%92%A5%E3%80%81%E8%B4%A6%E5%8F%B7%E5%92%8C%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E3%80%82%20--%3E%0A%23%23%23%20Dopi%20%E7%89%88%E6%9C%AC%E5%92%8C%E6%93%8D%E4%BD%9C%E7%B3%BB%E7%BB%9F%0A%0A%0A%23%23%23%20%E5%A4%8D%E7%8E%B0%E6%AD%A5%E9%AA%A4%0A1.%20%0A2.%20%0A%0A%23%23%23%20%E9%A2%84%E6%9C%9F%E7%BB%93%E6%9E%9C%0A%0A%0A%23%23%23%20%E5%AE%9E%E9%99%85%E7%BB%93%E6%9E%9C%E6%88%96%E6%8A%A5%E9%94%99%0A%0A%0A%23%23%23%20%E6%88%AA%E5%9B%BE%EF%BC%88%E5%8F%AF%E9%80%89%EF%BC%89%0A)　·　[提出建议](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E5%BB%BA%E8%AE%AE%5D%20&body=%3C!--%20%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E5%8B%BF%E5%A1%AB%E5%86%99%E4%B8%AA%E4%BA%BA%E4%BF%A1%E6%81%AF%E3%80%81%E5%AF%86%E9%92%A5%E6%88%96%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E5%86%85%E5%AE%B9%E3%80%82%20--%3E%0A%23%23%23%20%E6%83%B3%E5%AE%8C%E6%88%90%E4%BB%80%E4%B9%88%0A%0A%0A%23%23%23%20%E7%8E%B0%E5%9C%A8%E9%81%87%E5%88%B0%E7%9A%84%E5%9B%B0%E9%9A%BE%0A%0A%0A%23%23%23%20%E5%B8%8C%E6%9C%9B%E5%A6%82%E4%BD%95%E6%94%B9%E8%BF%9B%0A)　·　[查看已有反馈](https://github.com/silencerls018/Dopi/issues)

反馈区公开可见。请先搜索相似问题，写明软件版本、系统和复现步骤。发截图前请遮住账号、密钥和未公开的项目内容。

### 定制开发与合作

想为工作室定制动态背景、接入常用平台，或把团队的分镜流程搬进 Dopi？请加微信 **`lc78lc`**，备注 **「Dopi 定制」**。带上一张参考图，或简单说说现在怎么做、最想省掉哪一步。

### 请作者喝杯咖啡

如果 Dopi 让你少花一点时间整理素材，多留一点时间琢磨镜头，欢迎请我喝杯咖啡。支持完全自愿，金额随心。

<p align="center">
  <a href="oxlyc/docs/screenshots/wechat.png"><img src="oxlyc/docs/screenshots/wechat.png" width="218" alt="微信 lc78lc 好友二维码，点击查看原图"></a>　<a href="oxlyc/docs/screenshots/alipay.jpg"><img src="oxlyc/docs/screenshots/alipay.jpg" width="208" alt="支付宝自愿支持作者，点击查看收款码原图"></a>
</p>

<p align="center"><strong>微信联系作者　·　支付宝自愿支持</strong><br><sub>点击二维码可查看原图。定制需求请先用微信沟通。</sub></p>

---

<p align="center"><strong>谢谢你用 Dopi 讲自己的故事。</strong></p>
<p align="center"><a href="https://github.com/silencerls018/Dopi/releases">版本下载</a> · <a href="#创作示例">回看图解</a> · <a href="oxlyc/LICENSE">许可证</a></p>
