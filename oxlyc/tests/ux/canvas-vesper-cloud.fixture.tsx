import '../../src/workbench/generation/generationWorkspace.css'

// Media previews require the workspace and canvas host omitted from the standalone node fixture.
const workspace = document.createElement('div')
workspace.className = 'workbench-generation'
workspace.style.cssText = 'position:fixed;inset:0'
const viewport = document.createElement('div')
viewport.className = 'workbench-generation__canvas'
workspace.append(viewport)
document.body.append(workspace)
viewport.append(document.getElementById('root')!)

await import('./canvas-foliage.fixture')
