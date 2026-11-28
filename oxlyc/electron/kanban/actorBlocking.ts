import type { CrewContractIssue } from './crewContractTypes';

export type ActorPosition = { actor: string; position: string; facing: string; gaze: string };
export type BlockingChange = { cut_id: string; scene_id?: string; moves?: Array<
  Partial<Omit<ActorPosition, 'actor'>> & { actor: string; action: string }
> };
export type ActorBlockingPlan = {
  schema: 'actor-blocking/v1';
  scenes: Array<{ scene_id: string; geography: string; actors: ActorPosition[] }>;
  changes: BlockingChange[];
};
type Cut = { cut_id: string; duration: unknown };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === 'string' && !!v.trim();

/** CUT ids already determine chronology; sorting unique known change rows is
 * bookkeeping and preserves every authored movement and scene decision. */
export function orderBlockingChanges(value: unknown, cuts: readonly Cut[]): unknown {
  if (!record(value) || !Array.isArray(value.changes)) return value;
  const order = new Map(cuts.map((cut, index) => [cut.cut_id, index]));
  const changes = value.changes as unknown[];
  if (changes.some(change => !record(change) || !nonempty(change.cut_id) || !order.has(change.cut_id))
    || new Set(changes.map(change => (change as Record<string, unknown>).cut_id)).size !== changes.length) return value;
  return { ...value, changes: [...changes].sort((left, right) =>
    order.get((left as Record<string, string>).cut_id)! - order.get((right as Record<string, string>).cut_id)!) };
}

/** Scene coordinates, not screen coordinates. A camera change has no state update.
 * Sparse authored moves are the only way to change an actor's stored position. */
export function parseActorBlocking(value: unknown, cuts: readonly Cut[], issues: CrewContractIssue[], taskId: string): ActorBlockingPlan | null {
  const reject = (message: string, path = 'brief.blocking_plan') => {
    issues.push({ code: 'actor_blocking', path, message, taskId, autoRework: false });
    return null;
  };
  if (!record(value) || value.schema !== 'actor-blocking/v1' || !Array.isArray(value.scenes)
    || !value.scenes.length || !Array.isArray(value.changes)) return reject('站位计划须含 schema="actor-blocking/v1"、非空 scenes 数组和 changes 数组；每场填写 scene_id、geography、actors，静止时 changes=[]。不要新增旁白站位。');
  const scenes = new Map<string, Set<string>>();
  for (const [sceneIndex, scene] of value.scenes.entries()) {
    const scenePath = `brief.blocking_plan.scenes[${sceneIndex}]`;
    if (!record(scene) || !nonempty(scene.scene_id) || scenes.has(scene.scene_id) || !nonempty(scene.geography)
      || !Array.isArray(scene.actors)) return reject('场景须有唯一 scene_id、固定地标 geography 和 actors 数组', scenePath);
    const actors = new Set<string>();
    for (const [actorIndex, actor] of scene.actors.entries()) {
      const actorPath = `${scenePath}.actors[${actorIndex}]`;
      if (!record(actor)) return reject('站位人物必须是对象', actorPath);
      const missing = ['actor', 'position', 'facing', 'gaze'].filter(key => !nonempty(actor[key]));
      if (missing.length) return reject(`站位人物缺少非空字段：${missing.join('、')}`, actorPath);
      if (actors.has(String(actor.actor))) return reject(`场景 ${scene.scene_id} 中 ${actor.actor} 重复；每个实际人物或群体只保留一条站位`, `${actorPath}.actor`);
      actors.add(String(actor.actor));
    }
    scenes.set(scene.scene_id, actors);
  }
  let sceneId = String(value.scenes[0].scene_id);
  let previousIndex = -1;
  for (const [changeIndex, change] of value.changes.entries()) {
    const changePath = `brief.blocking_plan.changes[${changeIndex}]`;
    if (!record(change)) return reject('changes 只能包含明确的换场或人物运动', changePath);
    const index = cuts.findIndex(cut => cut.cut_id === change.cut_id);
    if (index < 0) return reject(`站位变化引用了 cut_plan 中不存在的 ${String(change.cut_id)}；请改用真实 CUT id 或删去过期变化`, `${changePath}.cut_id`);
    if (index <= previousIndex) return reject(`站位变化 ${String(change.cut_id)} 必须按真实 CUT 顺序排列，每个 CUT 至多一条`, `${changePath}.cut_id`);
    previousIndex = index;
    if (change.scene_id !== undefined) {
      if (!nonempty(change.scene_id) || !scenes.has(change.scene_id)) return reject('换场必须指向已有场景，不能用换机位代替人物移动');
      sceneId = change.scene_id;
    }
    if (change.moves !== undefined && !Array.isArray(change.moves)) return reject('moves 必须是数组');
    for (const [moveIndex, move] of ((change.moves ?? []) as unknown[]).entries()) {
      const movePath = `${changePath}.moves[${moveIndex}]`;
      if (!record(move) || !nonempty(move.actor) || !scenes.get(sceneId)?.has(move.actor)) {
        return reject(`${String(change.cut_id)} 的人物 ${record(move) ? String(move.actor) : '(无效项)'} 不在场景 ${sceneId} 的 actors 中；只为实际在场人物写站位`, `${movePath}.actor`);
      }
      if (!nonempty(move.action)) return reject(`${String(change.cut_id)} 的 ${move.actor} 缺少可观察的 action`, `${movePath}.action`);
      if (!['position', 'facing', 'gaze'].some(key => nonempty(move[key]))) {
        return reject(`${String(change.cut_id)} 的 ${move.actor} 至少须改变 position、facing 或 gaze 一项；静止无需写 move`, movePath);
      }
      if (['position', 'facing', 'gaze'].some(key => move[key] !== undefined && !nonempty(move[key]))) {
        return reject(`${String(change.cut_id)} 的 ${move.actor} 不得把 position、facing 或 gaze 写成空值；省略的状态自动继承`, movePath);
      }
    }
  }
  const plan = value as ActorBlockingPlan;
  return { schema: 'actor-blocking/v1', scenes: plan.scenes.map(scene => ({ scene_id: scene.scene_id, geography: scene.geography,
    actors: scene.actors.map(actor => ({ actor: actor.actor, position: actor.position, facing: actor.facing, gaze: actor.gaze })) })),
  changes: plan.changes.map(change => ({ cut_id: change.cut_id, ...(change.scene_id ? { scene_id: change.scene_id } : {}),
    ...(change.moves ? { moves: change.moves.map(move => ({ actor: move.actor, action: move.action,
      ...(move.position !== undefined ? { position: move.position } : {}), ...(move.facing !== undefined ? { facing: move.facing } : {}),
      ...(move.gaze !== undefined ? { gaze: move.gaze } : {}) })) } : {}) })) };
}

