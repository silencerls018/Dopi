import type { PromptSyncSetupAction, PromptSyncSetupStatus } from '../shared/promptSyncSetup'
import { loginPromptSync, logoutPromptSync, promptSyncAccountStatus } from './promptSyncAccount'
import { hasPromptGit, installPromptGit } from './promptSyncGitSetup'
import { validatePromptSyncRemote } from './promptSyncTarget'

export async function updatePromptSyncSetup(action: PromptSyncSetupAction): Promise<PromptSyncSetupStatus> {
  const remote = validatePromptSyncRemote(action.remote)
  let downloadOpened = false
  switch (action.kind) {
    case 'install': downloadOpened = !await installPromptGit(); break
    case 'login': await loginPromptSync(remote, action.username, action.token); break
    case 'logout': logoutPromptSync(remote); break
    case 'status': break
    default: throw new Error('未知的仓库设置操作。')
  }
  return { gitInstalled: await hasPromptGit(), ...promptSyncAccountStatus(remote), downloadOpened }
}
