import { beforeAll, describe, expect, it } from 'vitest'

import i18n from '../../../i18n'
import type { TaskKind, TaskResultDto } from '../../api/taskApi'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { normalizeCatalogTaskResult } from './catalogTaskResultParse'

/**
 * 任务报成功但产物是空的（没文本 / 没视频地址 / 没音频 / 没图片地址）——这四条 message
 * 会经 classifyGenerationError 直接显示在节点错误卡上，所以必须是人话，不能是没解析出来的
 * i18n 键路径。这里按 zh-CN + en 双语锁住：既证键存在，也证语言切换后跟着变。
 */
const succeeded = (kind: TaskKind, raw: unknown = {}): TaskResultDto => ({
  id: 'task-1',
  kind,
  status: 'succeeded',
  assets: [],
  raw,
})

const node = { id: 'node-1' } as GenerationCanvasNode

const CASES: Array<{ label: string; kind: TaskKind; zh: string; en: string }> = [
  { label: '文本', kind: 'chat', zh: '模型任务完成但没有返回文本内容', en: 'The model task finished but returned no text content' },
  { label: '视频', kind: 'text_to_video', zh: '模型任务完成但没有返回视频地址', en: 'The model task finished but returned no video URL' },
  { label: '配音', kind: 'text_to_audio', zh: '配音生成完成但没有返回音频', en: 'Voiceover generation finished but returned no audio' },
  { label: '图片', kind: 'text_to_image', zh: '模型任务完成但没有返回图片地址', en: 'The model task finished but returned no image URL' },
]

describe('normalizeCatalogTaskResult 空产物报错', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  for (const { label, kind, zh, en } of CASES) {
    it(`${label}：zh-CN / en 都给人话而不是键路径`, async () => {
      await i18n.changeLanguage('zh-CN')
      expect(() => normalizeCatalogTaskResult(succeeded(kind), node)).toThrow(zh)

      await i18n.changeLanguage('en')
      expect(() => normalizeCatalogTaskResult(succeeded(kind), node)).toThrow(en)

      await i18n.changeLanguage('zh-CN')
    })
  }

  it('键缺失会退化成键路径——这就是本测试要拦的形状', () => {
    expect(i18n.t('generationCommon.error.noText')).not.toContain('generationCommon.')
  })

  it('同一任务的四张图片保留为主图加三个批次候选', () => {
    const result = normalizeCatalogTaskResult({
      id: 'libtv-task',
      kind: 'text_to_image',
      status: 'succeeded',
      assets: [0, 1, 2, 3].map((index) => ({
        type: 'image' as const,
        url: `oxlyc-local://asset/p/image-${index}.png`,
        assetId: `asset-${index}`,
      })),
      raw: {},
    }, node)
    expect(result.url).toContain('image-0.png')
    expect(result.batchResults?.map((entry) => entry.url)).toEqual([
      'oxlyc-local://asset/p/image-1.png',
      'oxlyc-local://asset/p/image-2.png',
      'oxlyc-local://asset/p/image-3.png',
    ])
    expect(new Set([result.id, ...(result.batchResults || []).map((entry) => entry.id)]).size).toBe(4)
  })
})
