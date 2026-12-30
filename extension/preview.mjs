// Adapted from HSE Design Agents app.mjs. Shared by the extension and the
// optional Playwright check. Project markup is tokenised, never parsed as HTML.
import { richParts, foreground } from './model.mjs'
import { icon } from './icons.mjs'
import css from './preview.css'
import { printBlock, typesetText } from './typesetter.mjs'
import { extended } from './rich-blocks.mjs'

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
          child.style.color = foreground(value)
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
  const url = images.get(name)
  if (!url || !/^(?:blob:|data:image\/(?:jpeg|png|gif);base64,)/.test(url))
    return node('div', missing + ' · ' + name, 'missing')
  const im = node('img')
  im.src = url
  im.alt = name
  im.onerror = () => im.replaceWith(node('div', missing + ' · ' + name, 'missing'))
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
    const { doc, images, language = 'ru', onBlock, compact = false, original = false } = options
    const en = language === 'en'
    const missing = en ? 'Missing image' : 'Нет изображения'
    if (
      this.last?.doc === doc &&
      this.last.images === images &&
      this.last.language === language &&
      !!this.last.original === original &&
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
      if (onBlock) {
        part.tabIndex = 0
        part.role = 'button'
        part.setAttribute('aria-label', (en ? 'Edit block ' : 'Изменить блок ') + (i + 1))
        part.onclick = (e) => {
          // A player can replace its icon during the click. Use the original
          // event path so this never turns into a second click on the section.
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
          h.style.color = foreground(color)
          part.append(h)
        } else if (b.type === 'text') {
          part.append(
            b.format === 'html' ? richNode(b.text) : plainNode('p', b.text, compact ? doc.other?.text : null),
          )
        } else if (b.type === 'slider' && b.files?.length) {
          const view = node('div'),
            ctl = node('div', undefined, 'frame'),
            pos = node('span')
          let j = this.positions.get(b.id || i) || 0
          const slide = (step) => {
            j = (j + step + b.files.length) % b.files.length
            this.positions.set(b.id || i, j)
            view.replaceChildren(pic(b.files[j]))
            pos.textContent = j + 1 + ' / ' + b.files.length
          }
          pos.setAttribute('aria-live', 'polite')
          ctl.append(
            arrow(en ? 'Previous image' : 'Предыдущий кадр', 'arrow-left', () => slide(-1)),
            pos,
            arrow(en ? 'Next image' : 'Следующий кадр', 'arrow-right', () => slide(1)),
          )
          slide(0)
          part.append(view, ctl)
        } else if (['image', 'pair'].includes(b.type) && b.files?.length) {
          const row = node('div', undefined, b.type)
          b.files.forEach((n) => row.append(pic(n)))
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
