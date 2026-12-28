import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { unzipSync } from 'fflate'

// Put a pre-feature snapshot on disk before the native library reopens.
// Going through the current import IPC would silently upgrade this fixture.
export function seedLegacyDramaOriginals(projectRoot, bytes) {
  const snapshotPath = path.join(projectRoot, '.oxlyc', 'drama-assets.json')
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
  const key = '.oxlyc/drama-media/' + createHash('sha256').update(bytes).digest('hex') + '.png'
  const original = path.join(projectRoot, key)
  mkdirSync(path.dirname(original), { recursive: true })
  writeFileSync(original, bytes)
  const ref = { projectId: snapshot.projectId, name: 'legacy-upload.png', mediaKey: key, url: 'oxlyc-local://asset/' + snapshot.projectId + '/' + key }
  const { assets } = snapshot.document.library
  const scene = assets.find(a => a.category === 'scene' && !a.archived)
  const prop = assets.find(a => a.category === 'prop' && !a.archived)
  for (const asset of [scene, prop]) snapshot.document.generation[asset.id] = { status: 'ready', selected: ref, history: [ref] }
  snapshot.revision++
  writeFileSync(snapshotPath, JSON.stringify(snapshot))
  const directory = path.join(projectRoot, '全剧资产原图')
  mkdirSync(directory, { recursive: true })
  const occupied = path.join(directory, prop.name + '.png')
  writeFileSync(occupied, 'user-owned file', { flag: 'wx' })
  return { directory, original, occupied, scene, prop, ref, bytes }
}

