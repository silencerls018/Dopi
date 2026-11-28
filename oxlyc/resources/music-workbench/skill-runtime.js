const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const REVISION = '08e2151fa02de28a5d6a312b3d575692bf147ad7'
function selectSections(text, prefixes) {
  return text.split(/(?=^#{2,4} )/m).filter(section => prefixes.some(prefix => section.startsWith(prefix))).join('\n')
}
async function loadStageSkills(stage) {
  if (!['proposal', 'search', 'research'].includes(stage)) throw new Error('Unknown music workflow stage')
  const name = stage === 'search' ? 'music-search' : 'music-analysis'
  const sourcePath = `skills/${name}/SKILL.md`
  const content = await fs.readFile(path.join(__dirname, sourcePath), 'utf8')
  return [{ name, stage, content, sourcePath, revision: REVISION, origin: 'upstream-adaptation',
    sha256: createHash('sha256').update(content).digest('hex') }]
}
function skillPrompt(skills) { return skills.map(skill => `\n===== ${skill.name} / SKILL.md =====\n${skill.content}`).join('\n') }
function skillEvidence(skills) { return skills.map(({ name, stage, revision, sha256, sourcePath, origin }) => ({ name, stage, revision, sha256, sourcePath, origin })) }
module.exports = { REVISION, loadStageSkills, skillPrompt, skillEvidence, selectSections }
