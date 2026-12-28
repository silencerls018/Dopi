import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'

const longName = '末班列车东站前广场临时调度值班负责人'

async function seedPortraits(page) {
  const portrait = await readFile(new URL('../../resources/onboarding-demo/kid.jpg', import.meta.url))
  return page.evaluate(async ({name, portrait}) => {
    const id = 'drama-ui-test', api = window.oxlycDesktop.dramaAssets
    const { document: doc, revision } = await api.read(id)
    const looks = key => doc.library.assets.filter(a => a.subjectId === 'role:' + key && !a.archived)
    const [lin] = looks('LIN'), [zhou] = looks('ZHOU')
    if (!lin || !zhou) throw Error('Missing sample character assets')
    async function picture(filename, color) {
      const canvas = document.createElement('canvas')
      canvas.width = 34
      canvas.height = 48
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 34, 48)
      return await api.image(id, filename, canvas.toDataURL())
    }
    const final = await api.image(id, '林岚定稿.jpg', portrait), candidate = await picture('周叔候选.png', '#3369a5')
    const role = { key: 'SHIFT', name, type: '配角' }
    doc.library.cast.push(role)
    doc.skillSource.raw.roles.push(role)
    // Two records and two directions for one pair should still occupy one slot.
    const exchange = { from: 'LIN', to: 'ZHOU', direction: 'mutual', sceneId: '01', label: '交接车票',
      quote: '周叔两鬓花白，穿藏蓝制服，平静地把一张缺角的红车票递给她' }
    doc.skillSource.raw.meta.character_relations.push(exchange)
    doc.library.characterRelations.push(exchange)
    doc.library.assets.push({ ...zhou, id: 'layout-night-shift', subjectId: 'role:SHIFT', subject: name,
      name, sourceName: name, canonicalName: name, usages: [], dependencies: [] })
    doc.generation[lin.id] = { status: 'ready', selected: final, history: [candidate, final] }
    doc.generation[zhou.id] = { status: 'review', provisional: candidate, history: [candidate] }
    const saved = await api.write(id, revision, doc)
    if (!saved.ok) throw Error('Could not save the isolated graph fixture')
    return final.url
  }, {name: longName, portrait: 'data:image/jpeg;base64,' + portrait.toString('base64')})
}

