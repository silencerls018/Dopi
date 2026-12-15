# 生成画布 — 代码入口图

> 生成画布采用 React DOM 节点和自研视口。连线由 SVG 和 Canvas 2D 协作绘制。白板节点单独使用 LeaferJS。

> 历史注记：本目录曾名 `generationCanvasV2`——那是旧 `apps/web` monorepo 布局「publish clean workspace」(commit `27ab140`) 带来的残留后缀，树里从无 V1。2026-06-11 已重命名为 `generationCanvas`（无后缀）。

## 子目录职责

| 子目录 | 管什么 | 关键入口 |
|---|---|---|
| **loading/** | 加载与就绪检测 | `GenerationCanvasEntry.tsx` · `observeCanvasReadiness.ts` |
| **components/** | 画布外壳、视口、连线、轻量节点、助手面板 | `GenerationCanvas.tsx` · `useCanvasViewport.ts` · `CanvasEdgeLayer.tsx` · `LightweightGenerationNode.tsx` · `CanvasAssistantPanel.tsx` |
| **nodes/** | 节点渲染与交互 | `BaseGenerationNode.tsx` · `NodeParameterControls.tsx` · `NodeGenerationComposer.tsx` · `useNodeDragResize.ts` · `whiteboard/WhiteboardLeaferCanvas.tsx` |
| **runner/** | 生成请求、任务执行与结果解析 | `generationNodeExecutor.ts` · `generationRunController.ts` · `catalogTaskActions.ts` · `catalogTaskResultParse.ts` |
| **model/** | 图结构、类型、校验、节点元数据 | `generationCanvasTypes.ts` · `generationCanvasSchema.ts` · `graphOps.ts` · `nodeMetaFields.ts` · `generationNodeKinds.ts` |
| **agent/** | 画布助手与本机智能体、工具调用 | `generationCanvasAgentClient.ts` · `nativeCanvasClient.ts` · `generationCanvasTools.ts` · `applyCanvasToolCall.ts` |
| **store/** | Zustand 状态、快照与守卫 | `generationCanvasStore.ts` · `canvasSnapshotNormalizer.ts` · `canvasGuards.ts` |
| **events/** | 手势事件与撤销记录 | `canvasEventEmitter.ts` · `canvasEventReducer.ts` · `canvasUndoJournal.ts` |
| **adapters/** | 素材导入、模型选项、节点图片持久化 | `assetImportAdapter.ts` · `modelOptionsAdapter.ts` · `persistNodeImage.ts` |
| **fixation/** | 定妆卡构造与提示词偏好 | `buildFixationNode.ts` · `characterTurnaroundPromptPreference.ts` · `sceneTurnaroundPromptPreference.ts` |
| **hooks/** | 节点关系 | `useNodeRelationships.ts` |
| **integrations/** | 3D 场景接入 | `scene3d/Scene3DNode.tsx` |
| **stickers/** | 贴纸选择与放置 | `CanvasStickerPicker.tsx` · `useCanvasStickerTool.tsx` |
| **styles/** | 画布与助手样式 | `generationCanvas.css` · `canvasAssistant.css` · `canvasAssistantMessage.css` |

## 按「我要改 X」定位

| 我要改… | 去 |
|---|---|
| 画布整体布局 / 缩放 / 自动 fit | `components/GenerationCanvas.tsx` · `components/useAutoFitOnLoad.ts` · `components/generationCanvasGeometry.ts` |
| 画布手势（拖=平移·Shift=框选·滚轮锚光标）/ 平移性能 | `components/canvasPointerGestureModel.ts`（仲裁真值表）· `useCanvasPointerInteractions.ts`（唯一仲裁点）· `useCanvasViewportGestures.ts` · `useMarqueeSelection.ts` · `useCanvasLiveViewport.ts` / `canvasViewportCommitter.ts`（逐帧变换、实时坐标、降频渲染；大跳转立即刷新裁剪）|
| 深度星空 / 星云视差 | `components/CanvasDepthStarfield.tsx`（订阅实时视口；静态层和闪烁层同帧更新，不跟随降频 React 快照）· `canvasStarfieldRenderer.ts`；回归：`tests/ux/canvas-starfield-camera.e2e.mjs` |
| 节点卡片长相 / 节点内参数控件 | `nodes/BaseGenerationNode.tsx` · `nodes/NodeParameterControls.tsx` · `nodes/InlineParameterBar.tsx` |
| 比例 / 变形 | `nodes/aspectRatio.ts` |
| 连线 / 拖入参考 | `nodes/completeNodeConnection.ts` · `components/CanvasEdgeLayer.tsx` · `components/CanvasEdgeRaster.tsx` · `model/nodeAssetDrop.ts` |
| 生成怎么发出去 / 错误处理 | `runner/generationNodeExecutor.ts` · `runner/generationRunController.ts` · `../observability/classifyError.ts` |
| 助手消息 / 建节点 | `components/CanvasAssistantPanel.tsx` · `components/CanvasAssistantMessage.tsx` · `agent/applyCanvasToolCall.ts` · `agent/plannedNodeMeta.ts` |
| 状态/撤销重做/存盘快照 | `store/generationCanvasStore.ts` · `events/canvasUndoJournal.ts` · `store/canvasSnapshotNormalizer.ts` |
| 节点数据结构 / schema | `model/generationCanvasTypes.ts` · `model/generationCanvasSchema.ts` |
| 定妆卡 | `fixation/buildFixationNode.ts` |

## 相关方案文档

画布/节点的设计与执行计划见 [`docs/archive/plan/INDEX.md`](../../../docs/archive/plan/INDEX.md) §「生成画布 / 节点系统」。
