# 两个空节点交替拖动：代码审计

## 后续更正：同一个节点松手后再拖也卡

因此选中切换不是必要条件；淡化滤镜单项试验未改善，不能将它当主因。本轮未继续关闭功能。

重新分析旧录制 `Trace-20260908T011747.json.gz` 的 Browser 主线程（pid 10684，tid 48544，CrBrowserMain），不仅分析 renderer。该进程只有一份 CPU Profile（id 0x1，startTime 22732691079）；逐段累加 timeDeltas，按节点 parent 重建采样栈：

| RunTask 起点（trace 微秒） | 实测持续时间 | 区间样本数 | 栈含 listProjectAssets | 栈含 readAssetSidecarMeta |
| --- | --- | --- | --- | --- |
| 22758480839 | 1782.646ms | 3073 | 3072 | 3004 |
| 22760299139 | 1770.262ms | 3095 | 3082 | 2448 |

主要栈为 `main IPC → listProjectAssets → readAssetSidecarMeta → readFileSync/readFileUtf8`，另有读取项目清单、legacyPromptCoverUrls。计数是采样数，不直接当作函数毫秒数或百分比耗时。两段 RunTask 的持续时间是 trace 实测；这证明旧运行中真实存在秒级主线程素材扫描，非仅静态代码猜测。

旧录制的多数 pointerdown 约1.75–11.51ms，另一次32.96ms；pointerup约6.23–10.34ms。这些不是完整呈现延迟，不能据此宣布拖动正常。没有当前两空节点新录制，不能认定每次同节点卡顿都来自旧录制的长任务，也不能归咎硬件故障。

松手路径另经元素命中测试、位置提交及面板布局恢复；事件日志50ms批量提交，普通保存700ms防抖。下一次按下即使重复选中同节点也重新写 selectedNodeIds；下一次位移重建临时 will-change 图层。存在这些调用不等于已证明它们昂贵，不再混为一个根因。

后续应优先修复有实测证据的素材列表同步全量扫描：避免每页重扫、与面板生命周期解绑，并将耗时文件读取移出主线程同步执行路径；保留素材候选完整性和更新失效机制。仅延长定时器或关闭日志/保存不能解决这个已证实的问题。

用户复现：新项目一个空文本节点、一个空图片节点，交替拖动仍卡。当前审计不更改生产交互；新增一项素材订阅诊断测试，7 项该模块测试通过。未取得这次两空节点操作的新性能录制，下面不能等同于已测得每项耗时。

## 切换路径

1. `nodes/useNodeDragResize.ts` pointerdown：captureHistory → selectNode；尚未跨过位移阈值。
2. `store/canvasNodeActions.ts` selectNode：写入新的 selectedNodeIds 数组，未对重复单选作幂等守卫。选择变化本身不 bumpPersistRevision。
3. `components/GenerationCanvas.tsx` 订阅选区，更新选中集合、关联集合、节点 dimmed/selected；两空节点时图遍历很小。
4. `nodes/BaseGenerationNode.tsx` 条件挂载 composer：取消 A 就卸载 A，选 B 就挂载 B。同一个节点重复拖动不发生这组卸载/挂载。
5. `nodes/NodeGenerationComposer.tsx` 挂载素材订阅、参数控制；图片另挂 PromptEditor。文本不挂 composer 中的 PromptEditor，不能把两种节点所有卡顿都归因于它。
6. `nodes/useComposerViewportPlacement.ts` layout effect 立即读取 stage/node 的 getBoundingClientRect 和 anchor.offsetWidth，可能要求浏览器同步完成布局，再更新 shiftX；ResizeObserver 还会重测。
7. pointermove 跨过阈值：采集预览目标、连线，写 data-dragging，CSS 将刚创建的 composer invisible；后续位移已有 rAF 合并且直接写 DOM，松手才提交位置、事件及持久化修订。

## 确认的额外工作

### 所有项目素材扫描并不随节点缓存

`assets/useAllProjectAssets.ts` 每次 subscribe 都 schedule，80ms 后 projects.listAsync，随后按项目、按页 assets.list。SWR subscription 当前安装实现的引用数降至零立即 dispose，再有消费者则重新 subscribe；保留 data 不等于保留扫描生命周期。A/B 切换如果还有素材库等消费者常驻，则不会因这次切换重建订阅，不能忽略此条件。

诊断测试模拟最后消费者 A → B → A，保留已有素材快照且无素材变更，仍发生三次 projects.listAsync 与三次 assets.list。证明重订阅开销，不证明用户现场每次都走这个条件。

`electron/assets/projectAssetStore.ts:listProjectAssets` 内部同步读项目/提示词，递归收集文件、statSync、读 sidecar 元数据及排序，然后才 slice 分页。500 是返回条数而非扫描条数；多页会重复全量工作。IPC invoke 是异步等待，但没有把这些文件操作移出 Electron 主线程。结果回到渲染端还会合并排序、转换 mention 候选并更新面板。空的当前项目也不限制扫描其他已注册项目。

### 模型列表缓存存在，但面板仍重复空态初始化

`config/modelCatalogCache.ts` 已有模型列表/健康状态缓存；不应声称每次重读模型文件。但 `config/useModelOptions.ts` 每次挂载仍 options=[]、loading=true，随后 effect/Promise 回填缓存，产生额外状态更新。图片 composer 的 references 和 parameters 各挂一份 NodeParameterControls，都会执行同一组模型与自动默认参数 hooks。默认参数写入有守卫，只能说条件满足时写入，不能说每次选中必然保存。

### 样式切换仍存在

generationCanvas.css：非关联节点 opacity=.24、filter=saturate(.55)，正常模式带180ms过渡；选中层级也改变。性能模式关闭过渡，但没有取消根节点淡化滤镜。是否产生昂贵重绘/合成需测量，不能从 CSS 本身推出一秒停顿。

## 已缩小的范围

- 两空节点不需要媒体解码、缩略图生成、大量连线即可复现；这些不是必要条件。
- captureHistory 当前记录日志 barrier，不是每次完整复制画布；超过80条才有日志压缩路径，不符合仅凭节点切换就必现的唯一解释。
- 自动保存订阅 persistRevision，不是 selectedNodeIds；仅选中不直接触发普通自动保存。拖动结束和参数自动修正可能触发；编辑器 blur 另有立即保存路径，未聚焦编辑器的拖动不能直接归因于 blur。
- 单节点每帧 DOM 预览已采用 rAF；不能再笼统说每个 mousemove 都在更新全局 store。
- 远程结果本地化订阅会检查节点，但两个空节点不会发起结果下载。

## 建议验证顺序

先把选中起步与面板创建分开测量（保留即时选中/连线，面板移到松手后的独立阶段），对比 A/A 与 A/B 的 pointerdown、React commit、Layout/Paint。再将素材索引生命周期与选中面板解绑：按需订阅、共享有效快照、变更失效，避免无变更重扫描；主进程分页扫描另行优化。模型列表直接消费快照、共享参数计算为后续项。每项独立对照，不能再把多个开关同时关闭后认定某一个根因。

没有证据要求用户更换 CPU、内存或硬盘，也没有证据宣布所有卡顿已经定位完毕。
