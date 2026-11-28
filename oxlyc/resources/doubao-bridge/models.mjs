// Doubao's menu is mode-specific. Read the account's loaded selector catalogue,
// not the historical model of whichever conversation happens to be on screen.
export async function accountModelsFromClient(client) {
  const triggerSelector = '[data-valid-btn="model-select-action-btn"]';
  let opened = false;
  try {
    const readyBy = Date.now() + 5000;
    while (!await client.evaluate(`Boolean([...document.querySelectorAll('${triggerSelector}')].find(item => item.getBoundingClientRect().width > 0 && item.getBoundingClientRect().height > 0))`)) {
      if (Date.now() >= readyBy) throw new Error('豆包模型选择器尚未加载，请等待客户端打开聊天界面后刷新。');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const alreadyOpen = await client.evaluate(`document.querySelector('${triggerSelector}')?.getAttribute('data-state') === 'open'`);
    if (!alreadyOpen) { await client.click(triggerSelector); opened = true; }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const snapshot = await client.evaluate(`(() => {
        const trigger = [...document.querySelectorAll('[data-valid-btn="model-select-action-btn"]')]
          .find(item => item.getBoundingClientRect().width > 0 && item.getBoundingClientRect().height > 0);
        if (!trigger) return null;
        const menu = document.getElementById(trigger.getAttribute('aria-controls'));
        const item = menu?.querySelector('[role="menuitem"][data-slot="dropdown-menu-item"]');
        if (!item) return null;
        const label = (trigger.innerText || '').split('\\n')[0].trim();
        let fiber = item[Object.keys(item).find(key => key.startsWith('__reactFiber'))];
        for (let depth = 0; fiber && depth < 40; depth++, fiber = fiber.return) {
          const props = fiber.memoizedProps;
          const items = props?.config?.model_list?.item_list;
          if (!Array.isArray(items) || !items.length) continue;
          return { current: items.find(row => row.name === label)?.model_item_key || '',
            models: items.map(item => ({ id: item.model_item_key, name: item.name,
              protocol: { key: item.model_item_key, ndt: item.item_id, extraParams: item.model_extra_params ?? {} } })) };
        }
        return null;
      })()`);
      if (snapshot) return normalizeAccountModels(snapshot);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('豆包账号模型配置尚未加载，请等待客户端打开聊天界面后刷新。');
  } finally { if (opened) await client.pressEscape(); }
}

export function normalizeAccountModels(snapshot) {
  const models = [], ids = new Set(), names = new Set();
  for (const row of snapshot.models || []) {
    if (typeof row.id !== 'string' || !row.id || typeof row.name !== 'string' || !row.name
      || row.protocol?.key !== row.id || !Number.isFinite(row.protocol.ndt)) {
      throw new Error('豆包账号模型配置不完整，请刷新检测。');
    }
    if (ids.has(row.id) || names.has(row.name)) throw new Error('豆包账号模型配置有重复项，未自动选择模型。');
    ids.add(row.id); names.add(row.name);
    let extraParams = row.protocol.extraParams ?? {};
    try { if (typeof extraParams === 'string') extraParams = JSON.parse(extraParams); }
    catch { throw new Error('豆包模型路由配置格式不兼容，请更新接入组件。'); }
    if (!extraParams || typeof extraParams !== 'object' || Array.isArray(extraParams)
      || (extraParams.provider_id !== undefined && typeof extraParams.provider_id !== 'string')) {
      throw new Error('豆包模型路由配置格式不兼容，请更新接入组件。');
    }
    models.push({ ...row, protocol: { ...row.protocol, extraParams, provider: extraParams.provider_id || row.protocol.provider || '' }, isDefault: row.id === snapshot.current });
  }
  if (!models.length) throw new Error('豆包账号没有提供模型。');
  return models;
}