// Measure in SVG coordinates so desktop zoom, CSS scaling and the scroll position cancel out.
async function verifyEndpoints(edge, directed) {
  const points = await edge.evaluate(group => {
    const svg = group.ownerSVGElement, line = group.querySelector('path.dr-graph-line')
    const length = line.getTotalLength()
    const toGraph = (element, point) => new DOMPoint(point.x, point.y)
      .matrixTransform(element.getScreenCTM()).matrixTransform(svg.getScreenCTM().inverse())
    const endpoint = (key, atStart) => {
      const node = svg.querySelector('[data-role-key="' + key + '"]')
      const rect = node.querySelector('rect.dr-graph-card')
      const b = rect.getBBox(), p = toGraph(rect, b), q = toGraph(rect, { x: b.x + b.width, y: b.y + b.height })
      const along = toGraph(line, line.getPointAtLength(atStart ? Math.min(length,1) : Math.max(0,length-1)))
      const end = toGraph(line, line.getPointAtLength(atStart ? 0 : length))
      const ux = end.x - along.x, uy = end.y - along.y
      const markerAttr = atStart ? 'marker-start' : 'marker-end'
      const match = (line.getAttribute(markerAttr) || getComputedStyle(line).getPropertyValue(markerAttr)).match(/#([^"')]+)\s*["']?\)/u)
      const marker = match && svg.ownerDocument.getElementById(match[1])
      const forward = ux * ((p.x + q.x)/2 - end.x) + uy * ((p.y + q.y)/2 - end.y) > 0
      let tip = end
      if (marker) {
        const head = marker.querySelector('path'), bounds = head.getBBox()
        const scale = marker.markerWidth.baseVal.value / marker.viewBox.baseVal.width
        const dx = (bounds.x + bounds.width - marker.refX.baseVal.value) * scale
        const dy = (bounds.y + bounds.height/2 - marker.refY.baseVal.value) * scale
        const magnitude = Math.hypot(ux,uy)
        tip = { x: end.x + (dx*ux - dy*uy)/magnitude, y: end.y + (dx*uy + dy*ux)/magnitude }
      }
      const distance = Math.hypot(Math.max(p.x-tip.x,0,tip.x-q.x),Math.max(p.y-tip.y,0,tip.y-q.y))
      return { key, marker: marker?.localName === 'marker', orientation: marker?.getAttribute('orient'), distance, forward }
    }
    return { source:endpoint(group.dataset.from,true), target:endpoint(group.dataset.to,false) }
  })
  for (const end of [points.source,points.target]) {
    assert.ok(end.forward, 'Path should approach the node: ' + JSON.stringify(end))
    assert.ok(end.distance > 0 && end.distance <= 9, 'Path should meet the outside edge of the node: ' + JSON.stringify(end))
  }
  assert.ok(points.target.marker, 'Target arrowhead must resolve to an SVG marker')
  assert.equal(points.source.marker, !directed)
  assert.match(points.target.orientation, /auto/u)
  if (!directed) assert.equal(points.source.orientation, 'auto-start-reverse')
}

export async function verifyCharacterGraph(app, page, exampleJson, script) {
  const open = async () => {
    const pending = app.waitForEvent('window')
    await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
    return await pending
  }
  let child = await open()
  await child.getByRole('button', { name: '分析剧本', exact: true }).click()
  const form = child.getByRole('region', { name: '用全场次总表拆剧本' })
  await form.getByText('已有工作稿', { exact: true }).click()
  await form.getByLabel('原版工作稿 JSON', { exact: true }).setInputFiles(exampleJson)
  await form.getByText('对照剧本原文（选填）', { exact: true }).click()
  await form.getByLabel('校核用剧本原文', { exact: true }).fill(script)
  await form.getByRole('button', { name: '校核并预览', exact: true }).click()
  await child.getByRole('button', { name: '铺入资产库', exact: true }).click()
  await child.getByRole('button', { name: '人物关系', exact: true }).waitFor()
  await child.close()
  const url = await seedPortraits(page)
  child = await open()
  await child.getByRole('button', { name: '资产档案', exact: true }).click()
  const strip = child.locator('.dd-people')
  await strip.waitFor()
  assert.equal(await strip.locator('.dd-peer').count(), 1)
  assert.doesNotMatch(await strip.innerText(), /交票|交接车票|←|→/)
  if (await strip.getByText('周叔', { exact: true }).count()) {
    await strip.getByText('周叔', { exact: true }).click()
  }
  await strip.getByText('林岚', { exact: true }).waitFor()
  await strip.getByRole('button', { name: '查看当前人物关系' }).click()
  const graph = child.getByRole('region', { name: '人物关系', exact: true })
  const button = name => graph.getByRole('button', { name, exact: true })
  const focus = graph.getByRole('combobox', { name: '聚焦人物', exact: true })
  const mode = graph.getByRole('combobox', { name: '关系类型', exact: true })
  const scene = graph.getByRole('combobox', { name: '关系图场次', exact: true })
  const network = async () => {
    await button('全剧总览').click()
    await button('查看连线图').click()
  }
  assert.equal(await focus.inputValue(), 'ZHOU')
  assert.equal(await button('人物聚焦').getAttribute('aria-pressed'), 'true')
  assert.equal(await graph.locator('.dr-focus-link').count(), 1)
  await graph.getByText('周叔 → 林岚', { exact: true }).waitFor()
  await graph.getByText('林岚 ↔ 周叔', { exact: true }).waitFor()
  await button('聚焦人物 林岚').press('Enter')
  assert.equal(await focus.inputValue(), 'LIN')
  await button('返回上一位人物').click()
  assert.equal(await focus.inputValue(), 'ZHOU')
  await button('全剧总览').click()
  await button('聚焦人物 林岚').hover()
  assert.equal(await button('聚焦人物 ' + longName).getAttribute('data-muted'), 'true')
  assert.equal(await button('聚焦人物 周叔').getAttribute('data-muted'), null)
  await button('聚焦人物 林岚').click()
  assert.equal(await focus.inputValue(), 'LIN')
  const node = name => graph.getByRole('button', { name: '查看人物 ' + name, exact: true })
  const win = await app.browserWindow(child)
  for (const [width,height,zoom] of [[1280,760,1],[800,560,1.5]]) {
    const size = await win.evaluate((w,[width,height,zoom]) => {
      if (w.isMaximized()) w.unmaximize()
      w.setContentSize(width,height)
      w.webContents.setZoomFactor(zoom)
      return w.getContentSize()
    }, [width,height,zoom])
    await child.waitForFunction(([w,h,z]) => Math.abs(innerWidth-w/z)<=2 && Math.abs(innerHeight-h/z)<=2,[...size,zoom])
    await focus.selectOption('LIN')
    assert.equal(await graph.locator('.dr-focus-center img').getAttribute('src'), url)
    assert.equal(await graph.locator('.dr-focus-branch img').count(), 0)
    await network()
    const lin = node('林岚'), zhou = node('周叔'), missing = node(longName)
    assert.equal(await lin.locator('image').getAttribute('href'), url)
    const decoded = await lin.locator('image').evaluate(async item => {
      const img = new item.ownerDocument.defaultView.Image()
      img.src = item.href.baseVal
      await img.decode()
      return [img.naturalWidth,img.naturalHeight]
    })
    assert.ok(decoded.every(value => value > 100), 'The selected project photo should decode in the graph')
    assert.match(await lin.locator('text').allTextContents().then(x => x.join(' ')), /林岚/u)
    for (const [role,state] of [[zhou,'待定稿'],[missing,'待生成']]) {
      assert.equal(await role.locator('image').count(),0)
      assert.ok((await role.locator('text').allTextContents()).join(' ').includes(state))
    }
    const nameFits = await missing.evaluate(g => {
      const card = g.querySelector('rect.dr-graph-card').getBoundingClientRect()
      return [...g.querySelectorAll('text')].every(el=>{const t=el.getBoundingClientRect();return t.left>=card.left-1 && t.right<=card.right+1 && t.top>=card.top-1 && t.bottom<=card.bottom+1})
    })
    assert.ok(nameFits, 'Long character names and status must fit their card')
    await missing.press('Enter')
    assert.equal(await focus.inputValue(), 'SHIFT')
    await graph.locator('aside').getByRole('heading', { name: longName, exact: true }).waitFor()
    assert.equal(await graph.locator('.dr-focus-link').count(), 0)
    await network()
    const directed = graph.getByRole('button', { name: '周叔 → 林岚，交票', exact: true })
    assert.equal(await directed.getAttribute('data-from'),'ZHOU')
    assert.equal(await directed.getAttribute('data-to'),'LIN')
    await verifyEndpoints(directed,true)
    await verifyEndpoints(button('林岚 ↔ 周叔，交接车票'),false)
    await directed.press('Enter')
    await graph.getByText('平静地把一张缺角的红车票递给她', {exact:true}).waitFor()
    if (zoom === 1) {
      const dir = path.resolve('.artifacts/character-graph')
      await mkdir(dir, {recursive:true})
      await child.screenshot({path:path.join(dir,'portraits-and-arrow.png')})
    }
    await focus.selectOption('LIN')
    await mode.selectOption('scene')
    await scene.selectOption('02')
    await graph.getByText('同场出现 · 1 场', { exact: true }).waitFor()
    const line = graph.locator('.dr-focus-lines line').first()
    assert.ok(await line.evaluate(el => {
      const css = getComputedStyle(el)
      return css.strokeDasharray !== 'none' && css.markerStart === 'none' && css.markerEnd === 'none'
    }), 'Co-appearance should be dashed and carry no directional arrow')
    await mode.selectOption('fragment')
    await graph.locator('aside').getByText('哨响后', { exact: true }).waitFor()
    await scene.selectOption('04')
    assert.equal(await focus.inputValue(), 'LIN')
    assert.equal(await graph.locator('.dr-focus-link').count(), 0)
    await button('查看全部场次').click()
    assert.equal(await scene.inputValue(), '')
    await mode.selectOption('relations')
    await button('出现场次').click()
    await graph.locator('.dr-focus-link').click()
    await graph.getByText('平静地把一张缺角的红车票递给她', { exact: true }).waitFor()
    await network()
    await lin.scrollIntoViewIfNeeded()
    const previous = await lin.getAttribute('transform'), center = await lin.boundingBox()
    await child.mouse.move(center.x+center.width/2,center.y+center.height/2)
    await child.mouse.down()
    await child.mouse.move(center.x+center.width/2-28,center.y+center.height/2+12,{steps:5})
    await child.mouse.up()
    assert.notEqual(await lin.getAttribute('transform'),previous)
    await verifyEndpoints(directed,true)
    await graph.getByRole('button', {name:'重置关系图布局'}).click()
    await button('人物聚焦').click()
    console.log(`Verified character portraits, role statuses, directed and mutual endpoints at ${size.join('×')}/${zoom*100}%.`)
  }
}
