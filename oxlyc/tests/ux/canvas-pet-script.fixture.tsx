import './canvas-pet.fixture'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { scriptProject } from './helpers/canvasScriptProject'

useProjectCanvasStore.setState({canvases:[{id:'garden',name:'花园',createdAt:1,updatedAt:1,
  snapshot:useGenerationCanvasStore.getState().readDocumentSnapshot()}]})
scriptProject('pet-test')
