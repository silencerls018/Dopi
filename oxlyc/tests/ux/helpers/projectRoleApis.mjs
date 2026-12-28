import assert from 'node:assert/strict'

// The desktop tests run with isolated settings. Only the legacy account
// compatibility section exposes the shortcut to project-specific overrides.
export async function openLegacyAccounts(page) {
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  const compatibility = page.locator('[data-native-text-compatibility]')
  await compatibility.locator('summary').click()
  const toggle = compatibility.getByRole('switch', { name: '启用旧版账号接入兼容模式' })
  await page.waitForFunction(() => document.querySelector('[data-native-text-compatibility] input:enabled'))
  if (!await toggle.isChecked()) await toggle.press('Space')
  const accounts = compatibility.locator('[data-legacy-native-accounts]')
  await accounts.waitFor()
  return accounts
}

export async function checkProjectApiShortcut(page, actions) {
  await actions.getByRole('button', { name: '项目角色 API', exact: true }).click()
  await page.locator('[data-project-role-apis] > button[aria-expanded="true"]').waitFor()
  assert.equal(await page.locator('[data-settings-tab="roles"]').count(), 0)
  for (const name of ['模型与服务', 'API 与模型']) {
    assert.equal(await page.getByRole('tab', { name, exact: true }).getAttribute('aria-selected'), 'true')
  }
  await page.getByRole('tab', { name: '本机智能体与账号', exact: true }).click()
}
