![Dopi V6 · AI 影视创作工作台](docs/media/dopi-v6.svg)

<p align="center"><strong>从一张参考图开始，比较两种运镜</strong></p>

<p align="center"><a href="../README.md">完整图解</a> · <a href="../README.md#快速开始">启动指南</a> · <a href="../README.md#智能体与平台">智能体与平台</a> · <a href="CHANGELOG.md">更新日志</a> · <a href="README.md">English</a></p>

![《潮汐之门》的角色参考与五张分镜](docs/screenshots/canvas.jpg)

## 第一个镜头

**[下载 Windows x64 安装包](https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe)**　·　[版本说明与校验](https://github.com/silencerls018/Dopi/releases/latest)　·　[源码启动指南](../README.md#快速开始)

当前安装包未做代码签名。请先核对发布页中的 SHA-256，保存项目并退出旧版，再运行 `Dopi-win-x64.exe`。0.19.19 内置更新使用私有通道，更新请从 [GitHub 发布页](https://github.com/silencerls018/Dopi/releases) 下载。

1. **导入参考图**　新建项目，把主角和场景图片拖进画布。打开左上角的「全剧资产库」，按场次核对角色造型。
2. **试两种运镜**　从同一张图连出两个支持图片参考的视频节点。一个跟着伊岚走进拱门，另一个从水中倒影抬头拍穹顶。
3. **选择平台**　可以用 RunningHub 画首帧、TapNow 生成视频、OiiOii 做配乐，也可接入本地 ComfyUI 工作流。各平台单独接入和计费。

| 全剧资产库 | 画布助手 |
| :---: | :---: |
| ![伊岚的不同造型及使用场次](docs/screenshots/assets.png) | ![把星穹大殿交给宠物，准备询问运镜方案](docs/screenshots/assistant.jpg) |

在「设置 → 通用」启用宠物模式，把节点拖给宠物即可带图提问，节点保留在原位。也可以双击宠物直接聊天。

## 生成前确认

在支持估价的任务上，悬停生成按钮可查看预计消耗。没有报价也可能收费。TapNow 参考图上传后，默认画布的其他成员可能看到。

[查看估价范围](docs/generation-cost-preview.md) · [接入 TapNow](docs/tapnow-integration.md)

## 智能体与平台

**先选一个助手，再接入你要用的生成平台。** 在「设置 → 模型与服务」中，已有客户端或平台账号可以从「本机智能体与账号」开始。使用密钥或本地模型时，打开「API 与模型」。

### 画布智能体

把参考图交给助手，先让它写出两版运镜。选定一版后，再请支持画布工具的助手创建节点、连接素材。能否看图和操作画布，取决于所选客户端、模型和授权。

<p align="center">
  <img src="docs/media/integrations/agents-1.png" width="276" alt="Hermes 对话与画布操作，Codex 可用 ChatGPT 账号登录，WorkBuddy 通过 CodeBuddy CLI 接入">
  <img src="docs/media/integrations/agents-2.png" width="276" alt="豆包 桌面端或官方 CLI，Gemini 通过 Antigravity 接入，TRAE 个人桌面版或企业 CLI">
  <img src="docs/media/integrations/agents-3.png" width="276" alt="Qoder 连接本机客户端，MiniMax Code 通过官方 CLI 接入，ZCode 连接桌面版与可用模型">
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
  <img src="docs/media/integrations/media-1.png" width="276" alt="RunningHub 图片、视频与 3D 模型，TapNow 图片、视频与音频，OiiOii 生图、视频与配乐，LibTV 用参考素材生成图片和视频">
  <img src="docs/media/integrations/media-2.png" width="276" alt="即梦 AI 高级会员可接入视频模型，6home 登录账号生成图片和视频，小云雀 连接漫剧画布制作图像和视频，纳逗 Pro 在个人或团队空间创作">
  <img src="docs/media/integrations/media-3.png" width="276" alt="Flova 用文字发起图片或视频任务，Seko 确认策划案后生成视频，天工 · Skywork 生成图片或编辑已有图片，ElevenLabs 为镜头配音、配乐">
</p>

### 模型接口与本地工作流

已有模型密钥，可以直接选对应的服务。已有 **ComfyUI** 工作流，可以把它连进画布。**C-Think AI** 查询中断后，可用「继续查询」追踪保存了编号的任务，避免重复提交。

<p align="center">
  <img src="docs/media/integrations/tools-1.png" width="276" alt="APIMart 用一个密钥调用多种模型，Kie.ai 接入平台提供的生成模型，Agnes AI 文字、图片与视频模型">
  <img src="docs/media/integrations/tools-2.png" width="276" alt="魔搭社区 按账号权限接入模型，火山方舟 Seedream 生图、Seedance 视频，火山豆包语音 用文字调节配音情绪">
  <img src="docs/media/integrations/tools-3.png" width="276" alt="Replicate 把一张图拆成可编辑图层，ComfyUI 在本机运行自定义工作流，C-Think AI 连接本地工作台，续查原任务">
</p>

各平台独立授权和计费，部分功能需要指定会员、密钥或额外安装客户端。图标用于识别服务，商标归各自权利人所有。

[逐项查看接入条件和用途](docs/media/integrations/README.md)　·　[ComfyUI 工作流](docs/comfyui-workflow-integration.md)　·　[估价范围](docs/generation-cost-preview.md)　·　[TapNow 接入](docs/tapnow-integration.md)

## 版权与使用

**个人自用免费，允许合规商用。** Dopi 桌面端代码采用 [GNU AGPL-3.0-only](LICENSE)。第三方模型和算力服务可能另行收费。

| 使用场景 | 需要注意什么 |
| --- | --- |
| 日常使用 | 个人和企业运行原版软件无需向项目支付许可费。 |
| 作品商用 | 仅使用 Dopi 创作，作品通常无需按 AGPL 发布。请核实素材、字体、音乐和模型服务的商用条款。 |
| 软件分发 | 保留版权声明并附上许可证，修改版须标明改动及日期，按 AGPL 许可发布。分发安装包时，须按协议提供完整对应源码。 |
| 网络服务 | 修改版支持远程交互时，须在显著位置向所有远程交互用户提供免费获取该版本对应源码的途径。 |

**侵权必究。** 代码、示例作品和标识的权利归各自权利人所有。请勿冒充官方发布、虚构合作或假借官方名义收费。对侵权及违反许可的行为，相关权利人保留依法追究责任的权利。

如计划闭源分发或需要超出开源许可范围的权利，请先与相关权利人洽谈授权。以上为使用说明，具体以[许可原文](LICENSE)为准。[Hermes](../Hermes/LICENSE) 和[其他第三方组件](docs/licenses/)沿用各自许可。

## 反馈与联系

[报告问题](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E9%97%AE%E9%A2%98%5D%20&body=%3C!--%20%E8%AF%B7%E5%85%88%E6%90%9C%E7%B4%A2%E5%B7%B2%E6%9C%89%E9%97%AE%E9%A2%98%E3%80%82%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E9%81%AE%E4%BD%8F%E5%AF%86%E9%92%A5%E3%80%81%E8%B4%A6%E5%8F%B7%E5%92%8C%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E3%80%82%20--%3E%0A%23%23%23%20Dopi%20%E7%89%88%E6%9C%AC%E5%92%8C%E6%93%8D%E4%BD%9C%E7%B3%BB%E7%BB%9F%0A%0A%0A%23%23%23%20%E5%A4%8D%E7%8E%B0%E6%AD%A5%E9%AA%A4%0A1.%20%0A2.%20%0A%0A%23%23%23%20%E9%A2%84%E6%9C%9F%E7%BB%93%E6%9E%9C%0A%0A%0A%23%23%23%20%E5%AE%9E%E9%99%85%E7%BB%93%E6%9E%9C%E6%88%96%E6%8A%A5%E9%94%99%0A%0A%0A%23%23%23%20%E6%88%AA%E5%9B%BE%EF%BC%88%E5%8F%AF%E9%80%89%EF%BC%89%0A)　·　[提出建议](https://github.com/silencerls018/Dopi/issues/new?title=%5B%E5%BB%BA%E8%AE%AE%5D%20&body=%3C!--%20%E5%86%85%E5%AE%B9%E5%85%AC%E5%BC%80%EF%BC%8C%E8%AF%B7%E5%8B%BF%E5%A1%AB%E5%86%99%E4%B8%AA%E4%BA%BA%E4%BF%A1%E6%81%AF%E3%80%81%E5%AF%86%E9%92%A5%E6%88%96%E7%A7%81%E4%BA%BA%E9%A1%B9%E7%9B%AE%E5%86%85%E5%AE%B9%E3%80%82%20--%3E%0A%23%23%23%20%E6%83%B3%E5%AE%8C%E6%88%90%E4%BB%80%E4%B9%88%0A%0A%0A%23%23%23%20%E7%8E%B0%E5%9C%A8%E9%81%87%E5%88%B0%E7%9A%84%E5%9B%B0%E9%9A%BE%0A%0A%0A%23%23%23%20%E5%B8%8C%E6%9C%9B%E5%A6%82%E4%BD%95%E6%94%B9%E8%BF%9B%0A)　·　[查看已有反馈](https://github.com/silencerls018/Dopi/issues)

反馈区公开可见。请先搜索相似问题，附上软件版本、系统版本和复现步骤。请勿上传密钥、账号信息或未公开的项目。建议由维护者评估，提交后不会自动改动代码。

<p align="center"><strong>作品交流　·　合作咨询　·　私下反馈</strong></p>
<p align="center">
  <a href="docs/screenshots/wechat.png"><img src="docs/screenshots/wechat.png" width="218" alt="微信 lc78lc 好友二维码，点击查看原图"></a><br>
  微信 <code>lc78lc</code>　请备注「Dopi」
</p>
