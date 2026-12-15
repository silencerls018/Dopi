window.createAudioBrowser = function createBrowser({ t, clock, status, play, choose, current }) {
  const api = window.localPlayer
  const $ = id => document.getElementById(id)
  const search = $('search'), list = $('tracks'), rows = $('rows')
  let roots = [], data, visible = [], bookmarks = []
  let request = 0, sort = 'name', direction = 1, rowHeight, first, end, frame, timer
  let active = 0
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const modified = new Intl.DateTimeFormat(undefined, { year:'numeric', month:'2-digit', day:'2-digit' })
  const same = (a, b) => a === b || (a?.includes('\\') && a.toLowerCase() === b?.toLowerCase())
  const basename = path => path.split(/[\\/]/).filter(Boolean).pop() || path
  try {
    const saved = JSON.parse(localStorage.getItem('bookmarks'))
    if (Array.isArray(saved)) bookmarks = saved.filter(value => typeof value === 'string')
  } catch { /* Start with no bookmarks. */ }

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
  function folderButton(item, pin = false, expandable = false) {
    const row = element('div'), button = element('button')
    row.className = 'folder'
    button.append(icon(item.icon || 'folder'),element('span',item.name))
    button.title = item.path
    button.setAttribute('aria-current', String(same(item.path, data?.path)))
    button.onclick = () => load(item.path)
    row.append(button)
    if (pin) {
      const unpin = element('button')
      unpin.append(icon('cross'))
      unpin.className = 'unpin'
      unpin.title = t('unpin')
      unpin.setAttribute('aria-label', t('unpin') + ' ' + item.name)
      unpin.onclick = () => togglePin(item.path)
      row.append(unpin)
    }
    if (expandable) {
      const group = element('div'), branches = element('div'), arrow = element('button')
      branches.className = 'branches'
      branches.hidden = true
      arrow.className = 'expand'
      arrow.title = t('expand')
      arrow.setAttribute('aria-label',arrow.title + ' ' + item.name)
      arrow.setAttribute('aria-expanded','false')
      arrow.append(icon('chevron'))
      arrow.onclick = async () => {
        branches.hidden = !branches.hidden
        arrow.title = t(branches.hidden ? 'expand' : 'collapse')
        arrow.setAttribute('aria-label',arrow.title + ' ' + item.name)
        arrow.setAttribute('aria-expanded',String(!branches.hidden))
        if (branches.hidden || branches.childElementCount) return
        branches.textContent = t('loading')
        arrow.disabled = true
        try {
          const result = await api.list(item.path)
          if (group.isConnected) drawFolders(branches,result.folders)
        } catch { branches.textContent = t('folderError') }
        finally { arrow.disabled = false }
      }
      row.append(arrow)
      group.append(row,branches)
      return group
    }
    return row
  }
  function drawFolders(box, folders) {
    box.replaceChildren()
    if (!folders.length) {
      const empty = element('p',t('noFolders'))
      empty.className = 'folder-note'
      box.append(empty)
      return
    }
    let cursor = 0
    const more = element('button',t('more'))
    more.className = 'more'
    const page = () => {
      more.remove()
      const batch = folders.slice(cursor,cursor + 100)
      box.append(...batch.map(item => folderButton(item,false,true)))
      cursor += batch.length
      if (cursor < folders.length) box.append(more)
    }
    more.onclick = page
    page()
  }
  function togglePin(path) {
    if (!path) return
    if (bookmarks.includes(path)) bookmarks = bookmarks.filter(saved => saved !== path)
    else bookmarks.push(path)
    localStorage.setItem('bookmarks', JSON.stringify(bookmarks))
    drawSidebar()
  }
  function drawSidebar() {
    const note = key => {
      const span = element('p', t(key))
      span.className = 'folder-note'
      return span
    }
    $('bookmarks').replaceChildren(...(bookmarks.length
      ? bookmarks.map(path => folderButton({name:basename(path),path}, true)) : [note('pinHint')]))
    $('roots').replaceChildren(...roots.map(item => folderButton({
      name:t(item.name), path:item.path,
      icon:['Music','Desktop','Home'].includes(item.name) ? item.name.toLowerCase() : 'drive',
    })))
    drawFolders($('folders'), data?.folders || [])
    $('up').disabled = !data?.parent || data.parent === data.path
    $('bookmark').disabled = $('reload').disabled = !data
    const pinned = bookmarks.includes(data?.path)
    $('bookmark').setAttribute('aria-pressed',String(pinned))
    $('bookmark').title = t(pinned ? 'unpin' : 'bookmark')
    $('bookmark').setAttribute('aria-label',$('bookmark').title)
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
      button.onclick = () => load(target)
      if (box.childElementCount) box.append(element('span', '›'))
      box.append(button)
    }
    add(root,root)
    parts.forEach((part,i) => add(part,root + parts.slice(0, i + 1).join(separator)))
    box.scrollLeft = box.scrollWidth
  }
  function filter() {
    const query = search.value.trim().toLowerCase()
    visible = (data?.files || []).filter(item => item.name.toLowerCase().includes(query))
    visible.sort((a,b) => {
      if (sort === 'duration' && Boolean(a.duration) !== Boolean(b.duration)) return !a.duration ? 1 : -1
      const diff = ['name','ext'].includes(sort) ? collator.compare(a[sort],b[sort]) : a[sort] - b[sort]
      return direction * (diff || collator.compare(a.name,b.name))
    })
    const total = data?.files.length || 0
    $('count').textContent = (query ? visible.length + ' / ' + total : total) + ' ' + t(total === 1 ? 'file' : 'files')
    $('empty').hidden = Boolean(visible.length)
    $('emptyText').textContent = t(query ? 'noMatches' : 'empty')
    $('emptyAction').textContent = t(query ? 'clear' : 'openFolder')
    list.scrollTop = 0
    update(true)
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
    row.title = [item.name,item.title,item.artist].filter(Boolean).join(' · ')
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
      const selected = same(item.path,current())
      row.id = 'file-' + i
      row.className = 'track'
      row.dataset.name = item.name
      row.setAttribute('role','option')
      row.setAttribute('aria-selected',String(selected))
      row.setAttribute('aria-posinset',i + 1)
      row.setAttribute('aria-setsize',visible.length)
      row.style.top = i * rowHeight + 'px'
      row.append(...[selected ? '' : i+1, item.name, item.ext.toUpperCase(), '—',
        displaySize(item.size),item.mtime ? modified.format(item.mtime) : '—', '', ''].map(value => element('span',value)))
      if (selected) row.firstElementChild.append(icon('play'))
      row.children[6].className = row.children[7].className = 'tag'
      updateTags(row,item)
      row.onclick = () => play(item)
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
    rowHeight = parseInt(window.getComputedStyle(list).getPropertyValue('--row'))
    rows.style.height = rowHeight * visible.length + 'px'
    const index = visible.findIndex(item => same(item.path,current()))
    if (scroll && index >= 0) {
      const y = index * rowHeight
      if (y < list.scrollTop || y + rowHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0, y - (list.clientHeight - rowHeight) / 2)
      }
    }
    draw(true)
    schedule()
  }
  async function load(directory) {
    const revision = ++request
    status('loading')
    try {
      const result = await api.list(directory)
      if (revision !== request) return
      data = result
      localStorage.setItem('lastDirectory',data.path)
      pathButtons()
      drawSidebar()
      search.value = ''
      filter()
      status('')
      return data
    } catch {
      if (revision === request) status('folderError',true)
    }
  }
  function translate() {
    search.placeholder = t('search')
    drawSidebar()
    filter()
  }
  async function init() {
    try { roots = await api.roots() } catch { status('folderError',true) }
    drawSidebar()
    if (request) return
    const last = localStorage.getItem('lastDirectory')
    if (last && await load(last)) return
    if (roots.length && request === (last ? 1 : 0)) await load(roots[0].path)
  }
  $('up').onclick = () => load(data.parent)
  $('reload').onclick = () => load(data.path)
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
  search.oninput = filter
  list.onscroll = schedule
  new ResizeObserver(() => {
    list.parentElement.style.setProperty('--gutter', list.offsetWidth - list.clientWidth + 'px')
    update()
    $('breadcrumbs').scrollLeft = $('breadcrumbs').scrollWidth
  }).observe(list)
  return { init, load, translate, update, files: () => visible }
}
