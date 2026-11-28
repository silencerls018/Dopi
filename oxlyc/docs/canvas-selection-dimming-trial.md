# 2026-09-08：仅关闭非选中节点淡化

状态更新（2026-10-04）：按用户要求将 `DISABLE_SELECTION_DIMMING_TRIAL` 改回 `false`，已恢复节点淡化。独立 Electron 验收确认：正常与性能模式下，选中节点及一跳关联节点保持清晰，其他节点不透明度为 0.24；点击空白处取消选择后全部恢复。下文保留当时的诊断记录。

用户授权单项对照。`components/selectionDimmingTrial.ts` 的 `DISABLE_SELECTION_DIMMING_TRIAL=true`，使 GenerationCanvas 为完整/轻量节点统一传入 dimmed=false。正常及性能模式均生效。原 CSS 保留；没有 opacity/filter 状态切换，也不使用 filter:saturate(1) 代替 none。

选中框、关联高亮、连线、节点层级、悬停效果、面板创建、拖动、保存均不改。此前 DRAG_ISOLATION_TRIAL 仍 false。

恢复：将该常量设 false，恢复对应结构测试预期并构建。不要恢复整个历史文件覆盖其他修改。此次是诊断试验，不能称为已解决卡顿。

复测：同一项目、同一模式、两个空节点交替拖动；确认另一节点不再变暗，再观察换节点起步停顿是否变化。
