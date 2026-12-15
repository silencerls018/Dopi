# 画布生成前估价

选中节点后，将鼠标停在生成按钮上，或用键盘聚焦按钮。气泡显示当前设置和生成次数对应的预计总消耗。调整模型、参数或参考图会清掉旧报价。金额和单位由平台返回，实际扣费以平台结算为准。按 Esc 可以收起气泡。

| 平台 | 当前显示范围 | 限制 |
| --- | --- | --- |
| [TapNow](https://docs.tapnow.ai/zh/docs/mcp/use-tapnow-in-other-agents) | 图片、视频与音频的 Tapies | 无参考图的图像和视频先用占位文字查价。参考图上传和按音频内容估价需要用户点击。详见 [TapNow 接入说明](tapnow-integration.md)。 |
| [RunningHub](https://www.runninghub.cn/runninghub-api-doc-cn/api-454850620) | 支持预估价格的标准文生图、文生视频、文生 3D 模型，按接口返回的币种显示 | 不对自定义工作流、带参考素材或无法核实参数的请求猜价。只有接口确认免费次数足够时才显示整批免费。 |
| [OiiOii](https://www.npmjs.com/package/%40oiioii/cli) | 官方工具能按当前模型、分辨率和时长核价的任务，显示积分 | 参考视频时长未知、音频只有每秒单价等情况不显示总价。 |

只有 TapNow 生成按钮使用本次报价作为确认依据。价格上涨、账号或请求内容变动会阻止本次提交。其他两家的估价用于参考，仍按原来的流程生成。平台未提供有效估价时不会将其显示为免费。余额、固定价格表、预计等待时间和已完成任务的账单均不作为本次估价。

## 离线验证

```sh
pnpm exec vitest run electron/catalog/tapnowPricePreview electron/catalog/runninghubPricePreview electron/catalog/oiioiiPricePreview src/workbench/generationCanvas/runner/generationCostRequest
node tests/ux/generation-cost.e2e.mjs
pnpm run build:renderer
pnpm run build:electron
node tests/ux/tapnow-generation-desktop.e2e.mjs
```

桌面测试使用隔离配置和模拟平台。验证真实扣费需单独授权，切勿使用用户素材或账号作为自动化测试输入。
