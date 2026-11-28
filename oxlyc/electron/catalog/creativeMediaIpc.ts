import { ipcMain, shell } from 'electron'
import { isCreativeProvider } from './creativeMediaContract'
import { boundCreativeProject, creativeProjects, creativeStatus, disconnectCreative, loginFlova, requireCreativeIdentity, saveCreativeKey, selectCreativeProject, syncCreativeModels } from './creativeMediaService'
import { creativeJobViews, confirmSekoPlan } from './creativeMediaJobs'
import { readCreativeJob } from './creativeMediaJobStore'
import { createCreativeProject } from './creativeMediaService'

export function registerCreativeMediaIpc() {
  const provider = (p: unknown) => { if (!isCreativeProvider(p)) throw new Error('未知服务。'); return p }
  ipcMain.handle('oxlyc:creative:status', (_e, p) => creativeStatus(provider(p)))
  ipcMain.handle('oxlyc:creative:login', () => loginFlova())
  ipcMain.handle('oxlyc:creative:key', (_e, p, key) => saveCreativeKey(provider(p), key))
  ipcMain.handle('oxlyc:creative:disconnect', (_e, p) => disconnectCreative(provider(p)))
  ipcMain.handle('oxlyc:creative:sync', (_e, p) => syncCreativeModels(provider(p)))
  ipcMain.handle('oxlyc:creative:projects', (_e, id) => creativeProjects(id))
  ipcMain.handle('oxlyc:creative:select', (_e, input) => selectCreativeProject(input))
  ipcMain.handle('oxlyc:creative:create-project', (_e, input) => createCreativeProject(input))
  ipcMain.handle('oxlyc:creative:jobs', (_e, p, id) => creativeJobViews(provider(p), id))
  ipcMain.handle('oxlyc:creative:confirm', (_e, projectId, jobId, scope) => confirmSekoPlan(projectId, jobId, scope))
  ipcMain.handle('oxlyc:creative:open', async (_e, p, projectId?: string, jobId?: string) => {
    const name = provider(p)
    let target = name === 'skywork' ? 'https://skywork.ai/?openApiKeySetting=1' : name === 'seko' ? 'https://seko.sensetime.com/explore' : 'https://flova.tv/'
    if (jobId && projectId) {
      const job = readCreativeJob(name, jobId)
      if (job.provider !== name || job.projectId !== projectId) throw new Error('任务不属于当前项目。')
      await requireCreativeIdentity(name, job.scope)
      if (name === 'flova') target = job.remote?.url || target
      if (name === 'seko' && job.storyTaskId) target = `https://seko.sensetime.com/seko/creation?id=${encodeURIComponent(job.storyTaskId)}`
    } else if (name === 'flova' && projectId) {
      const scope = await requireCreativeIdentity(name), project = await boundCreativeProject(projectId, scope)
      if (!project.url) throw new Error('官方未返回项目网页地址。')
      target = project.url
    }
    const url = new URL(target)
    const hosts = name === 'flova' ? ['flova.tv', 'www.flova.tv', 'flova.ai', 'www.flova.ai', 'app.flova.ai'] : name === 'seko' ? ['seko.sensetime.com'] : ['skywork.ai']
    if (url.protocol !== 'https:' || url.username || url.password || !hosts.includes(url.hostname)) throw new Error('官方网页地址无法确认。')
    await shell.openExternal(url.href)
  })
}
