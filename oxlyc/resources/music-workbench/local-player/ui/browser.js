window.createAudioBrowser = function createBrowser(options) {
  const { t, clock, status, choose, current } = options
  const api = window.localPlayer
  const $ = id => document.getElementById(id)
  const search = $('search'), list = $('tracks'), rows = $('rows')
  let roots = [], data, visible = [], bookmarks = []
  let request = 0, sort = 'name', direction = 1, rowHeight, first, end, frame, timer
  let active = 0
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const modified = new Intl.DateTimeFormat(undefined, { year:'numeric', month:'2-digit', day:'2-digit' })
  const same = (a, b) => a === b || (a?.includes('\\') && a.toLowerCase() === b?.toLowerCase())
  const trail = []
  let historyIndex = -1, scanning = false, aliases = {}
  try {
    const names = JSON.parse(localStorage.getItem('bookmarkLabels'))
    if (names && typeof names === 'object' && !Array.isArray(names)) aliases = names
    const saved = JSON.parse(localStorage.getItem('bookmarks'))
    if (Array.isArray(saved)) bookmarks = saved.filter(value => typeof value === 'string')
  } catch { /* Start with no bookmarks. */ }
  const controls = window.createFileControls({ ...options, files:() => visible, view:() => data,
    filter, load, update, pin:togglePin, pinned:path => bookmarks.some(saved => same(saved,path)),
    folderChanged, nameBookmark, alias:path => aliases[path], refreshTree, tree:() => tree })
  const tree = window.createFolderTree({ ...options, t, icon, view:() => data, load, files:() => visible,
    run:controls.run, controls, pins:() => bookmarks, alias:path => aliases[path], history:navigate })

  function element(tag, text) {
    const node = document.createElement(tag)
    if (text != null) node.textContent = text
    return node
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns,'svg')
    svg.setAttribute('class','glyph')
    svg.setAttribute('viewBox','0 0 16 16')
    svg.setAttribute('aria-hidden','true')
    const use = document.createElementNS(ns,'use')
    use.setAttribute('href','#icon-' + name)
    svg.append(use)
    return svg
  }
  function savePins() {
    localStorage.setItem('bookmarks',JSON.stringify(bookmarks))
    localStorage.setItem('bookmarkLabels',JSON.stringify(aliases))
    tree.drawPins()
    drawSidebar()
  }
  function togglePin(path) {
    if (!path) return
    const prior = bookmarks.find(saved => same(saved,path))
    if (prior) {
      bookmarks = bookmarks.filter(saved => saved !== prior)
      delete aliases[prior]
    } else bookmarks.push(path)
    savePins()
  }
  function nameBookmark(path,name) {
    if (name) aliases[path] = name
    else delete aliases[path]
    savePins()
  }
  function drawSidebar() {
    $('up').disabled = !data?.parent || data.parent === data.path
    $('bookmark').disabled = $('reload').disabled = !data
    const pinned = bookmarks.some(saved => same(saved,data?.path))
    $('bookmark').setAttribute('aria-pressed',String(pinned))
    $('bookmark').title = t(pinned ? 'unpin' : 'bookmark')
    $('bookmark').setAttribute('aria-label',$('bookmark').title)
  }
  function navigate(step) {
    const index = historyIndex + step
    if (trail[index]) void load(trail[index].path,trail[index].recursive ? 'scan' : undefined,index)
  }
  async function folderChanged(path,to) {
    const at = Math.max(path.lastIndexOf('/'),path.lastIndexOf('\\'))
    const parent = at === 0 || (at === 2 && path[1] === ':') ? path.slice(0,at+1) : path.slice(0,at)
    const inside = target => target && same(target.slice(0,path.length),path) && (!target[path.length] || /[\\/]/.test(target[path.length]))
    const moved = target => to + target.slice(path.length)
    if (to) {
      bookmarks = bookmarks.map(saved => {
        if (!inside(saved)) return saved
        const next = moved(saved)
        if (aliases[saved]) { aliases[next] = aliases[saved]; delete aliases[saved] }
        return next
      })
      for (const entry of trail) if (inside(entry.path)) entry.path = moved(entry.path)
    }
    savePins()
    options.folderRemoved(path)
    if (inside(data?.path)) await load(to ? moved(data.path) : parent)
    else if (data && (data.recursive || same(data.path,parent))) await load(data.path,'keep')
    await tree.refresh(parent,true)
  }
  async function refreshTree(path) {
    roots = await api.roots()
    void tree.refreshRoots(roots)
    await tree.refresh(path,true)
    if (same(data?.path,path)) await load(path,'keep')
  }
  function pathButtons() {
    const box = $('breadcrumbs')
    box.replaceChildren()
    const path = data.path
    const separator = path.includes('\\') ? '\\' : '/'
    const parts = path.split(separator).filter(Boolean)
    const root = separator === '/' ? '/' : parts.shift() + separator
    const add = (name, target) => {
      const button = element('button', name)
      button.title = target
      button.onclick = event => load(target,event.altKey ? 'scan' : 'browse')
      controls.folder(button,target)
      if (box.childElementCount) box.append(element('span', '›'))
      box.append(button)
    }
    add(root,root)
    parts.forEach((part,i) => add(part,root + parts.slice(0, i + 1).join(separator)))
    box.scrollLeft = box.scrollWidth
  }
  function filter(keep = false) {
    const query = search.value.trim().toLowerCase()
    visible = (data?.files || []).filter(item => !controls.hidden.has(item.path) && (item.relativePath || item.name).toLowerCase().includes(query))
    visible.sort((a,b) => {
      if (sort === 'duration' && Boolean(a.duration) !== Boolean(b.duration)) return !a.duration ? 1 : -1
      const diff = ['name','ext'].includes(sort) ? collator.compare(a[sort],b[sort]) : a[sort] - b[sort]
      return direction * (diff || collator.compare(a.name,b.name))
    })
    const total = query && data ? data.files.filter(item => !controls.hidden.has(item.path)).length : visible.length
    $('count').textContent = (query ? visible.length + ' / ' + total : total) + ' ' + t(total === 1 ? 'file' : 'files') +
      (data?.recursive ? ' · ' + t('scan') : '')
    $('empty').hidden = Boolean(visible.length)
    $('emptyText').textContent = t(query ? 'noMatches' : 'empty')
    $('emptyAction').textContent = t(query ? 'clear' : 'openFolder')
    if (!keep) list.scrollTop = 0
    update(!keep)
  }
  function displaySize(size) {
    if (size >= 1024 ** 3) return (size / 1024 ** 3).toFixed(2) + ' GB'
    if (size >= 1024 ** 2) return (size / 1024 ** 2).toFixed(2) + ' MB'
    return Math.ceil(size / 1024) + ' KB'
  }
  // Request metadata for visible rows only, including after fast scrolling.
  function fillMetadata() {
    if (timer || !api.metadata) return
    const snapshot = data
    const top = Math.floor(list.scrollTop / rowHeight)
    const limit = Math.min(visible.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight))
    for (let i = top; i < limit && active < 2; i++) {
      const file = visible[i]
      if (file.probed) continue
      file.probed = true
      active++
      api.metadata(file.path).then(result => {
        if (snapshot !== data || !result) return
        if (result.duration) file.duration = result.duration
        file.title = result.title
        file.artist = result.artist
        const row = $('file-' + i)
        if (row && visible[i] === file) updateTags(row,file)
      }).catch(() => {}).finally(() => { active--; fillMetadata() })
    }
  }
  function updateTags(row,item) {
    if (item.duration) row.children[3].textContent = clock(item.duration)
    row.children[6].textContent = item.title || '—'
    row.children[7].textContent = item.artist || '—'
    row.title = [item.relativePath || item.name,item.title,item.artist].filter(Boolean).join(' · ')
  }
  function draw(force = false) {
    const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 4)
    const limit = Math.min(visible.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + 4)
    if (!force && start === first && limit === end) return
    first = start
    end = limit
    const fragment = document.createDocumentFragment()
    for (let i = first; i < end; i++) {
      const item = visible[i], row = element('div')
      const playing = same(item.path,current()?.path)
      row.id = 'file-' + i
      row.className = 'track'
      row.dataset.name = item.name
      row.setAttribute('role','option')
      row.setAttribute('aria-selected',String(controls.selected.has(item.path)))
      row.setAttribute('aria-current',String(!!playing))
      row.setAttribute('aria-posinset',i + 1)
      row.setAttribute('aria-setsize',visible.length)
      row.style.top = i * rowHeight + 'px'
      row.append(...[playing ? '' : i+1, item.relativePath || item.name, item.ext.toUpperCase(), '—',
        displaySize(item.size),item.mtime ? modified.format(item.mtime) : '—', '', ''].map(value => element('span',value)))
      if (playing) row.firstElementChild.append(icon('play'))
      row.children[6].className = row.children[7].className = 'tag'
      updateTags(row,item)
      controls.applyRow(row)
      controls.bind(row,item)
      fragment.append(row)
    }
    rows.replaceChildren(fragment)
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => { timer = null; fillMetadata() }, 135)
    if (!frame) frame = requestAnimationFrame(() => { frame = null; draw() })
  }
  function update(scroll = false) {
    tree.markPlaying()
    rowHeight = parseInt(window.getComputedStyle(list).getPropertyValue('--row'))
    rows.style.height = rowHeight * visible.length + 'px'
    const index = visible.findIndex(item => same(item.path,current()?.path))
    if (scroll && index >= 0) {
      const y = index * rowHeight
      if (y < list.scrollTop || y + rowHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0, y - (list.clientHeight - rowHeight) / 2)
      }
    }
    draw(true)
    schedule()
  }
  async function load(directory,mode,historyTarget) {
    const revision = ++request
    const refresh = ['refresh','rescan','keep'].includes(mode) && same(data?.path,directory)
    const recursive = mode === 'scan' || (refresh && !!data?.recursive)
    scanning = recursive
    status(recursive ? 'scanning' : 'loading')
    try {
      const result = await api.list(directory,{mode,recursive,showHidden:tree.showHidden()})
      if (revision !== request) return
      if (refresh && !result.recursive && !data.recursive) {
        const remaining = new Set(result.files.map(file => file.path))
        const missing = data.files.filter(file => !remaining.has(file.path))
        if (missing.length) options.changed(missing.map(item => ({from:item.path})))
      }
      controls.reset(mode !== 'keep' || !refresh)
      data = result
      if (historyTarget != null) historyIndex = historyTarget
      else if (!same(trail[historyIndex]?.path,result.path) || trail[historyIndex]?.recursive !== recursive) {
        trail.splice(historyIndex+1)
        trail.push({path:result.path,recursive})
        if (trail.length > 128) trail.shift()
        historyIndex = trail.length-1
      }
      localStorage.setItem('lastDirectory',data.path)
      pathButtons()
      drawSidebar()
      if (!refresh) search.value = ''
      filter(refresh)
      tree.reveal(data.path,mode === 'browse')
      if (mode === 'refresh' || mode === 'rescan') void tree.refresh(data.path)
      status(data.partial ? 'incomplete' : '',!!data.partial)
      return data
    } catch {
      if (revision === request) status('folderError',true)
    } finally {
      if (revision === request) scanning = false
    }
  }
  function keydown(event) {
    if (scanning && event.key === 'Escape') {
      ++request
      scanning = false
      void api.cancelScan()
      status('')
      return true
    }
    return tree.keydown(event) || controls.keydown(event)
  }
  function translate() {
    search.placeholder = t('search')
    tree.translate()
    drawSidebar()
    filter()
  }
  async function init() {
    try { roots = await api.roots() } catch { status('folderError',true) }
    void tree.refreshRoots(roots)
    drawSidebar()
    if (request) return
    const last = localStorage.getItem('lastDirectory')
    if (last && await load(last)) return
    if (roots.length && request === (last ? 1 : 0)) await load(roots[0].path)
  }
  $('up').onclick = () => load(data.parent)
  document.addEventListener('auxclick',event => {
    if ((event.button !== 3 && event.button !== 4) || $('nameDialog').open) return
    event.preventDefault()
    navigate(event.button === 3 ? -1 : 1)
  })
  $('reload').onclick = () => load(data.path,'refresh')
  $('bookmark').onclick = () => togglePin(data.path)
  $('emptyAction').onclick = () => {
    if (!search.value.trim()) return choose('folder')
    search.value = ''
    filter()
  }
  document.querySelector('[data-sort=name]').dataset.order = 'asc'
  for (const button of document.querySelectorAll('[data-sort]')) button.onclick = () => {
    direction = sort === button.dataset.sort ? -direction : 1
    sort = button.dataset.sort
    for (const item of document.querySelectorAll('[data-order]')) delete item.dataset.order
    button.dataset.order = direction > 0 ? 'asc' : 'desc'
    filter()
  }
  search.oninput = () => { controls.reset(false); filter() }
  list.onscroll = schedule
  new ResizeObserver(() => {
    list.parentElement.style.setProperty('--gutter', list.offsetWidth - list.clientWidth + 'px')
    update()
    $('breadcrumbs').scrollLeft = $('breadcrumbs').scrollWidth
  }).observe(list)
  return { init, load, translate, update, files: () => visible, keydown,
    mark:controls.mark }
}
