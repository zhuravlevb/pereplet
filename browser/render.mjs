import { setTimeout as delay } from 'node:timers/promises'
import { approvedURL, restrict } from './net.mjs'

// A second blank page handles bitmap resizing and video encoding. Only JPEG
// frames cross to this page. No page code or display-capture permission.
async function surface(ctx, width, height, recording = false) {
  const page = await ctx.newPage()
  await page.evaluate(
    ({ width, height, recording }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const brush = canvas.getContext('2d', { alpha: false })
      brush.fillStyle = 'white'
      brush.fillRect(0, 0, width, height)
      window.canvas = canvas
      window.paint = async ({ data, top = 0, bottom = height }) => {
        const frame = new Image()
        frame.src = 'data:image/jpeg;base64,' + data
        await frame.decode()
        brush.drawImage(frame, 0, top, width, bottom - top)
      }
      if (!recording) return
      const chunks = []
      const recorder = new MediaRecorder(canvas.captureStream(12), {
        mimeType: 'video/webm;codecs=vp8',
        videoBitsPerSecond: 2700000,
      })
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      window.finish = () =>
        new Promise((resolve, reject) => {
          recorder.onstop = () => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = reject
            reader.readAsDataURL(new Blob(chunks))
          }
          recorder.onerror = reject
          recorder.stop()
        })
      window.begin = () => recorder.start(500)
    },
    { width, height, recording },
  )
  return page
}

async function review(page, ctx, { width, plan, images }, renderer) {
  await page.setContent(
    '<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><pereplet-preview></pereplet-preview>',
  )
  await page.addScriptTag({ path: renderer })
  const diagnostics = await page.evaluate(
    async ({ plan, images }) => {
      const view = document.querySelector('pereplet-preview')
      view.data = { doc: plan, images: new Map(Object.entries(images)) }
      const root = view.shadowRoot
      await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => {})))
      const fonts = await document.fonts.load('400 18px "Inter Variable"', 'Обложка Title')
      await document.fonts.ready
      if (fonts.length < 2 || !fonts.every((f) => f.status === 'loaded')) throw Error('Inter is unavailable')
      const opening = root.querySelector('.opening')
      const cover = opening.querySelector('img')
      const title = opening.querySelector('h1')
      const blocks = [...root.querySelectorAll('section')].map((s, index) => {
        const { height, top } = s.getBoundingClientRect()
        const block = plan.blocks[index]
        const media = ['audio', 'video', 'model'].includes(block.type)
        const external =
          [
            'video',
            'projects',
            'card',
            'products',
            'questionnaire',
            'socials',
            'link',
            'dual_greeting',
          ].includes(block.type) ||
          !!block.url ||
          !!s.querySelector('a[href]')
        const manual = [
          ...(external ? ['open_link_or_reference'] : []),
          ...(media ? [block.type === 'model' ? 'inspect_3d' : 'play_media'] : []),
        ]
        return {
          index,
          top: Math.round(top),
          height: Math.round(height),
          type: block.type,
          manual,
          empty: !s.innerText.trim() && !s.querySelector('img,svg,video,audio'),
          missing:
            !!s.querySelector('.missing,img:not([src])') ||
            [...s.querySelectorAll('img')].some((image) => !image.naturalWidth),
          overflow: s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1,
        }
      })
      return {
        blocks,
        playback_checked: false,
        external_content_checked: false,
        opening: {
          cover: !!cover,
          missing: !!plan.cover && (!cover || cover.naturalWidth !== 1140 || cover.naturalHeight !== 1600),
          coverWidth: cover ? Math.round(cover.getBoundingClientRect().width) : 0,
          titleLeft: Math.round(title.getBoundingClientRect().left),
          titleInset: Math.round(title.getBoundingClientRect().top - opening.getBoundingClientRect().top),
          overflow: opening.scrollWidth > opening.clientWidth + 1,
          background: getComputedStyle(root.querySelector('article')).backgroundColor,
        },
        font: getComputedStyle(view).fontFamily.split(',')[0].replaceAll('"', ''),
        height: document.documentElement.scrollHeight,
        overflow: document.documentElement.scrollWidth > innerWidth,
      }
    },
    { plan, images },
  )
  const { height, blocks } = diagnostics
  if (height > 120000 || !blocks.length || blocks.length !== plan.blocks.length)
    throw Error('Invalid preview')
  const scale = Math.min(1, 960 / width, 5000 / height)
  const sheet = await surface(ctx, Math.round(width * scale), Math.round(height * scale))
  // Separate strips avoid the browser bitmap size limit on long reads.
  for (let y = 0; y < height; y += 4000) {
    const h = Math.min(height - y, 4000)
    const frame = await page.screenshot({
      type: 'jpeg',
      quality: 86,
      clip: { x: 0, y, width, height: h },
      fullPage: true,
    })
    await sheet.evaluate((opts) => window.paint(opts), {
      data: frame.toString('base64'),
      top: Math.round(y * scale),
      bottom: Math.round((y + h) * scale),
    })
  }
  const jpeg = await sheet.evaluate(() => window.canvas.toDataURL('image/jpeg', 0.81).split(',')[1])
  return Buffer.from(JSON.stringify({ ...diagnostics, visual_checked: true, width, sheet: jpeg }))
}

