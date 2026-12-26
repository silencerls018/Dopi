# 暮光星云

画布设置中的 `vesperCloud` 与原来的 `nebula` 星空及 `vesper` 天使共用视口，分别存储用户选择。

## 场景资产

本地试用使用 [Nebula Lab 的 Vesper 场景](https://nebula-lab.atmosphere-engine-25j.pages.dev/#vesper) 的光照数据。使用该场景的公开气体和光照计算函数、种子 9732 与对应主星位置，在制作时计算不同深度的光照和透射率。正式外部分发前应核实这些衍生资产的使用许可。本目录没有收录站点程序。运行时无需联网或启动 WebGPU。

- `public/canvas-scenes/nebula-volume.webp` 存放 4 × 4 共 16 个深度区间，每格为 1024 × 576。由近到远，对应 z 从 1 到 −1。RGB 为压缩的光照，透明通道为透射率。不要用普通图片优化器剥离透明通道、缩放或重排网格。
- `public/canvas-scenes/nebula.webp` 是中性视角的静态封面，供系统减少动态效果、非主画布与 WebGL 不可用时使用。

## 缩放

`renderer.ts` 从现有视口读取原始倍率。星云用它确定三维相机深度，原有插画仍使用幅度受限的缩放参数。背景不监听滚轮或双击。镜头与画布共用同一次插值，越过 100% 时保持连续，反向不累积历史位移。背景自身的缓慢起伏与鼠标视差独立。

在 `oxlyc` 目录运行 `node tests/ux/canvas-vesper-cloud.e2e.mjs` 可验证设置、节点双击、视口和镜头的联动。设置环境变量 `DOPI_ILLUSTRATED_ELECTRON=1` 可使用隔离的 Electron 测试窗口。
