// Validate staged skill fixtures; no production playbook runner is installed.
import type { SkillStage } from '../../electron/skills/skillManifestSchema';

export function orderPlaybookStages(stages: SkillStage[]): SkillStage[] {
  const byId = new Map<string, SkillStage>();
  for (const stage of stages) {
    if (byId.has(stage.id)) throw new Error(`playbook 阶段 id 重复：「${stage.id}」`);
    byId.set(stage.id, stage);
  }
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const stage of stages) indegree.set(stage.id, 0);
  for (const stage of stages) {
    for (const dep of stage.dependsOn ?? []) {
      if (!byId.has(dep)) {
        throw new Error(`playbook 阶段「${stage.id}」依赖了不存在的阶段「${dep}」`);
      }
      indegree.set(stage.id, (indegree.get(stage.id) ?? 0) + 1);
      dependents.set(dep, [...(dependents.get(dep) ?? []), stage.id]);
    }
  }
  // 稳定：按声明顺序取入度为 0 的阶段。
  const ready = stages.filter((s) => (indegree.get(s.id) ?? 0) === 0).map((s) => s.id);
  const ordered: SkillStage[] = [];
  while (ready.length) {
    const id = ready.shift() as string;
    ordered.push(byId.get(id) as SkillStage);
    for (const next of dependents.get(id) ?? []) {
      const left = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, left);
      if (left === 0) {
        // 维持声明顺序插入（找到它在原数组的位置插到 ready 尾部即可，stages 已是声明序）
        ready.push(next);
      }
    }
  }
  if (ordered.length !== stages.length) {
    throw new Error("playbook 阶段存在循环依赖，无法定序");
  }
  return ordered;
}
