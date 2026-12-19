// Capture the README integration cards with the same logos used by the desktop app.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { URL, fileURLToPath } from 'node:url'
import process from 'node:process'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

const groups = [
  [
    {"id":"hermes","name":"Hermes","zh":"对话与画布操作","en":"Chat and canvas tools","icon":"../../../../Hermes/website/static/img/apple-touch-icon.png"},
    {"id":"codex","name":"Codex","zh":"可用 ChatGPT 账号登录","en":"Sign in with ChatGPT","icon":"../../../src/assets/account-login/codex.svg"},
    {"id":"workbuddy","name":"WorkBuddy","zh":"通过 CodeBuddy CLI 接入","en":"Via CodeBuddy CLI","icon":"../../../src/assets/account-login/workbuddy.png"}
  ],
  [
    {"id":"doubao","name":"豆包","zh":"桌面端或官方 CLI","en":"Desktop or official CLI","icon":"../../../src/assets/vendor-logos/doubao.png","eng":"Doubao"},
    {"id":"gemini","name":"Gemini","zh":"通过 Antigravity 接入","en":"Via Antigravity","icon":"../../../src/assets/account-login/antigravity.png"},
    {"id":"trae","name":"TRAE","zh":"个人桌面版或企业 CLI","en":"TRAE CN desktop or team CLI","icon":"../../../src/assets/account-login/trae.svg"}
  ],
  [
    {"id":"qoder","name":"Qoder","zh":"连接本机客户端","en":"Connect the local client","icon":"../../../src/assets/account-login/qoder.svg"},
    {"id":"minimax","name":"MiniMax Code","zh":"通过官方 CLI 接入","en":"Via the official CLI","icon":"../../../src/assets/account-login/minimax.svg"},
    {"id":"zcode","name":"ZCode","zh":"连接桌面版与可用模型","en":"Desktop and API models","icon":"../../../src/assets/account-login/zcode.png"}
  ],
  [
    {"id":"runninghub","name":"RunningHub","zh":"图片、视频与 3D 模型","en":"Images, video and 3D","icon":"runninghub.ico"},
    {"id":"tapnow","name":"TapNow","zh":"图片、视频与音频","en":"Images, video and audio","icon":"../../../src/assets/account-login/tapnow.png"},
    {"id":"oiioii","name":"OiiOii","zh":"生图、视频与配乐","en":"Images, video and music","icon":"../../../src/assets/account-login/oiioii.ico"},
    {"id":"libtv","name":"LibTV","zh":"用参考素材生成图片和视频","en":"Image and video generation","icon":"../../../src/assets/account-login/libtv.png"}
  ],
  [
    {"id":"jimeng","name":"即梦 AI","zh":"高级会员可接入视频模型","en":"Video for eligible plans","icon":"jimeng.ico","eng":"Jimeng AI"},
    {"id":"sixhome","name":"6home","zh":"登录账号生成图片和视频","en":"Images and video","icon":"sixhome.png"},
    {"id":"xiaoyunque","name":"小云雀","zh":"连接漫剧画布制作图像和视频","en":"Images and videos for comics","icon":"../../../src/assets/account-login/xiaoyunque.png","eng":"Xiaoyunque"},
    {"id":"nadou","name":"纳逗 Pro","zh":"在个人或团队空间创作","en":"Personal and team workspaces","icon":"../../../src/assets/account-login/nadou.ico","eng":"Nadou Pro"}
  ],
  [
    {"id":"flova","name":"Flova","zh":"用文字发起图片或视频任务","en":"Text to image and video","icon":"../../../src/assets/account-login/flova.png"},
    {"id":"seko","name":"Seko","zh":"确认策划案后生成视频","en":"Review a plan, then render","icon":"../../../src/assets/account-login/seko.png"},
    {"id":"skywork","name":"天工 · Skywork","zh":"生成图片或编辑已有图片","en":"Generate and edit images","icon":"../../../src/assets/account-login/skywork.ico","eng":"Skywork"},
    {"id":"elevenlabs","name":"ElevenLabs","zh":"为镜头配音、配乐","en":"Voiceovers and music","icon":"elevenlabs.png"}
  ],
  [
    {"id":"apimart","name":"APIMart","zh":"用一个密钥调用多种模型","en":"One key for multiple models","icon":"../../../src/assets/vendor-logos/apimart.png"},
    {"id":"kie","name":"Kie.ai","zh":"接入平台提供的生成模型","en":"Access generation models","icon":"../../../src/assets/vendor-logos/kie.png"},
    {"id":"agnes","name":"Agnes AI","zh":"文字、图片与视频模型","en":"Text, image and video","icon":"agnes.png"}
  ],
  [
    {"id":"modelscope","name":"魔搭社区","zh":"按账号权限接入模型","en":"Access models on your plan","icon":"../../../src/assets/vendor-logos/modelscope.png","eng":"ModelScope"},
    {"id":"volcengine","name":"火山方舟","zh":"Seedream 生图、Seedance 视频","en":"Seedream and Seedance","icon":"../../../src/assets/vendor-logos/volcengine.png","eng":"Volcengine Ark"},
    {"id":"speech","name":"火山豆包语音","zh":"用文字调节配音情绪","en":"Direct the tone of a voiceover","icon":"../../../src/assets/vendor-logos/doubao.png","eng":"Doubao Speech"}
  ],
  [
    {"id":"replicate","name":"Replicate","zh":"把一张图拆成可编辑图层","en":"Separate an image into layers","icon":"replicate.png"},
    {"id":"comfyui","name":"ComfyUI","zh":"在本机运行自定义工作流","en":"Run a local workflow","icon":"../../../resources/window-icons/comfyui.png"},
    {"id":"cthink","name":"C-Think AI","zh":"连接本地工作台，续查原任务","en":"Resume tracking local jobs","icon":"../../../resources/window-icons/cthink.png"}
  ]
]
const palettes = [
  ['#192d55', '#101c38', '#bacff6'],
  ['#292650', '#141935', '#d6c9ff'],
  ['#133648', '#101f34', '#a9e3e3'],
]

