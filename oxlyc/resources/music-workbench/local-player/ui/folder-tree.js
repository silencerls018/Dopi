// The disclosure arrow only toggles a branch. A folder click browses and
// opens that level. Recursion is reserved for the explicit scan command.
window.createFolderTree = function createFolderTree({
  t, icon, status, view, current, load, play, files, run, controls, pins, alias, history, adjacent,
}) {
  const $ = id => document.getElementById(id)
  const api = window.localPlayer, pane = $('browserPane'), scroller = $('treeScroll')
  const sep = path => path.includes('\\') ? '\\' : '/'
  const key = path => path?.includes('\\') ? path.toLowerCase() : path
  const base = path => path.split(/[\\/]/).filter(Boolean).pop() || path
  const contains = (path,item) => key(item)?.startsWith(key(path.endsWith(sep(path)) ? path : path + sep(path)))
  const branchPath = path => {
    const slash = sep(path), parts = path.split(slash).filter(Boolean)
    const chain = [slash === '/' ? '/' : parts.shift() + slash]
    for (const name of parts) chain.push(chain[chain.length-1] + (chain.length > 1 ? slash : '') + name)
    return chain
  }
  const nodes = new Map()
  const owners = new WeakMap()
  let roots = [], labels = {}, hidden = localStorage.getItem('showHidden') === 'true'
  let selected, playing, cursor, desktop, bookmarks = [], lastWheel = 0
  function tag(name,cls,text) {
    const el = document.createElement(name)
    if (cls) el.className = cls
    if (text) el.textContent = text
    return el
  }
  function active(node) {
    const here = node === selected
    node.button.setAttribute('aria-current',String(here))
    node.row.classList.toggle('play-path',!!playing && !node.shortcut && contains(node.path,playing))
    if (!node.root && !node.shortcut) {
      const folder = playing?.slice(0,Math.max(playing.lastIndexOf('/'),playing.lastIndexOf('\\')))
      const symbol = key(folder) === key(node.path) ? 'tree-music' : 'tree-folder'
      node.button.querySelector('use').setAttribute('href','#icon-'+symbol)
    }
    node.row.classList.toggle('scanned',here && !!view()?.recursive)
    node.button.tabIndex = node === cursor ? 0 : -1
  }
  function markPlaying() {
    const path = current()?.path
    if (playing === path) return
    const before = playing
    playing = path
    for (const file of [before,path]) {
      if (!file) continue
      for (const ancestor of branchPath(file)) {
        const node = nodes.get(key(ancestor))
        if (node) active(node)
      }
    }
  }
  function focus(node,move = false) {
    if (!node) return
    if (cursor) cursor.button.tabIndex = -1
    cursor = node
    node.button.tabIndex = 0
    if (move) {
      node.button.focus({preventScroll:true})
      node.row.scrollIntoView({block:'nearest'})
    }
  }
  function appearance(node) {
    const { path,button,caption,extra,arrow,row,group } = node
    const music = roots.find(item => item.name === 'Music')
    const isMusic = key(music?.path) === key(path)
    const isDesk = key(roots.find(item => item.name === 'Desktop')?.path) === key(path)
    const name = node.root ? node.root.name : base(path)
    let text = node.root && name !== '/' ? (labels[name] || t('drive')) + ' (' + name + ')' : name
    if (isMusic || isDesk) text = t(isMusic ? 'Music' : 'Desktop')
    if (node.shortcut === 'pin') text = alias(path) || base(path)
    caption.textContent = text
    extra.textContent = node.offline ? t('offline') : node.partial ? t('partialBranch') : ''
    row.classList.toggle('partial',!!node.partial)
    row.classList.toggle('offline',!!node.offline)
    if (arrow) {
      const expanded = node.open && !node.partial
      arrow.disabled = node.leaf
      arrow.title = t(expanded ? 'collapse' : 'expand')
      arrow.setAttribute('aria-label',arrow.title+' '+text)
      arrow.setAttribute('aria-expanded',String(!!expanded))
      if (node.leaf) button.removeAttribute('aria-expanded')
      else button.setAttribute('aria-expanded',String(!!node.open))
      group.hidden = !node.open
    }
    active(node)
  }
  function create(path,parent,root,shortcut) {
    const depth = parent ? parent.depth + 1 : 0
    const wrapper = tag('div','tree-node'), row = tag('div','folder')
    const button = tag('button','dir-name'), caption = tag('span','dir-caption'), extra = tag('span','dir-note')
    const node = { path,root,shortcut,parent,depth,wrapper,row,button,caption,extra,children:new Map(),revision:0 }
    owners.set(button,node)
    wrapper.append(row)
    row.style.setProperty('--depth',depth)
    button.title = path
    button.setAttribute('aria-describedby','scanHint')
    if (!shortcut) {
      const arrow = tag('button','expand'), group = tag('div','branches')
      arrow.tabIndex = -1
      arrow.append(tag('i'))
      arrow.onclick = () => { focus(node,true); void toggle(node) }
      row.append(arrow)
      group.setAttribute('role','group')
      button.setAttribute('role','treeitem')
      button.setAttribute('aria-level',String(depth+1))
      wrapper.append(group)
      Object.assign(node,{arrow,group})
      nodes.set(key(path),node)
    }
    if (shortcut !== 'desktop') button.append(icon(root ? root.system ? 'system-drive' : 'tree-drive' : 'tree-folder'))
    button.append(caption,extra)
    row.append(button)
    button.onfocus = () => focus(node)
    // A native double click sends two clicks and one dblclick. Reuse the
    // first listing even if a large directory is still being read.
    let browsing
    button.onclick = event => {
      if (event.detail === 2) return
      focus(node)
      browsing = load(path,event.altKey ? 'scan' : 'browse').then(Boolean)
    }
    button.ondblclick = async event => {
      if (event.altKey || !await browsing || key(view()?.path) !== key(path)) return
      const first = files()[0]
      if (first) play(first)
    }
    controls.folder(button,path,node)
    appearance(node)
    return node
  }
  function discard(node) {
    node.revision++
    for (const child of node.children.values()) discard(child)
    nodes.delete(key(node.path))
    node.wrapper.remove()
  }
  function childOf(node,item) {
    const id = key(item.path)
    let child = node.children.get(id)
    if (!child) {
      child = create(item.path,node)
      node.children.set(id,child)
    }
    if (!child.open && item.hasChildren != null) child.leaf = !item.hasChildren
    appearance(child)
    return child
  }
  function populate(node,items) {
    const ids = new Set(items.map(item => key(item.path)))
    for (const [id,child] of node.children) {
      if (ids.has(id)) continue
      if (child === selected || contains(child.path,selected?.path)) {
        items.push({path:child.path})
      } else {
        discard(child)
        node.children.delete(id)
      }
    }
    // Keep expanded branches and the selected route even in very large folders.
    const existing = new Set(node.children.keys())
    let limit = 200
    function page() {
      // Moving a focused descendant through a fragment blurs it. Keep keyboard
      // navigation in the same branch after a refresh or Ctrl+H.
      const focused = owners.get(document.activeElement)
      const restore = focused && node.group.contains(focused.button)
      const fragment = document.createDocumentFragment()
      for (const [i,item] of items.entries()) {
        if (i < limit || existing.has(key(item.path))) fragment.append(childOf(node,item).wrapper)
      }
      if (limit < items.length) {
        const more = tag('button','more',t('more'))
        more.onclick = () => { limit += 200; page() }
        fragment.append(more)
      }
      node.group.replaceChildren(fragment)
      if (restore && focused.button.isConnected) focused.button.focus({preventScroll:true})
    }
    page()
  }
  async function expand(node,refresh = false) {
    if (!node || node.shortcut) return
    node.open = true
    if (node.loaded && !node.partial && !refresh) { appearance(node); return }
    const ticket = ++node.revision
    node.button.setAttribute('aria-busy','true')
    try {
      const items = await api.branches(node.path,hidden)
      if (ticket !== node.revision) return
      populate(node,items)
      node.partial = false
      node.loaded = true
      node.leaf = !node.children.size
      if (node.leaf) node.open = false
    } catch {
      if (ticket !== node.revision) return
      node.open = !!node.children.size
      node.loaded = false
      status('folderError',true)
    } finally {
      if (ticket === node.revision) {
        node.button.removeAttribute('aria-busy')
        appearance(node)
      }
    }
  }
  function toggle(node) {
    if (!node.open || node.partial) return expand(node)
    collapse(node)
  }
  function collapse(node) {
    node.open = false
    node.revision++
    node.button.removeAttribute('aria-busy')
    appearance(node)
  }
  // Restore just the path to the last folder. A partial ancestor is filled in
  // on demand; no startup walk of all drives or unrelated user directories.
  function reveal(path,browse = false) {
    let node
    for (const part of branchPath(path)) {
      if (!node) {
        node = nodes.get(key(part))
        if (!node) {
          node = create(part,null,{ name:base(part),path:part })
          $('folders').append(node.wrapper)
        }
      } else {
        node.open = true
        node.leaf = false
        if (!node.loaded || !node.children.has(key(part))) node.partial = true
        appearance(node)
        const child = childOf(node,{path:part})
        if (!child.wrapper.isConnected) node.group.append(child.wrapper)
        node = child
      }
    }
    const old = selected
    selected = node
    if (old) active(old)
    if (browse) {
      // Use the same listing as the files pane, retaining any open descendants.
      node.revision++
      node.button.removeAttribute('aria-busy')
      populate(node,view().folders)
      node.loaded = true
      node.partial = false
      node.open = !!node.children.size
    }
    node.leaf = !view().folders.length && !node.children.size
    const focused = owners.get(document.activeElement)
    if (!focused?.shortcut) focus(node,!!focused && focused !== node)
    appearance(node)
    node.row.scrollIntoView({ block:'nearest' })
    markPlaying()
    return node
  }
  function drawPins() {
    bookmarks = pins().map(path => {
      const node = create(path,null,null,'pin')
      api.online(path).then(online => {
        node.offline = !online
        appearance(node)
      }).catch(() => {})
      return node
    })
    $('bookmarks').replaceChildren(...bookmarks.map(item => item.wrapper))
  }
  function translate() {
    for (const node of nodes.values()) appearance(node)
    if (desktop) appearance(desktop)
    drawPins()
  }
  async function refreshRoots(items) {
    roots = items
    const desk = roots.find(item => item.name === 'Desktop')
    desktop = desk && create(desk.path,null,null,'desktop')
    $('desktopLink').replaceChildren(...(desktop ? [desktop.wrapper] : []))
    const drives = roots.filter(item => !['Music','Desktop','Home'].includes(item.name))
    for (const node of nodes.values()) {
      if (node.root && !drives.some(item => key(item.path) === key(node.path)) && !contains(node.path,selected?.path)) discard(node)
    }
    for (const drive of drives) {
      const root = nodes.get(key(drive.path)) || create(drive.path,null,drive)
      root.root = drive
      $('folders').append(root.wrapper)
    }
    translate()
    try {
      labels = await api.driveLabels()
      for (const node of nodes.values()) if (node.root) appearance(node)
    } catch { /* Drive letters are already usable. */ }
  }
  async function refresh(path,force = false) {
    const node = nodes.get(key(path))
    if (node && (node.open || force)) await expand(node,true)
    else if (node) { node.loaded = node.leaf = false; appearance(node) }
  }
  async function expandLevel(path) {
    const node = nodes.get(key(path))
    if (!node) return
    await expand(node)
    const children = Array.from(node.children.values()).filter(child => !child.leaf)
    // Bound concurrent reads and stop once the user closes this branch.
    const ticket = node.revision
    while (children.length && node.open && ticket === node.revision) {
      await Promise.all(children.splice(0,4).map(child => expand(child)))
    }
  }
  function move(delta,autoplay) {
    const visible = Array.from(scroller.querySelectorAll('.dir-name')).filter(button => button.offsetHeight)
    const index = visible.indexOf(cursor?.button)
    const button = visible[index+delta]
    if (!button) return
    button.focus({preventScroll:true})
    button.closest('.folder').scrollIntoView({block:'nearest'})
    if (autoplay) void run('play-folder',[],cursor.path)
    else void load(cursor.path)
  }
  function up() {
    if (view()?.parent) void load(view().parent)
  }
  async function toggleHidden() {
    hidden = !hidden
    localStorage.setItem('showHidden',String(hidden))
    const open = []
    for (const node of nodes.values()) {
      // Ignore listings requested with the previous visibility setting.
      node.revision++
      node.button.removeAttribute('aria-busy')
      if (node.open && !node.partial) open.push([node, node.revision])
      node.loaded = false
      node.leaf = false
      appearance(node)
    }
    // Refresh the user's expanded branches, never walk unopened drives.
    while (open.length) {
      await Promise.all(open.splice(0,4).map(([node, ticket]) => {
        if (ticket === node.revision && node.open && node.wrapper.isConnected) return expand(node,true)
      }))
    }
  }
  function keydown(event) {
    const k = event.key.toLowerCase()
    if (event.altKey && ['arrowleft','arrowright','arrowup'].includes(k)) {
      if (k === 'arrowup') up()
      else history(k === 'arrowleft' ? -1 : 1)
      return true
    }
    // Use the element that received the key. A bookmark and its destination
    // share a path, but Delete on the bookmark may only remove the bookmark.
    const node = owners.get(event.target)
    if (!node || event.altKey) return false
    const mod = event.ctrlKey || event.metaKey
    if (mod && event.shiftKey && k.startsWith('arrow')) {
      scroller.scrollBy(k === 'arrowleft' ? -36 : k === 'arrowright' ? 36 : 0,
        k === 'arrowup' ? -60 : k === 'arrowdown' ? 60 : 0)
      return true
    }
    if (k === 'arrowdown' || k === 'arrowup') {
      const delta = k === 'arrowdown' ? 1 : -1
      if (mod) adjacent(delta)
      else move(delta,false)
    } else if (k === 'arrowleft') {
      if (node.open) collapse(node)
      else if (node.parent) { focus(node.parent,true); void load(node.parent.path) }
    } else if (k === 'arrowright') {
      if (node.shortcut) void load(node.path)
      else if (!node.open || node.partial) void expand(node)
      else if (node.children.size) move(1,false)
    } else if (k === 'backspace') up()
    else if (mod && k === 'h') toggleHidden()
    else if (k === '*') void expandLevel(node.path)
    else {
      const command = mod ? {enter:'reveal-folder',v:'paste-path',c:event.shiftKey?'copy-folder':'copy-folder-item',
        x:'cut-folder',n:event.shiftKey?'new-folder':null,f5:'rescan'}
        : {enter:'play-folder',f5:'refresh-tree',f2:node.shortcut === 'pin'?'alias':'rename-folder',
          f7:'new-folder',delete:node.shortcut === 'pin'?'pin':'trash-folder'}
      if (!Object.hasOwn(command,k) || !command[k]) return false
      if (event.repeat || (k === 'delete' && event.shiftKey)) return true
      if ((node.root || node.shortcut) && ['rename-folder','trash-folder','cut-folder'].includes(command[k])) return true
      void run(command[k],[],node.path)
    }
    return true
  }
  scroller.addEventListener('wheel',event => {
    if (!event.ctrlKey || !event.deltaY) return
    event.preventDefault()
    if (!event.shiftKey) scroller.scrollTop += event.deltaY * 3
    else if (performance.now()-lastWheel > 190) {
      lastWheel = performance.now()
      move(Math.sign(event.deltaY),true)
    }
  },{passive:false})
  const grip = $('treeGrip')
  let width = Number(localStorage.getItem('treeWidth'))
  function size(pixels) {
    width = pixels ? Math.min(Math.max(pixels,140),Math.max(140,window.innerWidth-460)) : 0
    pane.parentElement.style.setProperty('--tree-width',width ? width+'px' : '')
    grip.setAttribute('aria-valuenow',String(pane.offsetWidth))
    grip.setAttribute('aria-valuemin','140')
    grip.setAttribute('aria-valuemax',String(Math.max(140,window.innerWidth-460)))
  }
  grip.onpointerdown = event => { if (event.button === 0) grip.setPointerCapture(event.pointerId) }
  grip.onpointermove = event => { if (grip.hasPointerCapture(event.pointerId)) size(event.clientX+2) }
  grip.onpointerup = () => localStorage.setItem('treeWidth',String(width))
  grip.ondblclick = () => { localStorage.removeItem('treeWidth'); size(0) }
  grip.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return
    event.preventDefault()
    size(pane.offsetWidth + (event.key === 'ArrowLeft' ? -10 : 10))
    localStorage.setItem('treeWidth',String(width))
  }
  window.addEventListener('resize',() => size(Number(localStorage.getItem('treeWidth'))))
  new ResizeObserver(() => {
    if (selected?.row.offsetHeight) selected.row.scrollIntoView({ block:'nearest' })
  }).observe(scroller)
  size(width)
  return { reveal, refresh, expandLevel, refreshRoots, drawPins, translate, markPlaying, keydown, toggleHidden,
    showHidden:() => hidden }
}
