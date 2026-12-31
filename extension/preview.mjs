// Adapted from HSE Design Agents app.mjs. Shared by the extension and the
// optional Playwright check. Project markup is tokenised, never parsed as HTML.
import { richParts, foreground } from './model.mjs'
import { icon } from './icons.mjs'
import css from './preview.css'
import { printBlock, typesetText } from './typesetter.mjs'
import { extended, panelInk } from './rich-blocks.mjs'

function node(tag, text, cls) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  if (cls) element.className = cls
  return element
}
function richNode(text) {
  const out = node('div', undefined, 'rich')
  let current = out
  for (const [i, p] of richParts(text).parts.entries()) {
    if (!(i % 2)) current.append(document.createTextNode(p))
    else if (p.startsWith('</')) current = current.parentNode
    else {
      const tag = p.slice(1, -1).split(' ')[0]
      const child = node(tag)
      if (tag === 'span') {
        const [name, value] = p
          .split('"')[1]
          .replace(';', '')
          .split(':')
          .map((x) => x.trim())
        if (name === 'font-weight') child.style.fontWeight = value
        else {
          child.style.backgroundColor = value
        }
      } else if (tag === 'a') {
        child.href = p.split('"')[1]
        child.target = '_blank'
        child.rel = 'noopener noreferrer'
        child.referrerPolicy = 'no-referrer'
      }
      current.append(child)
      if (p !== '<br>') current = child
    }
  }
  return out
}
function picture(name, images, missing) {
  const pending = images.pending?.get(name)
  const failure = () => node('div', missing + ' · ' + name, 'missing')
  const safe = (url) => /^(?:blob:|data:image\/(?:jpeg|png|gif);base64,)/.test(url)
  const url = images.get(name)
  if (!pending && !safe(url)) return failure()
  const im = node('img')
  im.alt = name
  im.onerror = () => im.replaceWith(failure())
  if (pending) {
    const { width, height } = pending.asset
    const sized = Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0
    im.width = sized ? width : 16
    im.height = sized ? height : 9
    im.setAttribute('aria-busy', 'true')
    im.onload = () => im.removeAttribute('aria-busy')
    pending.ready.then((source) => {
      if (!im.isConnected) return
      if (safe(source)) im.src = source
      else im.replaceWith(failure())
    })
  } else im.src = url
  return im
}
function setPaper(paper, color) {
  if (!/^#[\da-f]{6}$/i.test(color)) return
  const dark = foreground(color) === '#fff'
  const ink = dark ? '#fff' : '#000'
  paper.style.setProperty('--work-paper', color)
  paper.style.setProperty('--work-ink', ink)
  paper.style.setProperty('--work-caption', ink)
  paper.style.setProperty('--work-outline', ink)
  paper.style.setProperty('--work-focus', ink)
}
// Fit the site's logical 1152/888 px layout to the available canvas. The
// editor sidebar should not change line breaks when it opens or closes.
function fitPage(host, paper, phone, compact, signal) {
  const fit = () => {
    const width = host.clientWidth
    if (!width) return
    const viewport = phone ? 390 : compact ? width : innerWidth
    const large = viewport > 1440 && innerHeight > 920
    const layout =
      viewport <= 743
        ? 'phone'
        : viewport <= 940
          ? 'tablet'
          : viewport < 1200
            ? 'small'
            : large
              ? 'desktop'
              : 'laptop'
    const ideal = large ? 1152 : Math.min(888, viewport - 20)
    const scale = compact || layout === 'phone' || layout === 'tablet' ? 1 : (width * 0.9844) / ideal
    paper.dataset.layout = layout
    paper.style.setProperty('--view-scale', Math.max(0.25, scale))
  }
  const observer = new ResizeObserver(fit)
  observer.observe(host)
  window.addEventListener('resize', fit, { signal })
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  fit()
}
function pairImages(row) {
  const update = () => {
    const imgs = [...row.querySelectorAll('img')]
    if (imgs.length !== 2 || imgs.some((img) => !img.naturalHeight && !img.hasAttribute('height'))) return
    // At equal height, each image takes a share proportional to its aspect ratio.
    for (const img of imgs)
      img.style.flexGrow = img.naturalHeight
        ? img.naturalWidth / img.naturalHeight
        : Number(img.getAttribute('width')) / Number(img.getAttribute('height'))
  }
  for (const img of row.querySelectorAll('img')) img.addEventListener('load', update, { once: true })
  update()
}
function arrow(title, shape, onClick) {
  const button = node('button')
  button.type = 'button'
  button.title = title
  button.setAttribute('aria-label', title)
  button.onclick = onClick
  button.append(icon(shape))
  return button
}
// Highlight the changed words on a comparison only. Keep the two original
// strings verbatim and use text nodes even when they came from a folder.
function plainNode(tag, text, other) {
  if (typeof other !== 'string' || text === other) return node(tag, text)
  const words = (value) => value.match(/[\p{L}\p{M}\p{N}]+|\s+|./gu) || []
  const a = words(text),
    b = words(other)
  let start = 0,
    end = 0
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++
  while (end < Math.min(a.length, b.length) - start && a.at(-end - 1) === b.at(-end - 1)) end++
  const el = node(tag)
  el.append(a.slice(0, start).join(''))
  if (start < a.length - end) el.append(node('mark', a.slice(start, a.length - end).join('')))
  if (end) el.append(a.slice(-end).join(''))
  return el
}
class Presentation extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
    this.positions = new Map()
  }
  set data(options) {
    const {
      doc,
      images,
      language = 'ru',
      onBlock,
      compact = false,
      original = false,
      phone = false,
    } = options
    const en = language === 'en'
    const missing = en ? 'Missing image' : 'Нет изображения'
    if (
      this.last?.doc === doc &&
      this.last.images === images &&
      this.last.language === language &&
      !!this.last.original === original &&
      !!this.last.phone === phone &&
      !!this.last.onBlock === !!onBlock &&
      !!this.last.compact === compact
    )
      return
    this.lifetime?.abort()
    this.lifetime = new AbortController()
    this.last = options
    const paper = node('article', undefined, compact ? 'compact' : '')
    setPaper(paper, doc.background)
    const pic = (name) => picture(name, images, missing)
    if (!compact && doc.title) {
      const opening = node('header', undefined, 'opening')
      const cover = doc.cover ? pic(doc.cover) : node('div', en ? 'No cover' : 'Без обложки', 'blank-cover')
      if (cover.tagName === 'IMG') cover.alt = (en ? 'Cover for ' : 'Обложка «') + doc.title + (en ? '' : '»')
      opening.append(cover, node('h1', original ? doc.title : typesetText(doc.title)))
      paper.append(opening)
    }
    doc.blocks.forEach((raw, i) => {
      const part = node('section')
      part.dataset.index = i
      part.dataset.kind = raw.type
      if (onBlock) {
        part.tabIndex = 0
        part.role = 'button'
        part.setAttribute('aria-label', (en ? 'Edit block ' : 'Изменить блок ') + (i + 1))
        part.onclick = (e) => {
          // A player can replace its icon during the click. Use the original
          // event path so this never turns into a second click on the section.
          if (part.dataset.swiped) {
            delete part.dataset.swiped
            return
          }
          if (
            !e.composedPath().some((node) => node.matches?.('button, a, audio, video, details, .mesh-stage'))
          )
            onBlock(i)
        }
        part.onkeydown = (e) => {
          if (e.target === part && ['Enter', ' '].includes(e.key)) {
            e.preventDefault()
            onBlock(i)
          }
        }
      }
      try {
        const b = compact || original ? raw : printBlock(raw)
        if (b.type === 'heading') {
          const h = plainNode('h2', b.text, compact ? doc.other?.text : null)
          const color = /^#[\da-f]{6}$/i.test(b.color) ? b.color : '#151515'
          h.style.backgroundColor = color
          h.style.color = panelInk(color)
          part.append(h)
        } else if (b.type === 'text') {
          part.append(
            b.format === 'html' ? richNode(b.text) : plainNode('p', b.text, compact ? doc.other?.text : null),
          )
        } else if (b.type === 'slider' && b.files?.length) {
          const view = node('div', undefined, 'slides'),
            ctl = node('div', undefined, 'frame'),
            pos = node('span'),
            dots = node('div', undefined, 'dots')
          let j = this.positions.get(b.id || i) || 0
          const slide = (step) => {
            j = (j + step + b.files.length) % b.files.length
            this.positions.set(b.id || i, j)
            view.replaceChildren(pic(b.files[j]))
            pos.textContent = j + 1 + '/' + b.files.length
            for (const [k, dot] of [...dots.children].entries())
              dot.setAttribute('aria-current', k === j ? 'true' : 'false')
          }
          pos.setAttribute('aria-live', 'polite')
          ctl.append(
            arrow(en ? 'Previous image' : 'Предыдущий кадр', 'arrow-left', () => slide(-1)),
            pos,
            arrow(en ? 'Next image' : 'Следующий кадр', 'arrow-right', () => slide(1)),
          )
          for (const [k, name] of b.files.entries()) {
            const dot = node('button')
            dot.type = 'button'
            dot.title = name
            dot.setAttribute('aria-label', (en ? 'Slide ' : 'Кадр ') + (k + 1))
            dot.onclick = () => slide(k - j)
            dots.append(dot)
          }
          let start
          part.addEventListener(
            'touchstart',
            (e) => {
              start = e.touches.length === 1 ? e.touches[0] : null
            },
            { passive: true },
          )
          part.addEventListener(
            'touchend',
            (e) => {
              const end = e.changedTouches[0]
              if (!start || !end || e.touches.length) return
              const dx = end.clientX - start.clientX
              if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(end.clientY - start.clientY) * 1.5) {
                if (e.cancelable) e.preventDefault()
                slide(dx < 0 ? 1 : -1)
                part.dataset.swiped = 'true'
                setTimeout(() => delete part.dataset.swiped, 350)
              }
              start = null
            },
            { passive: false },
          )
          part.addEventListener('keydown', (e) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            slide(e.key === 'ArrowRight' ? 1 : -1)
          })
          slide(0)
          const player = node('div', undefined, 'gallery')
          player.append(view, ctl)
          part.append(player, dots)
        } else if (['image', 'pair'].includes(b.type) && b.files?.length) {
          const row = node('div', undefined, b.type)
          b.files.forEach((n) => row.append(pic(n)))
          if (b.type === 'pair') pairImages(row)
          part.append(row)
        } else part.append(extended(b, { en, pic, images, lifetime: this.lifetime.signal }))
        if (b.caption && b.type !== 'dual_greeting')
          part.append(plainNode('figcaption', b.caption, compact ? doc.other?.caption : null))
      } catch {
        part.append(node('div', (en ? 'Check block ' : 'Проверьте блок ') + (i + 1), 'missing'))
      }
      paper.append(part)
    })
    this.shadowRoot.replaceChildren(node('style', css), paper)
    fitPage(this, paper, phone, compact, this.lifetime.signal)
  }
  disconnectedCallback() {
    this.lifetime?.abort()
    this.last = null
    this.shadowRoot.querySelectorAll('audio').forEach((audio) => audio.pause())
  }
  reveal(index) {
    const target = this.shadowRoot.querySelectorAll('section')[index]
    target?.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
    this.shadowRoot.querySelector('.highlight')?.classList.remove('highlight')
    target?.classList.add('highlight')
  }
}
customElements.define('pereplet-preview', Presentation)
