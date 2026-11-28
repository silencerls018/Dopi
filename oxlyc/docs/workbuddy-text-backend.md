# WorkBuddy 本机文本后端

设置 → AI 与模型 → 模型连接 → WorkBuddy 本机文本后端。Windows 自动检测运行进程、卸载注册表（包括 DisplayIcon）、PATH 和常见安装位置。也可手动选择 WorkBuddy.exe；显式路径无效时不会切到其他安装。

登录检测使用已安装的 WorkBuddy.exe 以 ELECTRON_RUN_AS_NODE=1 运行其内置 CLI，完成 ACP initialize 和 session/new。探测传入 --verbose，使原生 AgentManager 等待完整产品配置同步，避免提前返回安装包的旧模型；生成通过 --system-prompt-file 同样等待同步。CLI 自行恢复 workbuddy-desktop 共享桌面登录；OXLYC 不提取、复制或保存 WorkBuddy 的账号 token。检测不发送 authenticate 或 session/prompt，不生成内容。检测超时和版本错误显示为检测失败，区别于明确未登录。列表保留原生名称与 ID，同名模型用 ID 区分；不推断限时价格。CLI 返回的模型清单不能证明账号额度或真实生成可用；网络不可用时仍可能由 CLI 返回其回退清单。

私有 `_codebuddy.ai/models/refresh` 仅作可选扩展。本机内置 CLI 2.115.0 不支持它，但标准 session/new 已返回 17 个账号模型；不能因此要求升级客户端。扩展不可用时采用标准会话清单；如果未取得桌面共享配置且返回模型都在安装包目录中，保留清单可能不完整的提示。隔离 CLI 返回安装包目录之外的模型时，已确认其取得额外账号配置，不因缺少可选共享文件报错。真实刷新网络失败、超时和空清单继续提示。

开启后注册一个 WorkBuddy 文本供应商，使用固定的 127.0.0.1:49254/v1 回环端点，并持久化 OXLYC 自己生成的端点 Bearer token。此 token 只保护 OXLYC 本机接口，不是 WorkBuddy 账号凭据。默认关闭；开启不会更改既有文本默认或角色独立配置。点击“设为通用文本默认”可让后续通用调用和跟随通用的角色使用它。

默认模型生成使用 CLI ACP，系统提示通过临时文件传入；保留 print + stream-json 入口供兼容诊断。独立临时工作区和配置目录隔离用户设置、插件与钩子，内置文件/终端工具关闭，只加载本轮 Hermes MCP 建议接口。工具参数先交回 Hermes 执行，真实结果回到原进程续写；不会在 WorkBuddy 中执行生产工具。复用必须匹配完整历史、工具调用 ID、系统提示、模型与安装入口。取消、超时、关闭后端和应用退出会终止自有进程并清理临时载体。

本机验证安装为 WorkBuddy 5.3.8。内置 CLI 路径属于安装包内部布局，升级后需要兼容验证。生成仍使用 WorkBuddy 在线服务和账号额度。当前只支持文本输入，不声明图片输入或所有采样参数可用。
