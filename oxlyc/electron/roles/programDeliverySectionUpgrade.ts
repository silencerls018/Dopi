/** Update only the retired app workflow paragraphs inside a customized role.
 * Other instructions (review checklists, asset policy, message delivery, etc.)
 * remain byte-for-byte intact. Unknown custom workflows stay user owned. */
export function upgradeProgramDeliverySections(before: string, source: string): string | null {
  const oldFlow = /^导演先提交稳定 planVersion 和 parentShotIds，units 可以暂为空[^\r\n]*导演收到分组后补齐同名 unit[^\r\n]*/m
  const flow = source.match(/^导演首次提交稳定 planVersion[^\r\n]*/m)?.[0]
  if (!oldFlow.test(before) || !flow) return null
  let next = before.replace(oldFlow, flow)
  const newDirector = source.match(/^本岗 role=director。[^\r\n]*/m)?.[0]
  if (newDirector) {
    // Preserve the local lesson about string ids and recovery from needs_fields.
    const stringIds = before.match(/planVersion 全组统一用字符串版本标识[^\r\n]*?按回执 issues 指向的字段修正后重提即可。/)?.[0]
    next = next.replace(/^本岗 role=director。[^\r\n]*/m, newDirector + (stringIds ? '\n\n' + stringIds : ''))
    next = next.replace('拿到表演或摄影成果后先读 crew_status 全量实读，用完整清单一次扫完再提修订——一轮一点、多轮往返既慢又容易漏。',
      '派摄影前读 crew_status 复核表演与美术，完整清单一次扫完再提修订。以下摄影检查点提前写入派工要求；摄影完成后程序直接交付，不增加例行导演复核回合。确有缺失、冲突或用户要求时再定向复核。')
    next = next.replace('导演负责联系这些岗位并整合成果，不自行替岗位编造答案。', '导演负责前期创作与岗位协作，摄影完成后程序直接汇总成果，不自行替岗位编造答案。')
  }
  return next
}
