// Playwright _electron 冒烟 e2e（规则 13/14）—— 可断言、可重复、零额度。
// 启动构建产物 → 断言主链路的关键 UI 真实渲染（项目库 → 开项目 → 画布工具栏/导出入口）。
// 任一断言失败即抛错、非零退出（CI-ready）。不触发真实 AI 生成/导出（不花额度）。
//
// 用法：pnpm run build && pnpm run test:e2e
import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-smoke-e2e-'))
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
mkdirSync(projectsDir, { recursive: true })

let passed = 0
function assert(cond, label) {
  if (!cond) throw new Error(`SMOKE FAIL: ${label}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

async function findCanvasBlankPoint(page) {
  return page.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    if (!(stage instanceof HTMLElement)) return null
    const rect = stage.getBoundingClientRect()
    for (let y = rect.top + 80; y < rect.bottom - 80; y += 80) {
      for (let x = rect.left + 80; x < rect.right - 80; x += 80) {
        const hit = document.elementFromPoint(x, y)
        if (!hit || !stage.contains(hit)) continue
        if (hit.closest('.generation-canvas-v2-node, .generation-canvas-v2-node__composer, button, input, textarea, [role="menu"]')) continue
        return { x, y }
      }
    }
    return null
  })
}

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', `--user-data-dir=${userDataDir}`],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_E2E: '1',
    OXLYC_E2E_SMOKE: '1',
    OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: userDataDir,
    OXLYC_SETTINGS_DIR: userDataDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await win.waitForTimeout(1500)

  // 1) 主进程启动 + 渲染层加载（runtime.ts 拆分后的回归底线）
  assert((await win.title()).toLowerCase().includes('oxlyc'), '窗口标题含 oxlyc')

  // 1b) 内置模型 seed 在启动时生效（ensureBuiltinModelSeeds）——Seedance 开箱在目录里、带 archetypeId。
  const seed = await win.evaluate(() => {
    const mc = window.oxlycDesktop?.modelCatalog
    if (!mc) return { ok: false }
    const seedance = mc.listModels({ kind: 'video', enabled: true }).find((m) => m.modelKey === 'bytedance/seedance-2')
    return {
      ok: true,
      hasKie: mc.listVendors().some((v) => v.key === 'kie'),
      archetypeId: seedance?.meta?.archetypeId ?? null,
      hasMapping: mc.listMappings().some((mp) => mp.vendorKey === 'kie' && mp.taskKind === 'image_to_video'),
    }
  })
  assert(seed.ok && seed.hasKie, '启动后目录里有内置 kie vendor（seed 生效）')
  assert(seed.archetypeId === 'seedance-2', 'Seedance 模型在位且 meta.archetypeId=seedance-2')
  assert(seed.hasMapping, '(kie, image_to_video) mapping 在位')

  // 2) 项目库渲染（渲染 → IPC listProjects → projects/repository 真实数据）
  // 空库与有项目走同一套布局：主入口动作卡片「新建空白项目」恒在（hero 介绍首屏已删）。
  await win.getByText('项目库', { exact: false }).first().waitFor({ timeout: 8000 })
  const primaryCard = win.locator('[data-variant="primary"]', { hasText: '新建空白项目' })
  assert((await primaryCard.count()) > 0, '项目库主入口动作卡片「新建空白项目」可见')

  // 3) 开项目 → 工作台画布（开项目 → readProject/资产 → 画布挂载）
  // 首次空库会自动打开风格引导；「跳过」本身会创建并打开空白项目。
  // 非首次启动则优先打开已有项目卡（不污染库），仍为空时走主入口。
  const firstRunSkip = win.getByRole('button', { name: '跳过', exact: true }).first()
  if ((await firstRunSkip.count()) > 0 && (await firstRunSkip.isVisible())) {
    await firstRunSkip.click()
  } else {
    const projectCard = win.locator('[data-project-card]').first()
    if ((await projectCard.count()) > 0) {
      await projectCard.click()
    } else {
      await win.getByText('新建空白项目', { exact: false }).first().click()
    }
  }
  await win.waitForTimeout(2500)
  // 「导出」在控件层级梳理（U 系列）里拆成诚实的「去出片」跳转钮（预览页隐藏，真导出=预览页「导出 MP4」）
  for (const name of ['画布', 'BOT 模式', '创作', '设置']) {
    assert(await win.getByRole('button', { name, exact: false }).first().isVisible(), `工作台工具栏「${name}」可见`)
  }
  assert(/projectId=/.test(win.url()), '工作台 URL 含 projectId')

  // 4) 生成画布 composer：超长提示词必须在编辑区内部滚动、底栏生成钮永远可点
  //（回归 2026-07-15：滚动容器无高度上限 → 长 prompt 溢出盖住底栏，提交钮点不到）。
  await win.getByRole('button', { name: '画布', exact: true }).first().click()
  await win.waitForTimeout(800)
  // 左栏素材入口已替换为后来加入的「浏览全部素材」，不再渲染旧素材库内容。
  const assetRailButton = win.getByRole('button', { name: '素材库' }).first()
  await assetRailButton.click()
  const fullAssetBrowser = win.getByRole('region', { name: '浏览全部素材' })
  await fullAssetBrowser.waitFor({ state: 'visible' })
  assert(await fullAssetBrowser.getByRole('button', { name: '图片', exact: true }).isVisible(), '左栏素材入口显示全量素材分类浏览器')
  assert(await fullAssetBrowser.getByLabel('素材大小').isVisible(), '左栏全量素材浏览器提供缩略图尺寸调节')
  await assetRailButton.click()

  // 左侧常驻创建条已收口为画布右键菜单（2026-08-28 快照）；按当前真实入口创建图片节点。
  const imageMenuPoint = await findCanvasBlankPoint(win)
  if (!imageMenuPoint) throw new Error('SMOKE FAIL: 找不到创建图片节点的画布空白点')
  await win.mouse.click(imageMenuPoint.x, imageMenuPoint.y, { button: 'right' })
  const addImageNode = win.locator('button[aria-label="添加图片节点"]').first()
  await addImageNode.waitFor({ timeout: 5000 })
  await addImageNode.click()
  const composer = win.locator('.generation-canvas-v2-node__composer-card').first()
  await composer.waitFor({ timeout: 5000 })
  const longPrompt = Array.from(
    { length: 14 },
    (_, i) => `第${i + 1}段：超长提示词溢出回归压测，逐行填满编辑区直到超过卡片高度上限，验证底栏不被盖住。`,
  ).join('\n')
  const promptInput = composer.locator('.generation-canvas-v2-node__prompt-input').first()
  await promptInput.click()
  await promptInput.fill(longPrompt)
  await win.waitForTimeout(500)
  // 画布平移：把 composer 拉进「AppBar 之下、窗口底之上」的可视带（节点落点随机，卡可能伸出窗口
  // → elementFromPoint 打在视口外恒 null，误报被挡）。wheel 落在远离卡片的空白区。
  for (let i = 0; i < 6; i++) {
    const box = await composer.boundingBox()
    if (!box) break
    const vp = await win.evaluate(() => ({
      w: window.innerWidth,
      h: window.innerHeight,
      appbarBottom: document.querySelector('.oxlyc-appbar')?.getBoundingClientRect().bottom ?? 0,
    }))
    let dy = 0
    if (box.y < vp.appbarBottom + 8) dy = box.y - (vp.appbarBottom + 8)
    else if (box.y + box.height > vp.h - 16)
      dy = Math.min(box.y + box.height - (vp.h - 16), box.y - (vp.appbarBottom + 8))
    if (Math.abs(dy) < 4) break
    await win.mouse.move(vp.w - 80, Math.max(vp.appbarBottom + 40, 200))
    await win.mouse.wheel(0, dy)
    await win.waitForTimeout(250)
  }
  const composerCheck = await composer.evaluate((card) => {
    const editorEl = card.querySelector('.generation-canvas-v2-node__prompt-input')
    let scroller = editorEl
    while (scroller && scroller !== card && !/(auto|scroll)/.test(window.getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement
    const scrolls = Boolean(scroller && scroller !== card && scroller.scrollHeight > scroller.clientHeight)
    const btn = card.querySelector('button[aria-label="生成素材"], button[aria-label="重新生成"]')
    const r = btn?.getBoundingClientRect()
    const hitEl = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
    return { scrolls, btnClickable: Boolean(btn && hitEl && (btn === hitEl || btn.contains(hitEl))) }
  })
  assert(composerCheck.scrolls, '超长提示词在编辑区内部滚动（不撑爆卡片）')
  assert(composerCheck.btnClickable, '超长提示词下生成钮 hit-test 可点（底栏未被溢出文字盖住）')

  // 4b) 鼠标悬停节点文本框即独占滚轮：无需焦点，滚到边界也不能把画布带走；移出后恢复。
  await promptInput.evaluate((editor) => editor.blur())
  const hoveredWheelState = await promptInput.evaluate((editor) => {
    const surface = editor.closest('[data-canvas-text-scroll="true"]')
    let scroller = editor
    const card = editor.closest('.generation-canvas-v2-node__composer-card')
    while (scroller && scroller !== card && !/(auto|scroll)/.test(window.getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement
    if (scroller) scroller.scrollTop = scroller.scrollHeight
    const canvas = document.querySelector('.generation-canvas-v2__canvas')
    const scrollRect = scroller?.getBoundingClientRect()
    return {
      surfaceFocused: Boolean(surface?.contains(document.activeElement)),
      canvasTransform: canvas?.getAttribute('style') || '',
      wheelPoint: scrollRect ? { x: scrollRect.left + scrollRect.width / 2, y: scrollRect.top + scrollRect.height / 2 } : null,
    }
  })
  if (!hoveredWheelState.wheelPoint) throw new Error('SMOKE FAIL: 找不到提示词滚动框几何位置')
  await win.mouse.move(hoveredWheelState.wheelPoint.x, hoveredWheelState.wheelPoint.y)
  await win.mouse.wheel(0, 480)
  await win.waitForTimeout(250)
  const transformAfterFocusedWheel = await win.locator('.generation-canvas-v2__canvas').getAttribute('style')
  assert(!hoveredWheelState.surfaceFocused, '提示词编辑面未获得焦点')
  assert(
    transformAfterFocusedWheel === hoveredWheelState.canvasTransform,
    '仅悬停提示词框并滚到底后继续滚，画布保持不动',
  )

  const blankPoint = await findCanvasBlankPoint(win)
  if (!blankPoint) throw new Error('SMOKE FAIL: 找不到可点击的画布空白点')
  await win.mouse.click(blankPoint.x, blankPoint.y)
  await win.waitForTimeout(100)
  const afterOutsideClick = await win.evaluate(() => ({
    textSurfaceFocused: Boolean(document.activeElement?.closest?.('[data-canvas-text-scroll="true"]')),
    canvasTransform: document.querySelector('.generation-canvas-v2__canvas')?.getAttribute('style') || '',
  }))
  await win.mouse.move(blankPoint.x, blankPoint.y)
  await win.mouse.wheel(0, 160)
  await win.waitForTimeout(250)
  const transformAfterCanvasWheel = await win.locator('.generation-canvas-v2__canvas').getAttribute('style')
  assert(!afterOutsideClick.textSurfaceFocused, '文本框外不保留文本焦点')
  assert(transformAfterCanvasWheel !== afterOutsideClick.canvasTransform, '鼠标移出文本框后滚轮恢复平移画布')

  // 5) 3D 导演台：右栏「整运镜→轨迹」点「新建」→ 轨迹属性面板必须即时激活
  //（回归 2026-08-04：createdId 从 setState updater 里往外带，依赖 React eager-eval 才同步执行；
  // 「新建」handler 先 setTimelineOpen(true) 把 fiber 弄脏 → updater 推迟 → active 从未设置 →
  // 面板永远停在「请选择一条轨迹」，用户被迫再去时间轴点一次「轨迹1」行）。
  const sceneMenuPoint = await findCanvasBlankPoint(win)
  if (!sceneMenuPoint) throw new Error('SMOKE FAIL: 找不到创建 3D 节点的画布空白点')
  await win.mouse.click(sceneMenuPoint.x, sceneMenuPoint.y, { button: 'right' })
  const addScene3DNode = win.locator('button[aria-label="添加3D 场景节点"]').first()
  await addScene3DNode.waitFor({ timeout: 5000 })
  await addScene3DNode.click()
  await win.waitForTimeout(1200)
  // 新节点落点不定（画布已被上一段平移过），Playwright actionability 可能够不着 → DOM click 兜底
  await win
    .locator('[aria-label="打开 3D 编辑器"]')
    .first()
    .click({ timeout: 3000 })
    .catch(() => win.evaluate(() => document.querySelector('[aria-label="打开 3D 编辑器"]')?.click()))
  await win.waitForTimeout(3000)
  const coachSkip = win.locator('[data-coach-skip="true"]').first()
  if (await coachSkip.count()) {
    await coachSkip.click({ timeout: 1500 }).catch(() =>
      win.evaluate(() => {
        const button = document.querySelector('[data-coach-skip="true"]')
        if (button instanceof HTMLElement) button.click()
      }),
    )
    await coachSkip.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
  }
  await win.getByRole('button', { name: '轨迹', exact: true }).first().click()
  await win.waitForTimeout(400)
  await win.getByRole('button', { name: '新建', exact: true }).first().click()
  await win.waitForTimeout(800)
  const trajectoryPanel = await win.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'))
    return {
      // setTimelineOpen 是普通布尔 setter 永远成功 → 修复前时间轴已有「轨迹1」行而面板未激活，
      // 两个断言拆开才能把「建成了但没激活」与「压根没建成」分开。
      rowExists: buttons.some((b) => /^轨迹\d/.test((b.textContent || '').trim())),
      appendPointVisible: buttons.some((b) => (b.textContent || '').includes('追加点')),
      stillPlaceholder: Boolean(document.body.textContent?.includes('请选择一条轨迹')),
    }
  })
  assert(trajectoryPanel.rowExists, '3D 轨迹「新建」后时间轴出现「轨迹1」行（轨迹已创建）')
  assert(
    trajectoryPanel.appendPointVisible && !trajectoryPanel.stillPlaceholder,
    '3D 轨迹「新建」后属性面板即时激活（「追加点」可见、无「请选择一条轨迹」占位，无需再点时间轴行）',
  )

  console.log(`\nSMOKE PASS: ${passed} assertions`)
  await finishAndExit(0)
} catch (error) {
  console.error(`\n${error?.message || error}`)
  await finishAndExit(1)
}

// 断言已判定即成败——但 electron teardown 在部分环境会 hang（app.close() 永不 resolve）或让 node 带非零码
// 收尾，两者都会让串跑（test:system release）误判本 stage：hang → 整条卡死，非零 → 挡掉后续 stage。
// 故给 close 3s 超时兜底、随后强制退出确定的码：既尽量清干净 electron，又保证进程一定退、退出码可信。
async function finishAndExit(code) {
  await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3000))])
  process.exit(code)
}
