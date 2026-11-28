import { describe, expect, it } from 'vitest'
import { upgradeProgramDeliverySections } from './programDeliverySectionUpgrade'

const oldFlow = '导演先提交稳定 planVersion 和 parentShotIds，units 可以暂为空，再派表演与美术。导演收到分组后补齐同名 unit 的独立语境。'
const newFlow = '导演首次提交稳定 planVersion、contexts 和 shotBriefs；摄影完成后直接组装。'
const newDirector = '本岗 role=director。payload 包含 contexts、shotBriefs。'
describe('bounded updates inside customized role instructions', () => {
  it('preserves custom asset and communication rules while replacing only the obsolete workflow', () => {
    const before = '# 美术\n不要写罗盘方位。\n' + oldFlow + '\n## 本机资产核对要求\n逐项读回，保留稳定编号。'
    expect(upgradeProgramDeliverySections(before, newFlow)).toBe(before.replace(oldFlow, newFlow))
  })
  it('preserves the director string-id lesson and authored review checklist without a fixed callback', () => {
    const lesson = 'planVersion 全组统一用字符串版本标识（如v1）。被 needs_fields 拒收后按回执 issues 指向的字段修正后重提即可。'
    const before = ['导演自定义空间锚点。', '拿到表演或摄影成果后先读 crew_status 全量实读，用完整清单一次扫完再提修订——一轮一点、多轮往返既慢又容易漏。', '- 台词逐字保留。', oldFlow, '本岗 role=director。payload 包含 units；' + lesson + '每个 unit 交 summary。'].join('\n')
    const after = upgradeProgramDeliverySections(before, newFlow + '\n' + newDirector)!
    expect(after).toContain('导演自定义空间锚点。')
    expect(after).toContain('- 台词逐字保留。')
    expect(after).toContain(lesson)
    expect(after).toContain('不增加例行导演复核回合')
    expect(after).not.toContain('导演收到分组后补齐')
  })
  it('does not rewrite an unknown custom workflow', () => {
    expect(upgradeProgramDeliverySections('我的自定义导演工作流', newFlow + '\n' + newDirector)).toBeNull()
  })
})