async function navigate(page, url, origin) {
  const res = await page.goto(approvedURL(url, origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: 15000,
  })
  if (!res?.ok() || approvedURL(page.url()).origin !== origin) throw Error('Page unavailable')
}

async function scenario(page, origin, steps, frame) {
  // Capture between actions. The old document can disappear mid-screenshot
  // when a navigation and Page.captureScreenshot race one another.
  const recordFor = async (ms) => {
    const until = performance.now() + ms
    do {
      const start = performance.now()
      await frame()
      await delay(Math.max(0, Math.min(until, start + 90) - performance.now()))
    } while (performance.now() < until)
  }
  await recordFor(500)
  for (const { action, amount, label } of steps) {
    if (!Number.isInteger(amount) || amount < 0 || amount > 3000) throw Error('Unsupported step')
    if (action === 'scroll') await page.mouse.wheel(0, amount)
    else if (action === 'pause') await recordFor(amount)
    else if (action === 'link' && typeof label === 'string' && label && label.length <= 100) {
      // Only a named same-origin anchor. Never click, submit forms or run site handlers.
      const href = await page
        .getByRole('link', { name: label, exact: true })
        .evaluate((a) => (a.tagName === 'A' ? a.href : null))
      await navigate(page, href, origin)
    } else throw Error('Unsupported step')
    await recordFor(450)
  }
}

async function capture(page, ctx, { width, url, steps }, origin) {
  await navigate(page, url, origin)
  await delay(700)
  if (steps === null) return page.screenshot({ type: 'png' })
  if (!Array.isArray(steps) || !steps.length || steps.length > 12) throw Error('Unsupported steps')
  const video = await surface(ctx, width, 800, true)
  const frame = async () => {
    const image = await page.screenshot({ type: 'jpeg', quality: 86, timeout: 3000 })
    await video.evaluate((opts) => window.paint(opts), { data: image.toString('base64') })
  }
  await frame()
  await video.evaluate(() => window.begin())
  await scenario(page, origin, steps, frame)
  await frame()
  await delay(180)
  return Buffer.from(await video.evaluate(() => window.finish()), 'base64')
}

export async function render(browser, task, options) {
  const { width, kind } = task
  const checking = kind === 'review'
  if (!(checking ? [480, 960, 1280] : [960, 1280, 1440]).includes(width)) throw Error('Invalid viewport')
  let origin
  if (!checking) {
    if (kind !== 'capture') throw Error('Unknown action')
    origin = approvedURL(task.url).origin
    if (!options.origins.includes(origin)) throw Error('Origin unavailable')
  }
  const ctx = await browser.newContext({
    viewport: { width, height: 800 },
    serviceWorkers: 'block',
    acceptDownloads: false,
    permissions: [],
    reducedMotion: 'reduce',
  })
  const timer = setTimeout(() => ctx.close().catch(() => {}), 85000)
  try {
    await restrict(ctx, origin, options.local)
    // Only the blank pages opened here may survive.
    ctx.on('page', (page) => {
      page
        .opener()
        .then((opener) => opener && page.close())
        .catch(() => {})
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(6000)
    return await (checking ? review(page, ctx, task, options.renderer) : capture(page, ctx, task, origin))
  } finally {
    clearTimeout(timer)
    await ctx.close()
  }
}
