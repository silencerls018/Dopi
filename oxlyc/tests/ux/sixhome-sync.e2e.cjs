// node tests/ux/sixhome-sync.e2e.cjs after build:electron. Isolated profile, all site traffic handled in memory.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sixhome-sync-'))
  try {
    const run = require('node:child_process').spawnSync(require('electron'), ['--user-data-dir=' + root, __filename], {
      windowsHide: true, stdio: 'inherit', timeout: 60000,
      env: { ...process.env, OXLYC_SETTINGS_DIR: root, ELECTRON_RUN_AS_NODE: undefined },
    })
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  }
} else {
  const { app, session } = require('electron')
  app.setPath('userData', process.env.OXLYC_SETTINGS_DIR)
  app.setPath('sessionData', process.env.OXLYC_SETTINGS_DIR)
  app.whenReady().then(async () => {
    const catalog = require('../../dist-electron/catalog/catalogStore.js')
    const api = require('../../dist-electron/catalog/sixhomeLoginIpc.js')
    const { SIXHOME_MODELS, SIXHOME_SESSION_PARTITION } = require('../../dist-electron/catalog/sixhomeContract.js')
    const { SIXHOME_IMAGE_MODELS } = require('../../dist-electron/catalog/sixhomeImageContract.js')
    const current = session.fromPartition(SIXHOME_SESSION_PARTITION)
    const videos = SIXHOME_MODELS.filter(row => row.modelKey !== 'seedance-2.0-fast')
    videos.splice(1, 0, ...['PixVerse V7','HappyWan','Seedance 2.5 Fast','Seedance 2.6'].map(name => ({
      modelKey: 'fixture-' + name.toLowerCase().replaceAll(' ', '-'), name, qualities: ['720p','1080p','2160p'],
      aspectRatios: ['16:9','4:3','1:1','3:4','9:16','21:9'], durations: Array.from({length:27}, (_, i) => i+4),
    })))
    const images = [...SIXHOME_IMAGE_MODELS, {modelKey:'fixture-next-image',name:'Next Image',qualities:['1440p'],aspectRatios:['3:4'],detailLevels:['high']}]
    function html(image) {
      const data = image ? images : videos
      const fields = image ? ['quality','aspectRatio','detailLevel'] : ['qualitySelect','aspectRatioSelect','durationSelect']
      return '<html><body><form id="addform"><select id="' + (image ? 'modelKey' : 'modelSelect') + '">' +
        data.map((m,i)=>'<option value="' + (image?m.modelKey:i) + '">' + m.name + '</option>').join('') +
        '</select>' + fields.map(id=>'<select id="'+id+'"></select>').join('') +
        '<span>当前模型最多 30 张参考图</span></form><script>const data=' + JSON.stringify(data) + ';' +
        (image ? '' : 'window.CRETEVIDEO_MODELS=data;') +
        'const select=document.querySelector("select");select.onchange=()=>{const row=data[select.selectedIndex];' +
        '[row.qualities,row.aspectRatios,row.durations||row.detailLevels].forEach((list,i)=>{const el=document.querySelectorAll("select")[i+1];' +
        'el.replaceChildren(...list.map(v=>new Option(v,v)))})};select.onchange()</script></body></html>'
    }
    let badImage = false
    const requests = []
    current.protocol.handle('https', request => {
      const url = new URL(request.url)
      requests.push([url.hostname,request.method,url.pathname])
      const image = url.pathname === '/createimageTask/addorupdate'
      return new Response(image && badImage ? '<html>gateway unavailable</html>' : html(image), {headers:{'Content-Type':'text/html; charset=utf-8'}})
    })
    catalog.ensureBuiltinModelSeeds()
    const models = () => catalog.readCatalog().models.filter(m=>m.vendorKey === 'sixhome')
    const find = id => models().find(m=>m.modelKey === id)
    catalog.upsertModelCatalogModel({ ...find('v6'), labelZh:'Custom V6', enabled:false })
    const [first, same] = await Promise.all([api.sixhomeSyncModelsRequest(), api.sixhomeSyncModelsRequest()])
    assert.deepEqual(first, same)
    assert.equal(first.video, 16)
    assert.equal(first.image, images.length)
    assert.equal(first.skipped, 0)
    assert.equal(first.added.length, 5)
    assert.equal(find('v6').labelZh, 'Custom V6')
    assert.equal(find('v6').enabled, false)
    assert.equal(find('seedance-2.0-fast').enabled, false)
    const spec = find('fixture-seedance-2.6').meta.sixhomeModel
    assert.equal(spec.imageCap, 30)
    assert.deepEqual(spec.qualities, ['720p','1080p','2160p'])
    assert.equal(spec.durations.at(-1), 30)
    assert.equal(catalog.readCatalog().mappings.filter(m=>m.modelKey==='fixture-next-image').length, 2)
    assert.equal(catalog.readCatalog().mappings.filter(m=>m.modelKey===spec.modelKey).length, 1)
    catalog.ensureBuiltinModelSeeds()
    assert.deepEqual(find(spec.modelKey).meta.sixhomeModel, spec)
    badImage = true
    const second = await api.sixhomeSyncModelsRequest()
    assert.deepEqual(second.failed,['image'])
    assert.equal(second.added.length,0)
    assert.equal(find('fixture-next-image').enabled,true)
    assert.ok(requests.every(([host,method])=>host==='createus.6home.cn' && method==='GET'))
    console.log('PASS 6home real Electron controls, catalog persistence, custom labels, disabled models, partial sync and no POST')
  }).then(()=>app.exit(0), error=>{ console.error(error);app.exit(1) })
}
