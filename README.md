![Dopi V6 · AI 影视创作工作台｜《潮汐之门》伊岚提灯走入月光下的大殿](oxlyc/docs/media/dopi-v6.jpg)

<p align="center"><strong>Dopi 是一款 AI 影视创作软件。在一张画布上排分镜、试运镜、配声音。</strong></p>

<p align="center">
  <a href="https://github.com/silencerls018/Dopi/releases/download/v1.0.0/Dopi-win-x64.exe"><strong>下载 Dopi 1.0.0 正式版 · Windows x64</strong></a> · <a href="https://github.com/silencerls018/Dopi/releases/tag/v1.0.0">更新说明与校验值</a><br>
  <sub>安装程序和应用内显示 0.19.26。已安装该版本的用户无需重装。</sub><br>
  <a href="#快速开始">快速开始</a> · <a href="#创作示例">创作示例</a> · <a href="#智能体与平台">支持的平台</a> · <a href="#版权与使用">许可</a> · <a href="#反馈与联系">反馈与定制</a> · <a href="oxlyc/README.md">English</a>
</p>

<table align="center">
  <tr>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/wechat.png"><img src="oxlyc/docs/media/wechat-contact.svg" width="168" alt="微信加好友"><br><img src="oxlyc/docs/screenshots/wechat-contact-tile.png" width="168" alt="微信联系作者 lc78lc，点击查看原图"></a><br>lc78lc</td>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/alipay.jpg"><img src="oxlyc/docs/media/alipay-support.svg" width="168" alt="支付宝打赏"><br><img src="oxlyc/docs/screenshots/alipay-support-tile.png" width="168" alt="支付宝自愿打赏宇辰，点击查看收款原图"></a><br>宇辰</td>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/co-creator-wechat-pay.jpg"><img src="oxlyc/docs/media/wechat-support.svg" width="168" alt="微信支付打赏"><br><img src="oxlyc/docs/screenshots/wechat-support-tile.png" width="168" alt="微信自愿打赏共创作者九十与你，点击查看收款原图"></a><br>九十与你</td>
  </tr>
</table>

**本次更新**　在本地播放器里用右键拖选波形，循环试听一段音乐。在画布或声音资产库里裁剪时，可以对照原音试听，再另存为新文件。

![《潮汐之门》画布上，伊岚的角色参考图和五个分镜由彩色连线串起](oxlyc/docs/screenshots/canvas.jpg)

《潮汐之门》里，伊岚提灯走进大殿。这一镜，跟在她肩后拍，还是从水中倒影看向穹顶？把同一张参考图连到两个视频节点，两版镜头就能并排比较。

## 快速开始

