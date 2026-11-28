export async function openCanvasConnection(page) {
  const button = page.getByRole('button', { name: '智能体连接设置', exact: true })
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
  return page.getByRole('dialog', { name: '智能体连接设置', exact: true })
}
export async function refreshCanvasConnection(page) {
  await openCanvasConnection(page)
  await page.getByRole('button', { name: '刷新本机智能体', exact: true }).click()
  await page.getByRole('button', { name: '关闭连接设置', exact: true }).click()
}
export async function waitCanvasConnection(page, text) {
  const dialog = await openCanvasConnection(page)
  await dialog.getByText(text, { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '关闭连接设置', exact: true }).click()
}
