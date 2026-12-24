import { setActiveWorkbenchProjectSaveTarget } from '../../../src/workbench/project/workbenchProjectSession'

// Exercise the real scene planner, isolating only the persistence service.
export function scriptProject(projectId:string) {
  const host = window as unknown as { savedSceneNames: string[] }
  host.savedSceneNames = []
  setActiveWorkbenchProjectSaveTarget({ projectId, projectName:'离线剧本测试', canPersist:()=>true,
    saveProject: async (id, payload, name) => {
      host.savedSceneNames = (payload.generationCanvases ?? []).map(scene => scene.name)
      return { id, name, createdAt:1, updatedAt:2, version:1, payload }
    },
    onSaved:()=>{},
  })
}
