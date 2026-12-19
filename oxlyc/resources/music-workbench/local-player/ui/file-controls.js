window.createFileControls = function createFileControls({
  t, status, play, current, toggle, changed, dragFile, files, view, load, filter, update, pin, pinned, language,
  tree, refreshTree, folderChanged, nameBookmark, alias,
}) {
  const api = window.localPlayer
  const $ = id => document.getElementById(id)
  const list = $('tracks'), header = document.querySelector('.columns')
  const selected = new Set(), hidden = new Set(), history = []
  let anchor, pending = false
  const selection = () => files().filter(item => selected.has(item.path))
  const select = items => {
    selected.clear()
    for (const item of items) selected.add(item.path)
    for (const row of $('rows').children) {
      row.setAttribute('aria-selected',String(selected.has(files()[Number(row.getAttribute('aria-posinset'))-1]?.path)))
    }
  }
  function reset(restore) {
    if (restore) { history.length = 0; hidden.clear() }
    selected.clear()
    anchor = null
  }
  function mark(item) {
    if (!item) return
    anchor = files().find(file => file.path === item.path)
    if (anchor && !selected.has(item.path)) select([anchor])
  }
  function click(event,item) {
    const range = event.shiftKey && files().includes(anchor)
    const multi = event.ctrlKey || event.metaKey
    if (range) {
      const a = files().indexOf(anchor), b = files().indexOf(item)
      const span = files().slice(Math.min(a,b),Math.max(a,b)+1)
      select(multi ? selection().concat(span) : span)
      return
    }
    anchor = item
    if (multi) {
      if (selected.has(item.path)) selected.delete(item.path)
      else selected.add(item.path)
      select(selection())
      return
    }
    select([item])
    if (current()?.path !== item.path || event.detail === 2) play(item)
    else if ($('audio').paused) toggle()
  }
  function bind(row,item) {
    let dragged = false
    row.draggable = true
    row.onpointerdown = () => { dragged = false }
    row.ondragstart = event => {
      event.preventDefault()
      dragged = true
      dragFile(selected.has(item.path) ? selection().map(track => track.path) : item.path)
    }
    row.onclick = event => { event.stopPropagation(); if (!dragged) click(event,item) }
    row.oncontextmenu = event => {
      if (!selected.has(item.path)) { anchor = item; select([item]) }
      list.focus({ preventScroll:true })
      menu(event,'file',selection())
    }
  }
  function folder(button,path,node) {
    button.draggable = true
    button.ondragstart = event => {
      event.preventDefault()
      dragFile(path,true)
    }
    button.oncontextmenu = event => menu(event,'folder',[],path,node)
  }

  // Column order matches both the header and the virtualized row template.
  const widths = ['34px','minmax(0,1fr)','54px','65px','80px','92px','minmax(0,.48fr)','minmax(0,.4fr)']
  let custom
  try {
    const saved = JSON.parse(localStorage.getItem('columns'))
    if (Array.isArray(saved) && saved.length === widths.length && saved[1] && saved.every(x => typeof x === 'boolean')) custom = saved
  } catch { /* Use responsive defaults. */ }
  function applyColumns() {
    header.parentElement.classList.toggle('custom-columns',!!custom)
    header.parentElement.style.setProperty('--columns',custom ? widths.filter((_,i) => custom[i]).join(' ') : '')
    for (const [i,cell] of Array.from(header.children).entries()) cell.hidden = !!custom && !custom[i]
  }
  const columns = () => Array.from(header.children,cell => getComputedStyle(cell).display !== 'none')
  applyColumns()
  function promptName(item,type,initial) {
    const dialog = $('nameDialog'), input = $('fileName')
    const extension = item ? item.name.slice(item.name.lastIndexOf('.')) : ''
    $('nameLabel').textContent = t(type || (item ? 'rename' : 'newFolder'))
    input.required = type !== 'editBookmark'
    $('extension').textContent = extension
    input.value = item ? item.name.slice(0,-extension.length) : initial || ''
    dialog.returnValue = ''
    dialog.showModal()
    input.select()
    return new Promise(resolve => {
      dialog.onclose = () => resolve(dialog.returnValue === 'ok' ? input.value.trim() : null)
    })
  }

  async function run(id, items = selection(), folderPath) {
    if (!id || pending) return
    const item = items[0]
    const paths = items.map(file => file.path)
    if (id === 'all') return select(files())
    if (id === 'clear') { anchor = null; select([]); return }
    if (id === 'invert') return select(files().filter(file => !selected.has(file.path)))
    if (id === 'browse' || id === 'play-folder') {
      const result = await load(folderPath,'browse')
      if (id === 'play-folder' && result?.files.length) play(files()[0])
      return
    }
    if (id === 'pin') return pin(folderPath)
    if (id === 'scan') return load(folderPath,'scan')
    if (id === 'expand-level') return tree().expandLevel(folderPath)
    if (id === 'hidden') return tree().toggleHidden()
    if (id === 'refresh-tree') return refreshTree(folderPath)
    if (id === 'locate') {
      const dir = item.path.slice(0,Math.max(item.path.lastIndexOf('/'),item.path.lastIndexOf('\\'))+1)
      if (await load(dir)) mark(item)
      return
    }
    if (id === 'play' || id === 'restart') {
      if (id === 'play' && current()?.path === item?.path) {
        if ($('audio').paused) toggle()
      } else play(item)
      return
    }
    if (id.startsWith('column')) {
      if (id === 'columns-reset') { custom = null; localStorage.removeItem('columns') }
      else {
        const i = Number(id.slice(7))
        custom = columns()
        custom[i] = !custom[i]
        localStorage.setItem('columns',JSON.stringify(custom))
      }
      applyColumns()
      update()
      return
    }
    if (id === 'remove') {
      if (!paths.length) return
      history.push(paths)
      paths.forEach(file => hidden.add(file))
      changed(paths.map(from => ({ from })))
      reset(false)
      filter(true)
      status('removed')
      return
    }
    if (id === 'undo') {
      if (!history.length) return
      for (const file of history.pop()) hidden.delete(file)
      filter(true)
      status('')
      return
    }
    const snapshot = view()
    if (!snapshot && !folderPath) return
    pending = true
    try {
      if (id === 'alias') {
        const name = await promptName(null,'editBookmark',alias(folderPath) || folderPath.split(/[\\/]/).filter(Boolean).pop())
        if (name !== null) nameBookmark(folderPath,name)
        return
      }
      if (id === 'paste-path') {
        const result = await api.folderAction(id,{ folder:folderPath,language:language() })
        if (result.cancelled || snapshot !== view()) return
        if (result.ok) return await load(result.path)
        if (!result.noText) return status(result.error || 'unavailable',true)
        id = 'paste'
      }
      if (['rename-folder','trash-folder','copy-folder-item','cut-folder','folder-properties'].includes(id)) {
        let name
        if (id === 'rename-folder') {
          const before = folderPath.split(/[\\/]/).filter(Boolean).pop()
          name = await promptName(null,'renameFolder',before)
          if (!name || name === before) return
        }
        const result = await api.folderAction(id,{ folder:folderPath,language:language(),name })
        if (result.cancelled) return
        if (!result.ok) status(result.error || 'unavailable',true)
        else if (id === 'rename-folder' || id === 'trash-folder') await folderChanged(folderPath,result.path)
        else if (id === 'copy-folder-item' || id === 'cut-folder') status(id === 'cut-folder' ? 'cutFolder' : 'copiedFolder')
        return
      }
      if (id === 'refresh' || id === 'rescan') {
        await load(snapshot.path,id)
        return
      }
      if (id === 'reveal') { await api.reveal(item.path); return }
      if (id === 'paste') paths.length = 0
      if (id === 'save-list' || id === 'copy-list') {
        paths.splice(0)
        for (const track of files()) paths.push(track.path)
      }
      let name
      if (id === 'rename' || id === 'new-folder') {
        name = await promptName(id === 'rename' ? item : null)
        if (!name) return
      }
      if (id === 'system-menu') status('openingMenu')
      const result = await api.files(id,{ paths,folder:folderPath || snapshot?.path,language:language(),name })
      if (result.cancelled) return
      if (result.ok && id === 'new-folder') await tree().refresh(folderPath || snapshot.path,true)
      if (result.ok && id === 'system-menu' && folderPath) await tree().refresh(folderPath)
      if (result.changed?.length && !result.copied && id !== 'copy-to') changed(result.changed)
      if ((result.changed?.length || result.ok && ['system-menu','new-folder'].includes(id)) && snapshot && snapshot === view()) {
        const refreshed = await load(snapshot.path,'keep')
        if (refreshed && id === 'rename') mark(files().find(file => file.path === result.changed?.[0]?.to))
      }
      if (!result.ok) status(result.error || 'unavailable',true)
      else if (result.local) status('localCopy')
      else if (id === 'cut') status('readyMove')
      else if (id.startsWith('copy') || id.startsWith('save') || id === 'paste') status('completed')
    } catch { status('unavailable',true) }
    finally { pending = false }
  }

  async function menu(event,kind,items = [],folderPath,node) {
    event.preventDefault()
    event.stopPropagation()
    if (pending) return
    const before = view()
    try {
      const native = api.windows && event.shiftKey && (items.length === 1 || kind === 'folder')
      const id = native ? 'system-menu' : await api.menu({
        kind, count:items.length, language:language(), hasFiles:!!files().length,
        columns:columns(), canUndo:!!history.length, pinned:pinned(folderPath), recursive:!!view()?.recursive,
        shortcut:node?.shortcut, drive:!!node?.root, offline:!!node?.offline, showHidden:tree().showHidden(),
      })
      if (before === view()) await run(id,items,folderPath)
    } catch { status('unavailable',true) }
  }
  function keydown(event) {
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey
    const shortcuts = mod
      ? { a:'all',i:'invert',z:'undo',c:event.shiftKey ? 'copy-path' : 'copy',x:'cut',v:'paste',
        enter:event.shiftKey ? 'reveal-folder' : 'reveal',f5:'rescan' }
      : event.altKey ? { enter:'properties',delete:'remove' }
        : { delete:'trash',f2:'rename',f5:'refresh',f7:'new-folder',enter:'play',escape:'clear' }
    const id = Object.hasOwn(shortcuts,key) && shortcuts[key]
    if (!id || (id === 'clear' && !selected.size)) return false
    if (id === 'play' && event.target.closest('button')) return false
    if (['trash','cut','rename','remove'].includes(id) && event.target !== list && event.target !== document.body) return false
    if (event.repeat) return true
    if (['play','properties','rename','reveal','reveal-folder'].includes(id) && selected.size !== 1) return true
    if (['cut','copy','copy-path','trash','remove'].includes(id) && !selected.size) return true
    if (id === 'trash' && event.shiftKey) return true
    void run(id)
    return true
  }
  header.oncontextmenu = event => menu(event,'header')
  $('cancelName').onclick = () => $('nameDialog').close()
  list.oncontextmenu = event => {
    if (!event.clientX && !event.clientY && selected.size) return menu(event,'file',selection())
    select([])
    menu(event,'blank')
  }
  list.onclick = () => select([])
  $('trackTitle').ondragstart = event => { event.preventDefault(); dragFile(current()?.path) }
  $('trackTitle').onclick = async () => {
    const item = current()
    if (!item) return
    if (!files().some(file => file.path === item.path)) {
      const path = item.path
      await load(path.slice(0,Math.max(path.lastIndexOf('/'),path.lastIndexOf('\\'))+1))
    }
    if (item !== current()) return
    mark(item)
    update(true)
    list.focus({preventScroll:true})
  }
  function currentMenu(event) {
    const item = current()
    if (!item) return
    const visible = files().some(file => file.path === item.path)
    select(visible ? [item] : [])
    menu(event,visible ? 'file' : 'outside',[item])
  }
  $('trackTitle').oncontextmenu = currentMenu
  return { bind, folder, selected, hidden, reset, keydown, mark, run,
    applyRow:row => {
      if (custom) for (let i = 0; i < custom.length; i++) row.children[i].hidden = !custom[i]
    },
  }
}
