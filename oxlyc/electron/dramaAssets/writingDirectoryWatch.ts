import fs from 'node:fs'
import type { WebContents } from 'electron'
import { watchCanvasProjectWindow } from '../ai/canvasProjectWindow'

export const writingSkillsChangedChannel = 'oxlyc:drama-assets:writing-skills-changed'

/** All project windows share one collection and one OS watcher. Only list callers receive invalidations. */
export class WritingDirectoryWatch {
  private subscribers = new Map<WebContents, { projectId: string; dispose(): void }>()
  private directory?: string
  private watcher?: fs.FSWatcher
  private timer?: ReturnType<typeof setTimeout>

  observe(sender: WebContents, projectId: string, directory: string) {
    const prior = this.subscribers.get(sender)
    if (prior?.projectId !== projectId) {
      prior?.dispose()
      const dispose = watchCanvasProjectWindow(sender, projectId, () => {
        this.subscribers.delete(sender)
        dispose()
        if (!this.subscribers.size) this.stop()
      })
      this.subscribers.set(sender, { projectId, dispose })
    }
    this.select(directory)
  }

  select(directory: string) {
    if (!this.subscribers.size || (this.watcher && this.directory === directory)) return
    const changed = this.directory !== undefined && this.directory !== directory
    this.stop()
    this.directory = directory
    if (changed) this.notify()
    try {
      const watcher = fs.watch(directory, { recursive: true, persistent: false }, () => this.notify())
      this.watcher = watcher
      watcher.on('error', () => {
        if (this.watcher === watcher) {
          this.stop()
          this.notify()
        }
      })
    } catch { /* Network shares and unavailable folders can still refresh on focus or by button. */ }
  }

  notify() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      for (const sender of this.subscribers.keys()) {
        if (!sender.isDestroyed()) sender.send(writingSkillsChangedChannel)
      }
    }, 200)
  }

  private stop() {
    clearTimeout(this.timer)
    this.watcher?.close()
    this.watcher = undefined
    this.directory = undefined
  }
}
