// Only action identifiers cross the bridge. Native menus handle DPI, placement,
// keyboard navigation and submenus even at the edge of a small player window.
function template(info, select, windows = process.platform === 'win32') {
  const { kind, count, pinned, canUndo, columns = [], language, hasFiles } = info
  const label = (zh, en) => language === 'en' ? en : zh
  const action = (id, zh, en, accelerator, enabled = true) => ({
    id, label: label(zh,en), enabled, click: () => select(id),
    ...(accelerator && { accelerator, registerAccelerator:false }),
  })
  const sub = (zh, en, submenu) => ({ label:label(zh,en), submenu })
  const line = { type:'separator' }
  const paste = action('paste','粘贴到此文件夹','Paste into folder','CmdOrCtrl+V')
  const system = action('system-menu','系统右键菜单…','Explorer menu…')
  const refresh = sub('刷新','Refresh',[
    action('refresh','刷新文件列表','Reload file list','F5'),
    action('rescan','重新读取音频信息','Refresh metadata','CmdOrCtrl+F5'),
  ])
  const newFolder = action('new-folder','新建文件夹…','New folder…','F7')
  if (kind === 'folder') {
    const mutable = !info.drive && !info.shortcut
    const bookmarks = [action('pin',pinned ? '移除书签' : '添加书签',pinned ? 'Remove bookmark' : 'Bookmark')]
    if (info.shortcut === 'pin') bookmarks.push(action('alias','重命名书签…','Rename bookmark…','F2'))
    if (info.offline) return [...bookmarks,line,action('refresh-tree','刷新','Refresh','F5')]
    return [
      ...bookmarks,line,
      ...(mutable ? [action('cut-folder','剪切','Cut','CmdOrCtrl+X')] : []),
      action('copy-folder-item','复制','Copy','CmdOrCtrl+C'),
      action('copy-folder','复制文件夹路径','Copy path to clipboard','CmdOrCtrl+Shift+C'),
      line,action('scan','扫描子文件夹（Alt + 单击）','Scan subfolders (Alt + click)'),
      ...(!info.shortcut ? [action('expand-level','展开下一级子文件夹','Expand subfolders (one level)')] : []),
      line,action('reveal-folder','在文件管理器中显示','Show folder in Explorer','CmdOrCtrl+Enter'),
      action('refresh-tree','刷新','Refresh','F5'),
      { ...action('hidden','显示隐藏文件夹','Show hidden folders','CmdOrCtrl+H'),type:'checkbox',checked:!!info.showHidden },
      line,newFolder,paste,
      ...(mutable ? [action('trash-folder','删除文件夹（移到回收站）…','Move folder to Trash…','Delete'),
        action('rename-folder','重命名…','Rename…','F2')] : []),
      line, action('browse','浏览文件','Browse files'), action('play-folder','从第一首开始播放','Play from first file','Enter'),
      action('open-folder','打开文件夹','Open folder'),
      ...(windows ? [system] : []),action('folder-properties','属性…','Properties…'),
    ]
  }
  const columnMenu = sub('显示列','Columns',[
    ...[['序号','Number'],null,['格式','Format'],['时长','Duration'],['大小','Size'],
      ['修改时间','Modified'],['曲名','Title'],['艺术家','Artist']].flatMap((pair,i) => pair ? [{
        ...action('column-'+i,...pair), type:'checkbox', checked:!!columns[i],
      }] : []),
    line, action('columns-reset','恢复自动布局','Reset to automatic layout'),
  ])
  if (kind === 'header') return columnMenu.submenu
  const items = []
  const one = count === 1
  const outside = kind === 'outside'
  if (count > 1) items.push({ label: label('已选 '+count+' 个文件',count+' files selected'), enabled:false })
  if (one) items.push(action('play','播放','Play','Enter'),
    action('restart','从头播放','Play from start'),
    action('reveal','浏览文件位置','Show in Explorer','CmdOrCtrl+Enter'))
  if (count) items.push(
    ...(one && info.recursive ? [action('locate','在左侧目录树中定位','Locate in browser')] : []),
    action('open-folder','打开所在文件夹','Open containing folder'),
    action('reveal-folder','在上级目录中显示文件夹','Show folder in Explorer','CmdOrCtrl+Shift+Enter'), line,
    action('cut','剪切','Cut','CmdOrCtrl+X'), action('copy','复制','Copy','CmdOrCtrl+C'))
  if (!outside) items.push(paste)
  if (count) items.push(
    sub('更多文件操作','More file actions',[
      action('copy-path','复制完整路径','Copy full paths','CmdOrCtrl+Shift+C'),
      action('copy-name','复制文件名','Copy file names'), line,
      action('copy-to','复制到…','Copy to…'),action('move-to','移动到…','Move to…'),
    ]),
    ...(one ? [action('rename','重命名…','Rename…','F2')] : []),line)
  if (count && !outside) items.push(action('remove','从列表移除','Remove from list','Alt+Delete'))
  if (canUndo && !outside) items.push(action('undo','撤销从列表移除','Undo removal','CmdOrCtrl+Z'))
  if (count) items.push(action('trash','删除文件（移到回收站）…','Move files to Recycle Bin…','Delete'))
  if (!count) items.push(newFolder)
  if (!outside) items.push(line, sub('选择','Select',[
    action('all','全选','Select all','CmdOrCtrl+A',hasFiles),
    action('invert','反选','Invert selection','CmdOrCtrl+I',hasFiles),
    action('clear','取消选择','Clear selection','Esc'),
  ]), sub('导出文件列表','Export file list',[
    ...(count ? [action('save-selected','导出选中文件的列表…','Export selection…')] : []),
    action('save-list','导出当前列表…','Export visible files…',null,hasFiles),
    action('copy-list','复制当前列表到剪贴板','Copy visible list',null,hasFiles),
  ]), refresh, columnMenu)
  if (one) items.push(line, ...(windows ? [system] : []), action('properties','属性…','Properties…','Alt+Enter'))
  return items
}

function showMenu(Menu, player, info) {
  return new Promise(resolve => {
    const menu = Menu.buildFromTemplate(template(info,resolve))
    menu.popup({ window:player, callback:() => setImmediate(() => resolve(null)) })
  })
}
module.exports = { template, showMenu }
