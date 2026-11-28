/** Apply the requested handoff policy, preserving customized creative instructions. */
export function upgradeDialoguePauseSection(before: string, source: string): string | null {
  const sectionPattern = /## 台词前后的停顿与切点参考\r?\n[\s\S]*?(?=\r?\n## |$)/;
  const section = source.match(sectionPattern)?.[0];
  if (!section) return null;
  return sectionPattern.test(before)
    ? before.replace(sectionPattern, section)
    : `${before.trimEnd()}\n\n${section}\n`;
}

export function upgradeCrewHandoffSection(before: string, source: string): string | null {
  const heading = '## 交接资料与原文读取';
  const section = source.match(/## 交接资料与原文读取\r?\n[\s\S]*?(?=\r?\n## |$)/)?.[0];
  if (!section) return null;
  let next = before.replace('原文逐字存为 `script/scene-NN-场名.md`；导演理解与调度存为 `deliveries/scene-NN-导演理解与调度.md`；各岗成果按 `deliveries/scene-NN-岗位名.md` 交付。',
    '原文保留程序存档或已有文件；完整导演及各岗成果通过正式交付保存，派工引用固定版本。');
  next = next.replace('派工私信里写明这些完整路径，私信只给关键结论摘录，摄影等下游岗位按路径直接读取前岗真实成果，不靠转述。',
    '派工私信给本岗要求与 handoffId，下游读取完整真实成果，不靠摘要转述。');
  next = next.includes(heading)
    ? next.replace(/## 交接资料与原文读取\r?\n[\s\S]*?(?=\r?\n## |$)/, section)
    : `${next.trimEnd()}\n\n${section}\n`;
  const lighting = source.match(/## 布光参考（按需）\r?\n[\s\S]*?(?=\r?\n## |$)/)?.[0];
  if (lighting) next = next.includes('## 布光参考（按需）')
    ? next.replace(/## 布光参考（按需）\r?\n[\s\S]*?(?=\r?\n## |$)/, lighting)
    : `${next.trimEnd()}\n\n${lighting}\n`;
  return next;
}