function row(item, lang) {
  const mime = { '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' }[extname(item.icon)]
  const data = readFileSync(new URL(item.icon, import.meta.url)).toString('base64')
  const name = lang === 'en' ? (item.eng || item.name) : item.name
  return `<section>
    <div class="mark"><img alt="${name}" src="data:${mime};base64,${data}"></div>
    <div><strong>${name}</strong><small>${item[lang]}</small></div>
  </section>`
}

const browser = await chromium.launch({ channel: process.env.DOPI_DOCS_BROWSER || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 288, height: 348 }, deviceScaleFactor: 2 })
  for (const lang of ['zh', 'en']) {
    for (const [i, col] of groups.entries()) {
      const group = Math.floor(i / 3)
      const [start, end, accent] = palettes[group]
      const key = ['agents', 'media', 'tools'][group] + '-' + (1 + i % 3) + (lang === 'en' ? '-en' : '')
      await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
        * { box-sizing: border-box }
        body { margin: 0; color: #f9fbff; font: 14px "Segoe UI","Microsoft YaHei",sans-serif }
        main { padding: 3px 16px; background: linear-gradient(135deg, ${start}, ${end});
          border-radius: 15px; border: 1px solid #ffffff26 }
        section { display: flex; align-items: center; gap: 13px; height: 74px; white-space: nowrap }
        section + section { border-top: 1px solid #ffffff1c }
        .mark { flex: none; display: grid; place-items: center; width: 42px; height: 42px;
          border-radius: 12px; background: white; box-shadow: 0 3px 10px #090d2322 }
        img { width: 30px; height: 30px; object-fit: contain; border-radius: 6px }
        strong { display: block; font-size: 16px; line-height: 23px; font-weight: 650 }
        small { display: block; font-size: 13px; line-height: 20px; color: ${accent}; margin-top: 2px }
      </style><main>${col.map(item => row(item, lang)).join('')}</main></html>`)
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
      const errors = await page.locator('section').evaluateAll(rows => rows.filter(r =>
        !r.querySelector('img').naturalWidth || r.scrollWidth > r.clientWidth
      ).map(r => r.innerText))
      assert.deepEqual(errors, [], key + ' ' + errors.join(', '))
      const path = fileURLToPath(new URL(key + '.png', import.meta.url))
      await page.locator('main').screenshot({ path, omitBackground: true })
    }
  }
} finally {
  await browser.close()
}