const describe = (actors: ActorPosition[]) => actors.map(a => `${a.actor}：位置=${a.position}；身体朝向=${a.facing}；视线=${a.gaze}。`).join('\n');
export function blockingForUnit(plan: ActorBlockingPlan, cuts: readonly Cut[], ids: readonly string[]) {
  const scenes = new Map(plan.scenes.map(scene => [scene.scene_id, { ...scene, actors: scene.actors.map(actor => ({ ...actor })) }]));
  const changes = new Map(plan.changes.map(change => [change.cut_id, change]));
  let scene = scenes.get(plan.scenes[0].scene_id)!;
  let start = '', geography = '', end = '', time = 0;
  let started = false;
  const movement: string[] = [];
  for (const cut of cuts) {
    const change = changes.get(cut.cut_id);
    const included = ids.includes(cut.cut_id);
    if (change?.scene_id) {
      scene = scenes.get(change.scene_id)!;
      if (included && started) movement.push(`${time}秒，转至${scene.geography}\n${describe(scene.actors)}`);
    }
    if (included && !started) { start = describe(scene.actors); geography = scene.geography; started = true; }
    for (const move of change?.moves ?? []) {
      const actor = scene.actors.find(a => a.actor === move.actor)!;
      if (included) movement.push(`${time}—${time + Number(cut.duration)}秒，${move.actor}${move.action}；`
        + `起点：${actor.position}；到达位置：${move.position ?? actor.position}；`
        + `结束朝向：${move.facing ?? actor.facing}；结束视线：${move.gaze ?? actor.gaze}。`);
      for (const key of ['position', 'facing', 'gaze'] as const) if (move[key] !== undefined) actor[key] = move[key]!;
    }
    if (included) { end = describe(scene.actors); time += Number(cut.duration); }
  }
  return { geography, start, end, movement: movement.join('\n') };
}