export async function verifyNamedDramaOriginals({ app, page, library, details, picture, imageFile, alternate, backupFile, legacy }) {
  const revealed = () => app.evaluate(() => globalThis.dramaRevealedImage)
  async function reveal(target) {
    await app.evaluate(() => { globalThis.dramaRevealedImage = undefined })
    await target.click({ button: 'right' })
    const action = library.page().getByRole('menuitem', { name: '浏览源文件', exact: true })
    await action.click()
    await action.waitFor({ state: 'detached' })
    const location = await revealed()
    assert.equal(path.dirname(location), legacy.directory)
    return location
  }
  const assetName = await details.getByLabel('资产名称', { exact: true }).inputValue()
  const caption = details.locator('.drama-choice-caption strong').first()
  const candidateName = await caption.innerText()
  assert.match(candidateName, /-\d+$/)
  const candidatePath = await reveal(picture)
  assert.equal(path.basename(candidatePath), candidateName + '.png')
  assert.deepEqual(readFileSync(candidatePath), readFileSync(imageFile))
  const contents = () => readdirSync(legacy.directory).sort()
  const afterFirst = contents()
  assert.equal(await reveal(picture), candidatePath)
  assert.deepEqual(contents(), afterFirst)

  await details.getByRole('button', { name: candidateName + ' · 选为定稿', exact: true }).click()
  const selected = details.locator('.drama-image-choice[data-image-role="selected"] .drama-preview-picture')
  await selected.waitFor()
  const finalPath = await reveal(selected)
  assert.equal(path.basename(finalPath), assetName + '.png')
  assert.deepEqual(readFileSync(finalPath), readFileSync(imageFile))
  await details.getByRole('button', { name: '添加候选图', exact: true }).click()
  await details.getByLabel('上传本地文件', { exact: true }).setInputFiles(alternate)
  const alternative = details.locator('.drama-image-choice[data-image-role="candidate"] .drama-choice-caption strong')
  const alternateName = await alternative.innerText()
  await details.getByRole('button', { name: '关闭资产详情', exact: true }).click()
  await library.getByRole('button', { name: '资产档案', exact: true }).click()
  await library.getByRole('button', { name: '总览', exact: true }).click()
  await library.getByRole('region', { name: '资产总览', exact: true }).waitFor()

  async function prepareAll() {
    const dismiss = library.getByRole('button', { name: '关闭提示', exact: true })
    if (await dismiss.isVisible()) await dismiss.click()
    await app.evaluate(() => { globalThis.dramaRevealedImage = undefined })
    await library.locator('summary', { hasText: '资产库管理' }).click()
    await library.getByRole('button', { name: '整理全部原图', exact: true }).click()
    await library.getByRole('status').filter({ hasText: '「全剧资产原图」已整理 4 张。' }).waitFor()
    assert.equal(path.dirname(await revealed()), legacy.directory)
  }
  await prepareAll()
  assert.deepEqual(readFileSync(path.join(legacy.directory, legacy.scene.name + '.png')), legacy.bytes)
  assert.equal(readFileSync(legacy.occupied, 'utf8'), 'user-owned file')
  const afterBulk = contents()
  await prepareAll()
  assert.deepEqual(contents(), afterBulk)

  const propCard = library.locator('[id="drama-card-' + legacy.prop.id + '"]')
  const propPicture = propCard.locator('.drama-art img')
  await propPicture.evaluate(img => img.decode())
  assert.equal(await propPicture.getAttribute('src'), legacy.ref.url)
  const safePath = await reveal(propPicture)
  assert.notEqual(safePath, legacy.occupied)
  assert.ok(path.basename(safePath).startsWith(legacy.prop.name))
  assert.deepEqual(readFileSync(safePath), legacy.bytes)
  await propPicture.hover()
  await library.page().keyboard.press('Space')
  const viewer = library.page().locator('.image-preview-dialog[open]')
  assert.equal(await reveal(viewer.locator('img')), safePath)
  await library.page().keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  assert.deepEqual(contents(), afterBulk)
  assert.deepEqual(readFileSync(legacy.original), legacy.bytes)
  console.log('Verified named source files for uploaded candidates and finals, repeat reveals, bulk preparation, legacy hash references and user file collisions.')

  await app.evaluate((_, file) => { globalThis.dramaBackupFixture = file }, backupFile)
  await library.locator('summary', { hasText: '资产库管理' }).click()
  await library.getByRole('button', { name: '备份资产库', exact: true }).click()
  await library.getByRole('status').filter({ hasText: '已导出全剧资产库及图片。' }).waitFor()
  const archive = unzipSync(readFileSync(backupFile))
  const pictures = Object.keys(archive).filter(name => name.startsWith('media/'))
  assert.equal(pictures.length, 3, 'The two legacy assets share one image')
  for (const [name, file] of [[assetName, imageFile], [alternateName, alternate]]) {
    assert.deepEqual(Buffer.from(archive['media/' + name + '.png']), readFileSync(file))
  }
  const restored = await page.evaluate(async () => {
    const api = window.oxlycDesktop
    const id = 'restore-named-originals'
    await api.projects.create({ id, name: '旧资产图命名恢复验收', payload: {} })
    const result = await api.dramaAssets.backup(id, true)
    if (result.canceled) throw Error('Backup restore was canceled')
    return { project: await api.projects.read(id), snapshot: await api.dramaAssets.read(id) }
  })
  const doc = restored.snapshot.document
  const character = doc.library.assets.find(a => a.name === assetName)
  const versions = doc.generation[character.id]
  assert.deepEqual(readFileSync(path.join(restored.project.lastKnownRootPath, versions.selected.mediaKey)), readFileSync(imageFile))
  const candidate = versions.history.find(ref => ref.mediaKey !== versions.selected.mediaKey)
  assert.deepEqual(readFileSync(path.join(restored.project.lastKnownRootPath, candidate.mediaKey)), readFileSync(alternate))
  for (const asset of [legacy.scene, legacy.prop]) {
    const selected = doc.generation[asset.id].selected
    assert.equal(selected.projectId, restored.project.id)
    assert.equal(selected.mediaKey, legacy.ref.mediaKey)
    assert.deepEqual(readFileSync(path.join(restored.project.lastKnownRootPath, selected.mediaKey)), legacy.bytes)
  }
  console.log('Verified readable ZIP entries, deduplicated originals and restored current and candidate image bytes.')
}
