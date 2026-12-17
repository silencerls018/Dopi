# Updream 接入与验收

## 连接步骤

1. 在 Dopi 打开本地项目，进入「设置 → 模型与服务 → 账号登录 → Updream」。
2. 在 [Updream 密钥管理](https://www.updream.cn/settings?tab=apikeys) 创建用于 `updream cli` 的密钥。个人空间留空团队 ID。团队空间填写对应的数字 ID。
3. 点击「安装并连接」。已有可用组件时点击「验证并连接」。模型按当前账号和空间的权限同步。选择已有的 Updream 项目或新建一个项目，绑定到当前 Dopi 项目。
4. 在画布选择 Updream 模型，按模型支持的模式填写参数。将鼠标移到生成按钮上查看积分。直接点击时若报价还没显示，首次点击只会展开提示。确认后再点生成。

## 功能与边界

- 图片、视频、语音、音乐和文字使用 [官方 CLI](https://www.bilibili.com/aka/cli/) 的项目任务。每次生成在绑定的官方项目中新建节点。已有官方画布不会整图导入 Dopi。文字模型只供画布文字节点使用。
- 官方组件固定在 0.2.0，按 [发布校验清单](https://boss.hdslb.com/updream/cli/0.2.0/SHA256SUMS) 验证 Windows x64、macOS Intel 和 Apple 芯片版本。程序存放在应用设置目录。安装无需用户另外配置开发环境。已有本机版本也要校验后才能使用。
- Dopi 通过系统密钥服务加密保存凭据。目录中只存连接标记。不同账号和团队的项目绑定相互隔离。断开连接不会删除 Updream 项目。
- 报价仅发送模型、数量、画质、声音、参考数量和时长等计费信息。计价时不会上传提示词、素材或文件地址。优先查询平台的账号预估接口。接口不可用时按 [公开计费表](https://www.updream.cn/api/credit/billing/policies) 估算，并注明未计账号优惠。部分自动时长模型按最长时长显示上限。文字等缺少可靠计价依据的任务会提示暂无报价。报价不锁定实际结算价。
- 提交时核对账号、远端项目和最新模型限制，参考文件上传到当前绑定的项目。已提交的任务保留原项目和任务编号。网络中断时先查询原任务，避免重复下单。若提交未获得任务编号，先到官方画布确认。成品下载到原 Dopi 项目。

## 工程验证

使用 `pnpm run build:electron` 和 `pnpm run build:renderer` 构建。运行 `pnpm exec vitest run updream`、`node tests/ux/updream-settings.e2e.mjs` 和 `node tests/ux/generation-cost.e2e.mjs`。

桌面端测试执行 `node tests/ux/updream-desktop.e2e.mjs <当前系统的官方组件路径>`。测试使用隔离目录、临时模拟密钥、本机模拟服务和真实 CLI，验证设置页、报价、五类生成、图像引用、结果入库、任务恢复与退出。测试不向官方提交生成任务，不能确认真实账号的模型权限、专属折扣或最终账单。
