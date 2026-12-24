import assert from 'node:assert/strict'

export const currentSceneName = page => page.locator('.workbench-current-scene .canvas-scene-switcher__name')
const sceneMenu = page => page.locator('.canvas-scene-menu')
const episodeKey = number => number === null ? 'other' : 'episode:' + number
export const episodeButton = (page, number) =>
  page.locator(`.canvas-scene-switcher [data-episode="${episodeKey(number)}"]`)

async function pickChoice(menu, item) {
  const footer = menu.locator('footer')
  if (!await item.count() && await footer.count()) {
    await menu.getByRole('dialog').press('Home')
    const next = footer.getByRole('button').last()
    const current = footer.locator('[aria-current=true]')
    while (!await item.count() && await next.isEnabled()) {
      const previous = await current.innerText()
      await next.click()
      assert.notEqual(await current.innerText(), previous, 'Page control must advance the visible choices')
    }
  }
  await item.click()
}

export async function openSceneMenu(page, episode) {
  const menu = sceneMenu(page)
  const button = episodeButton(page, episode)
  const directory = page.locator('.canvas-scene-switcher [data-scene-action="directory"]')
  await button.or(directory).first().waitFor()
  if (await button.isVisible()) await button.click()
  else {
    await directory.click()
    await pickChoice(menu, menu.locator(`[data-choice="${episodeKey(episode)}"]`))
  }
  await menu.waitFor()
  return menu
}

export async function closeSceneMenu(page) {
  await page.locator('.canvas-scene-switcher > button[aria-expanded=true]').click()
  await sceneMenu(page).waitFor({ state: 'hidden' })
}

export async function switchCanvasScene(page, episode, name) {
  const menu = await openSceneMenu(page, episode)
  await pickChoice(menu, menu.getByRole('menuitem', { name, exact: true }))
  await menu.waitFor({ state: 'hidden' })
}

export async function createNextCanvasScene(page, episode, expected) {
  const menu = await openSceneMenu(page, episode)
  await menu.locator('[data-scene-action="create"]').click()
  assert.equal(await menu.locator('input[name="name"]').inputValue(), expected)
  await menu.locator('button[type="submit"]').click()
  await menu.waitFor({ state: 'hidden' })
  await currentSceneName(page).filter({ hasText: expected }).waitFor()
  assert.equal(await currentSceneName(page).textContent(), expected)
}
