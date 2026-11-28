/**
 * 取「这个节点当前选中的模型，在它所接的那条渠道上，实际会发出去的请求体」。
 *
 * 为什么节点需要它：UI 的模式/槽由**模型档案**声明（供应商无关），真正发得出什么由**渠道 mapping**
 * 决定。两者此前只在「点生成那一刻」才对账，于是用户连好参考、切到「全能参考」、点生成才被拒
 * （docs/archive/plan/2026-08-02-reference-unification-and-channel-honesty）。拿到 body 后节点就能提前说实话。
 *
 * 拿不到就返回 null——调用方一律按「不收窄」处理。**宁可少说，也绝不因为查不到就把用户的槽藏掉。**
 */
import React from 'react'
import { selectTaskMapping, type Mapping } from '../../../../../electron/catalog/types'
import { getChannelMappingSnapshot, subscribeChannelMappings } from './channelMappingCache'

/** 从共享目录快照选取当前模型的请求体，不在渲染期间读取 IPC。 */
function readCreateBody(list: Mapping[] | null, vendorKey: string, modelKey: string, taskKind: string): unknown | null {
  if (!vendorKey || !taskKind) return null
  try {
    if (!Array.isArray(list)) return null
    // selectTaskMapping = 主进程选 mapping 的那把尺子本尊（精确 modelKey 优先、再回落无 modelKey 的通配），
    // 直接复用而不是在这儿重写一遍——重写就会有「UI 看 A、生成走 B」的第二种漂移。
    const mapping = selectTaskMapping(list as Mapping[], vendorKey, taskKind as Mapping['taskKind'], modelKey)
    return mapping?.create?.body ?? null
  } catch {
    return null
  }
}

export function useChannelCreateBody(vendorKey: string, modelKey: string, taskKind: string): unknown | null {
  const mappings = React.useSyncExternalStore(subscribeChannelMappings, getChannelMappingSnapshot, () => null)
  return React.useMemo(() => readCreateBody(mappings, vendorKey, modelKey, taskKind), [mappings, vendorKey, modelKey, taskKind])
}
