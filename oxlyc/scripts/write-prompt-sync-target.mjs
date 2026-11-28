import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const branch = 'prompt-library'
const remote = process.env.OXLYC_PROMPT_SYNC_REMOTE?.trim() || 'https://github.com/silencerls018/oxlyc-prompts.git'
if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(branch) || branch.includes('..') || branch.endsWith('/') || branch.endsWith('.lock')) {
  throw new Error('Cannot embed an invalid prompt sync branch')
}
const url = new URL(remote)
if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
  throw new Error('Prompt sync remote must be a credential-free HTTPS Git URL')
}
const output = path.join(appRoot, 'resources/prompt-library/sync-target.json')
fs.writeFileSync(output, JSON.stringify({ remote: url.href, branch }, null, 2) + '\n')
console.log(`Prompt sync target: ${url.origin}${url.pathname} (${branch})`)
