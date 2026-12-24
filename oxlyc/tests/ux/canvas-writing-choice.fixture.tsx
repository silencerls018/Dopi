import './canvas-native-assistant.fixture'
import { scriptProject } from './helpers/canvasScriptProject'

const host = window as unknown as {
  nativeCanvasFixture: { loadQueueCanvases: () => void }
}

host.nativeCanvasFixture.loadQueueCanvases()
scriptProject('native-fixture')
