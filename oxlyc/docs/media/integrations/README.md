# Dopi 1.0.0 接入指南

[返回图文首页](../../../../README.md#智能体与平台)　·　[估价范围](../../generation-cost-preview.md)　·　[TapNow 授权](../../tapnow-integration.md)

[下载 Dopi 1.0.0 正式版 · Windows x64](https://github.com/silencerls018/Dopi/releases/download/v1.0.0/Dopi-win-x64.exe)　·　[发布说明与校验值](https://github.com/silencerls018/Dopi/releases/tag/v1.0.0)

安装程序和应用内显示 0.19.26。已安装该版本的用户无需重装。

**从一个镜头开始。** 只想写分镜，先接一个画布助手。已有首帧想试运镜，直接连接支持参考图的视频模型即可。先用一张可以公开的测试图确认结果，再换成正式素材。

打开 **设置 → 模型与服务**。下表的「账号」指「本机智能体与账号」，「接口」指「API 与模型」。CLI 是平台提供的命令行工具。需要安装时，请按设置页的提示操作。可用模型、工具权限、地区和费用取决于平台及账号。

## 画布智能体

接入后，在画布助手里切换。可以先让助手「只列出当前画布的图片节点，等我确认后再操作」。如果模型无法读取图片或操作节点，请先检查模型能力与工具授权。

| 智能体 | 如何连接 |
| --- | --- |
| Hermes | 在「接口」配置文本模型。在画布助手里选择 Hermes，保持 Dopi 打开，通过本机 MCP 连接项目。 |
| Codex | 在「账号」检测客户端，可使用 ChatGPT 账号登录并验证连接。 |
| WorkBuddy | 在「账号」按指引连接 CodeBuddy CLI，完成登录与验证。 |
| 豆包 | 选择桌面端或官方 CLI。CLI 需要团队订阅或企业订阅账号扫码授权。 |
| Gemini | 在「账号」通过 Antigravity 连接。 |
| TRAE | 个人桌面版使用 TRAE CN 3.4.18。企业版使用 TRAE CLI，按对应入口验证。 |
| Qoder | 在「账号」按提示连接本机 Qoder，检查登录状态和模型。 |
| MiniMax Code | 在「账号」通过官方 CLI 连接，按提示登录并验证。 |
| ZCode | 连接桌面版，配置支持工具调用的 API 模型。仅登录桌面版不一定会列出模型。启用工作区 MCP 前请核对项目读写权限。 |

## 图片、视频与声音

| 平台 | 入口 | 适合做什么 |
| --- | --- | --- |
| RunningHub | 接口 | 生成图片、视频和 3D 模型。标准模型使用「企业级-共享」密钥，工作流密钥的用途不同。 |
| TapNow | 账号 | 浏览器授权后同步团队可用的图像、视频和音频模型。参考图会上传到默认画布，该画布的其他成员可能看到。 |
| [Updream](../../updream-integration.md) | 账号 | 用 API 密钥连接个人或团队空间，绑定已有项目或新建一个。按账号权限使用图片、视频、语音、音乐和画布文字模型。提交前核对积分。 |
| 豆包桌面端 | 账号 | 使用客户端账号可用的图片、视频模型。按模型要求选择参考素材与参数。原任务如果可以重新拉取，请先查看结果再决定是否重新生成。 |
| OiiOii | 账号 | 接入后选择图片、视频或音频模型。做配乐时选择支持纯音乐的模型。 |
| LibTV | 账号 | 连接平台账号，选用可用的图片或视频模型，按模型要求添加参考素材。 |
| 即梦 AI | 接口 | 通过官方工具连接支持的高级会员账号，使用会员额度制作视频。 |
| 6home | 接口 | 登录后在画布选择图片或视频模型。上传失败时先确认平台任务记录，再决定是否重试。 |
| 小云雀 | 账号 | 连接账号并绑定漫剧画布，制作图片和视频。 |
| 纳逗 Pro | 账号 | 选择个人或团队空间，生成图片和视频。 |
| Flova | 账号 | 选择项目后用文字发起图片或视频任务。遇到平台确认步骤时，打开原项目继续。 |
| Seko | 账号 | 填写 API 密钥，先查看策划案，再决定是否生成视频。策划阶段也可能消耗积分。 |
| 天工 · Skywork | 账号 | 使用 Skywork 开放接口密钥生成或编辑图片。请单独核对接口额度。 |
| ElevenLabs | 接口 | 选择音色制作旁白，或为画面生成音乐。使用他人声音前请先取得许可。 |

## API 与本地工作流

| 服务 | 如何使用 |
| --- | --- |
| APIMart、Kie.ai | 在「接口」填入对应平台的密钥，再选择该账号可调用的模型。 |
| Agnes AI | 在「接口」连接后，按任务选择文本、图片或视频模型。 |
| 魔搭社区 | 使用平台令牌接入，核对可用模型和额度。 |
| 火山方舟 | 接入 Seedream 图片模型或 Seedance 视频模型。 |
| 火山豆包语音 | 按表单配置语音服务凭据，用文字描述语气和情绪。 |
| Replicate | 配置令牌后，可将图片拆解为可编辑图层。 |
| ComfyUI | 从画布创建 ComfyUI 工作流节点，连接本地服务或按提示安装。工作流依赖的模型和插件需另行准备。 |
| C-Think AI | 连接本机工作台。短暂断连后可按原编号继续查询，未保存编号时请先检查输出文件夹。 |

## 图标来源

项目使用[智能体与账号图标](../../../src/assets/account-login/README.md)、[媒体平台原始图标记录](../../../src/assets/account-login/official-media-icons.json)、[模型服务图标](../../../src/assets/vendor-logos/)、[Hermes 图标](../../../../Hermes/website/static/img/apple-touch-icon.png)及[本地工作台窗口图标](../../../resources/window-icons/)。部分标识来自 [Lobe Icons](../../../src/assets/account-login/LICENSE.lobe-icons)。

其余标识取自各平台网站的图标，随文档保存在本目录。图标仅用于识别对应服务，权利归各自权利人所有。收录不代表官方合作或背书。

[RunningHub](https://www.runninghub.cn/_slivers/static/favicon.ico?v=1.4)　·　[即梦 AI](https://lf3-lv-buz.vlabstatic.com/obj/image-lvweb-buz/common/images/dreamina-v1.ico)　·　[6home](https://createus.6home.cn/assets/images/apple-touch-icon.png)　·　[Replicate](https://static.replicateassets.com/fe/114d4f841eb17ae2b7540df48e048278dbc2285b/favicon-CKiqAkf2.png)　·　[ElevenLabs](https://elevenlabs.io/apple-icon.png?6592732ab34b1d42)　·　[Agnes AI](https://agnes-ai.com/images/biglogo.png)

维护者可在装有 Playwright 和 Chromium 的开发环境中运行 `node catalog.mjs` 重新生成中英文卡片。脚本只读取本地标识。