1. **安装**　下载 [Windows x64 安装包](https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe)，核对[发布页](https://github.com/silencerls018/Dopi/releases/latest)的 SHA-256 后运行。升级前请备份项目并退出旧版。
2. **连接模型**　在「设置 → 模型与服务」接入平台，选择支持参考图的视频模型。
3. **试拍一镜**　新建项目，拖入图片，从图片右侧拉线连到视频节点。写下镜头怎么动，确认时长和费用后再生成。

Dopi 个人自用免费。第三方模型和算力可能收费，未显示估价的任务也可能扣费。旧版更新遇到问题时，可从[版本列表](https://github.com/silencerls018/Dopi/releases)手动下载。

<details>
<summary>从源码启动、更新与备份</summary>

在 Windows x64 的本地 NTFS 磁盘预留至少 8 GB，解压完整源码，双击仓库根目录的 `启动-Dopi.cmd`。首次启动会检查依赖、下载缺失文件并编译。

- `启动-Dopi.cmd --update` 更新后启动。仅适用于已设置上游分支的 Git 克隆，只做快进更新。ZIP 用户请重新下载源码。
- `启动-Dopi.cmd --prepare-only` 只准备环境并编译。开发时用 `启动-Dopi.cmd --dev` 启用热更新。
- 离线依赖可放在 `dependencies`、启动器所在目录或用户的 `Downloads`，也可用 `OXLYC_DEPENDENCY_DIR` 指定目录。远端模型仍需联网。
- 迁移前先退出应用，一起移动 `.runtime`、`dependencies` 和 `oxlyc`，另行备份外部项目。更改默认目录不会移动已有项目。
- **分享源码时排除整个 `.runtime`**，其中可能包含账号凭据、设置和聊天记录。

参与开发前，请阅读[项目约定](oxlyc/CLAUDE.md)和[代码拆分与回归验证要求](oxlyc/docs/coding-standards.md#file-split-rules)。

</details>

## 创作示例

### 从剧本到分镜

在「设置 → 通用」打开「画布助手 · 宠物模式」。把剧本拖给画布助手，选「拆资产」整理角色、场景和道具，或选「拆分镜」调用已安装的分镜技能。

已有分镜表？选「铺图片节点」或「铺视频节点」就能先排好镜头，这一步不会提交生成任务。

<p align="center">
  <img src="oxlyc/docs/screenshots/assistant-script.png" width="610" alt="画布助手收到《第三场》剧本后，显示拆资产、拆分镜和铺节点等操作">
</p>

在**全剧资产库**按场次对照角色造型。伊岚在哪一场提起铜灯、哪套造型已经定稿，一眼就能找到。

![按场次查看伊岚的三套造型、守门人和四处场景](oxlyc/docs/screenshots/assets.png)

### 用同一张图试两种运镜

把「星穹大殿」图片节点拖给画布助手，原图会留在画布上。试着让它写两版运镜。

> 给我写两版五秒运镜。一版从伊岚肩后跟拍，一版从水中倒影抬头看穹顶。都保留拱门里的行星和冷蓝色水面。先给我看文字，等我选好再生成。

![画布助手收到星穹大殿参考图和两版运镜要求](oxlyc/docs/screenshots/assistant.jpg)

需要多张参考图时，框选图片，把选框右侧的「＋」拖到视频节点。能用几张图取决于模型和参考模式。

![从选框右侧拖出连线，将三张参考图接到一个视频节点](oxlyc/docs/screenshots/batch-connect.jpg)

### 提交前看费用和素材去向

将鼠标移到生成按钮上，或用 Tab 键选中它。支持估价的任务会显示预计总消耗。图中 15 Tapies 是三次生成的合计示例，实际扣费以平台为准。

<p align="center">
  <img src="oxlyc/docs/screenshots/cost.png" width="800" alt="生成按钮右侧显示三次生成的预计总消耗">
</p>

部分任务需要先上传素材或提交内容才能估价。[TapNow](oxlyc/docs/tapnow-integration.md) 会将参考图上传到账号的默认画布，其他成员可能看到。使用未公开素材前，请确认有权分享并查看[估价范围](oxlyc/docs/generation-cost-preview.md)。

### 留下想要的那句对白

选中视频，点「**分离音频**」。画布上会新增一个音频节点，原视频和原声都会保留。视频有多条音轨时，选含对白的那一条。

<p align="center">
  <img src="oxlyc/docs/screenshots/audio-split.png" width="505" alt="视频节点工具栏里的分离音频按钮">
</p>

选中新音频节点，点「一键净化」去除配乐、减轻噪声。回声太重时可用「去混响」。首次使用会按需下载模型。

<p align="center">
  <img src="oxlyc/docs/screenshots/audio-cleanup.png" width="660" alt="大殿对白的音频节点，波形上方是一键净化、去音乐、去噪音、去混响和裁剪工具">
</p>

点「更多」右侧的剪刀，打开「**裁剪音频**」。左键点波形试听，按住右键从第 2 秒拖到第 6 秒，就能选中图里这四秒对白。只想剪掉两头的空白，可以点「去首尾静音」。

项目里已有角色时，选择「伊岚」会自动填入「伊岚音色」。试听选段后，点「另存为新音频」保存为 WAV 文件。

<p align="center">
  <a href="oxlyc/docs/screenshots/audio-trim.png"><img src="oxlyc/docs/screenshots/audio-trim.png" width="800" alt="裁剪音频窗口选中第 2 秒到第 6 秒的对白，新音频名称为伊岚音色，点击查看大图"></a>
</p>

<details>
<summary>视频选音轨和音乐分轨有什么区别？</summary>

「选择音轨」列出视频里已有的音轨。图中的对白、配乐和潮声各占一轨，选第一轨就能单独提取对白。

<p align="center">
  <img src="oxlyc/docs/screenshots/audio-tracks.png" width="380" alt="视频原有三条音轨，第一条是伊岚的对白">
</p>

如果声音已经混在一起，可在音频节点的「更多」里提取伴奏、鼓声或贝斯。分轨在本机完成，原音频会保留。

<p align="center">
  <img src="oxlyc/docs/screenshots/audio-stems.png" width="358" alt="音乐分轨菜单中的提取伴奏、去主唱、提取鼓声和提取贝斯">
</p>

</details>

## 智能体与平台

在「设置 → 模型与服务」中，已有客户端或平台账号选「本机智能体与账号」，使用密钥或本地模型选「API 与模型」。接入前请核对账号权限、费用和助手能读写的项目内容。

[查看全部接入方式和要求](oxlyc/docs/media/integrations/README.md) · [Updream](oxlyc/docs/updream-integration.md) · [TapNow](oxlyc/docs/tapnow-integration.md) · [ComfyUI 工作流](oxlyc/docs/comfyui-workflow-integration.md)

<details>
<summary>查看助手、生成平台和本地工作流示例</summary>

**画布助手**　先请助手写两版运镜。选好后，可让支持画布工具的助手创建节点、连接素材。

<p align="center">
  <img src="oxlyc/docs/media/integrations/agents-1.png" width="276" alt="Hermes 对话与画布操作，Codex 可用 ChatGPT 账号登录，WorkBuddy 通过 CodeBuddy CLI 接入">
  <img src="oxlyc/docs/media/integrations/agents-2.png" width="276" alt="豆包 桌面端或官方 CLI，Gemini 通过 Antigravity 接入，TRAE 个人桌面版或企业 CLI">
  <img src="oxlyc/docs/media/integrations/agents-3.png" width="276" alt="Qoder 连接本机客户端，MiniMax Code 通过官方 CLI 接入，ZCode 连接桌面版与可用模型">
</p>

**图片、视频和声音**　用 RunningHub 生成首帧，在 TapNow 试拍跟镜头，再用 ElevenLabs 配音。

<p align="center">
  <img src="oxlyc/docs/media/integrations/media-1.png" width="276" alt="RunningHub 图片、视频与 3D 模型，TapNow 图片、视频与音频，OiiOii 生图、视频与配乐，LibTV 用参考素材生成图片和视频">
  <img src="oxlyc/docs/media/integrations/media-2.png" width="276" alt="即梦 AI 高级会员可接入视频模型，6home 登录账号生成图片和视频，小云雀 连接漫剧画布制作图像和视频，纳逗 Pro 在个人或团队空间创作">
  <img src="oxlyc/docs/media/integrations/media-3.png" width="276" alt="Flova 用文字发起图片或视频任务，Seko 确认策划案后生成视频，天工 · Skywork 生成图片或编辑已有图片，ElevenLabs 为镜头配音、配乐">
</p>

Updream 可关联个人或团队空间，绑定已有项目或新建项目。生成前可查看预计积分。

![Updream 连接设置中的刷新状态、API 密钥和可选团队 ID](oxlyc/docs/screenshots/updream.png)

**模型与工作流**　用密钥接入模型，或用 ComfyUI 运行本地工作流。

<p align="center">
  <img src="oxlyc/docs/media/integrations/tools-1.png" width="276" alt="APIMart 用一个密钥调用多种模型，Kie.ai 接入平台提供的生成模型，Agnes AI 文字、图片与视频模型">
  <img src="oxlyc/docs/media/integrations/tools-2.png" width="276" alt="魔搭社区 按账号权限接入模型，火山方舟 Seedream 生图、Seedance 视频，火山豆包语音 用文字调节配音情绪">
  <img src="oxlyc/docs/media/integrations/tools-3.png" width="276" alt="Replicate 把一张图拆成可编辑图层，ComfyUI 在本机运行自定义工作流，C-Think AI 连接本地工作台，续查原任务">
</p>

</details>

## 分镜与画布

把《霓裳六景》的六个竖屏镜头排成一行，看看舞者的动作能否接上，色彩怎样从青绿转到深红。

![《霓裳六景》六个竖屏镜头并排对照](oxlyc/docs/screenshots/vertical-shots.jpg)

左下角可按制作流程或素材类型整理画布，整理后可撤销。右下角的「画布设置 → 动态背景」可以切换或关闭背景。

| 雨夜霓虹港 | 风过眼睫 | 暮光天使 |
| :---: | :---: | :---: |
| ![雨夜的霓虹倒影](oxlyc/docs/screenshots/neon-harbor.jpg) | ![发丝与花瓣](oxlyc/docs/screenshots/daybreak.jpg) | ![暮光天使](oxlyc/docs/screenshots/vesper.jpg) |

## 版权与使用

Dopi 桌面端采用 [GNU AGPL-3.0-only](oxlyc/LICENSE)。个人和企业均可免费运行原版软件，允许合规商用。

- **创作**　仅使用 Dopi 创作通常无需按 AGPL 发布作品。商用前请核实素材、字体、音乐和模型服务的授权。
- **分发**　保留版权声明和许可证，修改版须注明改动及日期并按协议授权。分发安装包时须按协议提供完整对应源码。
- **网络服务**　修改版若支持远程交互，须显著提供让所有远程用户免费获取该版本对应源码的途径。

示例作品和商标归各自权利人所有。请勿冒充官方收费或虚构授权。[Hermes](Hermes/LICENSE) 和[第三方组件](oxlyc/docs/licenses/)沿用各自许可。

## 反馈与联系

[报告问题](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E9%97%AE%E9%A2%98%5D%20&body=%3C!--%20%E8%AF%B7%E5%85%88%E6%90%9C%E7%B4%A2%E5%B7%B2%E6%9C%89%E9%97%AE%E9%A2%98%E3%80%82%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E9%81%AE%E4%BD%8F%E5%AF%86%E9%92%A5%E3%80%81%E8%B4%A6%E5%8F%B7%E5%92%8C%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E3%80%82%20--%3E%0A%23%23%23%20Dopi%20%E7%89%88%E6%9C%AC%E5%92%8C%E6%93%8D%E4%BD%9C%E7%B3%BB%E7%BB%9F%0A%0A%0A%23%23%23%20%E5%A4%8D%E7%8E%B0%E6%AD%A5%E9%AA%A4%0A1.%20%0A2.%20%0A%0A%23%23%23%20%E9%A2%84%E6%9C%9F%E7%BB%93%E6%9E%9C%0A%0A%0A%23%23%23%20%E5%AE%9E%E9%99%85%E7%BB%93%E6%9E%9C%E6%88%96%E6%8A%A5%E9%94%99%0A%0A%0A%23%23%23%20%E6%88%AA%E5%9B%BE%EF%BC%88%E5%8F%AF%E9%80%89%EF%BC%89%0A)　·　[提出建议](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E5%BB%BA%E8%AE%AE%5D%20&body=%3C!--%20%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E5%8B%BF%E5%A1%AB%E5%86%99%E4%B8%AA%E4%BA%BA%E4%BF%A1%E6%81%AF%E3%80%81%E5%AF%86%E9%92%A5%E6%88%96%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E5%86%85%E5%AE%B9%E3%80%82%20--%3E%0A%23%23%23%20%E6%83%B3%E5%AE%8C%E6%88%90%E4%BB%80%E4%B9%88%0A%0A%0A%23%23%23%20%E7%8E%B0%E5%9C%A8%E9%81%87%E5%88%B0%E7%9A%84%E5%9B%B0%E9%9A%BE%0A%0A%0A%23%23%23%20%E5%B8%8C%E6%9C%9B%E5%A6%82%E4%BD%95%E6%94%B9%E8%BF%9B%0A)　·　[查看已有反馈](https://github.com/silencerls018/Dopi/issues)

反馈公开可见。请附上版本、系统和复现步骤，遮住账号、密钥和私人项目内容。

定制开发、平台接入或团队合作，请加微信 **lc78lc**，备注「Dopi 定制」。

如果 Dopi 帮你拍出了喜欢的镜头，可以用支付宝支持作者，也可以用微信打赏共创作者 **九十与你**。打赏自愿，金额随心。点击二维码可查看原图。

<table align="center">
  <tr>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/wechat.png"><img src="oxlyc/docs/media/wechat-contact.svg" width="168" alt="微信加好友"><br><img src="oxlyc/docs/screenshots/wechat-contact-tile.png" width="168" alt="微信联系作者 lc78lc，点击查看原图"></a><br>lc78lc</td>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/alipay.jpg"><img src="oxlyc/docs/media/alipay-support.svg" width="168" alt="支付宝打赏"><br><img src="oxlyc/docs/screenshots/alipay-support-tile.png" width="168" alt="支付宝自愿打赏宇辰，点击查看收款原图"></a><br>宇辰</td>
    <td align="center" width="33%"><a href="oxlyc/docs/screenshots/co-creator-wechat-pay.jpg"><img src="oxlyc/docs/media/wechat-support.svg" width="168" alt="微信支付打赏"><br><img src="oxlyc/docs/screenshots/wechat-support-tile.png" width="168" alt="微信自愿打赏共创作者九十与你，点击查看收款原图"></a><br>九十与你</td>
  </tr>
</table>
