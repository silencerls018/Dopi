// 懒加载容错域（审计 A5 根治）。
// 此前全 app 只有 main.tsx 根上一层错误边界：任一懒加载 chunk 失败（构建竞态、
// asar 损坏、增量更新中途、磁盘错误）都把整个工作台拖进根错误页；含 3D 节点的
// 项目甚至从此打不开——可选功能的资源失败不该有这种爆炸半径。
// 本原语把每个 React.lazy 点位包进自己的容错域：
// - 加载失败只降级该区域，兄弟区域照常工作；
// - 工厂自动重试 2 次（指数退避，吃掉瞬时 IO/网络抖动）；
// - 「重试」按钮重建 lazy 实例——React 18 的 lazy 一旦 reject 会永久缓存失败，
//   仅靠 remount 无法恢复，必须换新实例重新 import。
import React from 'react'
import { ChunkErrorBoundary } from './ChunkErrorBoundary'
import { importWithRetry } from './chunkLoad'

/**
 * React.lazy 的容错替身：用法与 `React.lazy(factory)` 相同（外层 Suspense 照旧），
 * 但 chunk 失败只降级本区域、不冒泡到根错误边界拖死整个 app。
 *
 * **关键：lazy 实例必须模块级创建一次**（在返回的组件之外）。一个会立即 suspend
 * 的组件，若在其内部用 useState/useMemo 创建会 suspend 的 lazy，React 在首次渲染
 * suspend 时会丢弃这次渲染的 hook 状态，promise resolve 后重试又重新初始化、新建
 * lazy、新 pending promise → 永久 suspend，app 卡在 loading 打不开（2026-06-13
 * 真机走查实锤，单测抓不到这个 React 树行为）。模块级 lazy 不受组件重渲染影响。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- ComponentType<any> 是 React 组件泛型约束的惯用形态
export function lazyWithChunkBoundary<T extends React.ComponentType<any>>(
  label: string,
  factory: () => Promise<{ default: T }>,
): (props: React.ComponentProps<T>) => React.JSX.Element {
  const Lazy = React.lazy(() => importWithRetry(factory))
  function ChunkGuarded(props: React.ComponentProps<T>): React.JSX.Element {
    return (
      <ChunkErrorBoundary label={label}>
        <Lazy {...props} />
      </ChunkErrorBoundary>
    )
  }
  ChunkGuarded.displayName = `ChunkBoundary(${label})`
  return ChunkGuarded
}
