import { resolveManualScene, type ManualScene } from '../../../electron/shared/drama/manualSceneInput'

export type SceneChoice = { ids: string[]; added: ManualScene[]; input: string }

/** A typed scene can be saved directly or added to a multi-selection. Never turn a search into a new scene. */
export function resolveSceneChoice(scenes: readonly ManualScene[], choice: SceneChoice) {
  const known = new Map(scenes.map(scene => [scene.id, scene]))
  const ids = new Set(choice.ids)
  const added = choice.added.filter(scene => ids.has(scene.id))
  const options = new Map(known)
  for (const scene of added) options.set(scene.id, scene)
  let error = ''
  let hint = ''
  if (choice.ids.some(id => !options.has(id)) || added.some(scene => known.has(scene.id))) {
    error = '场次列表有变化，请移除变化的场次后重新选择。'
  } else if (choice.input.trim()) {
    try {
      const { scene, existing } = resolveManualScene(choice.input, [...options.values()])
      hint = ids.has(scene.id) ? '已选中此场次' : (existing ? '关联已有场次 ' : '将新建场次 ') + sceneLabel(scene)
      if (!existing) added.push(scene)
      ids.add(scene.id)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }
  return { ids: [...ids], added, hint, error, options }
}

export function sceneLabel(scene: ManualScene) {
  return !scene.name || scene.id === scene.name ? scene.id : scene.id + ' · ' + scene.name
}
