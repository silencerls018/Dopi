# 绿植玻璃画布背景

入口：画布设置 → 动态背景 → 绿植玻璃（试用）。默认关闭；可调整互动强度、水平视角、垂直视角并重置。选择“关闭”或普通背景样式即可恢复。

画布设置左侧的交叉箭头按钮为“随机换特效背景”：每次点击从全部特效背景中随机选择，包含时间的尽头和绿植玻璃，并排除当前正在显示的背景。纯色、点阵和网格不参与随机；性能模式下暂不可用。

`src/visuals/foliageGlassScene.ts` 复用定制版 `authorContactScene.ts` 的程序化叶片、叶脉纹理、枝干、灯光和玻璃后处理。没有二维码、联系账号或登录逻辑，也没有新增素材下载或依赖。场景模块只在启用时动态加载。

节点仍是现有的可编辑节点。背景使用透视相机，编辑平面采用小幅平移视差，不对文字和编辑平面施加透视变形。视差施加在整个 stage 上，节点、连线、选区与 `getBoundingClientRect()` 的坐标原点一起移动；不写节点位置或保存的画布视口。拖拽、连线、输入及悬停节点时冻结当前姿态，避免目标跳动。

背景通过现有 `liveViewport` 订阅平移和缩放，即使自动动效关闭，主动的视口操作仍会重绘背景。有限绿植场景使用有界的深度移动，避免无限平移后进入空场景。

渲染限制为 30 FPS、最多约 160 万绘制像素；页面隐藏、窗口失焦、编辑及遮挡时暂停动效。性能模式卸载场景，退出后恢复偏好。关闭或上下文丢失会移除监听器、观察器和 WebGL 资源，并清除 stage 的展示位移。无法创建 WebGL 时显示静态渐变色及说明。

验证：

- `pnpm exec vitest run src/workbench/generationCanvas/components/canvasFoliagePreference.test.ts src/workbench/generationCanvas/components/canvasAppearancePreference.test.ts src/workbench/generationCanvas/components/canvasViewportCommitter.test.ts`
- `node tests/ux/canvas-foliage.e2e.mjs`：真实 GenerationCanvas 的拖拽距离、连线、提示词输入、缩放、平移、开关、设置保存、减少动态效果、性能模式、4K 像素预算、上下文丢失清理。
- 设置 `DOPI_FOLIAGE_ELECTRON=1` 后运行同一脚本：隔离 Electron 离屏窗口，模拟前台可见及焦点状态；不打开用户项目，不调用模型。此测试不等同于低配电脑性能验收。

测试图片位于 `.artifacts/canvas-foliage` 和 `.artifacts/canvas-foliage-electron`。
