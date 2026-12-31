import { html, render, nothing } from 'lit-html'
import { icon } from './icons.mjs'
import { t, labels as l, explain } from './i18n.mjs'
import { api } from './api.mjs'
import { bindWords, typeset } from './typography.mjs'

export { html, nothing, icon, l, t }
export const s = {
  view: 'library',
  page: 'preview',
  ready: false,
  error: '',
  caps: null,
  busy: false,
  notice: '',
  key: false,
  theme: 'auto',
  lang: 'auto',
  library: '',
  search: '',
  sort: 'date',
  trash: false,
  items: [],
  models: [],
  binding: null,
  doc: null,
  shown: null,
  images: new Map(),
  versions: [],
  links: [],
  compare: null,
  compareImages: null,
  outline: true,
  zoom: 0,
  selected: 0,
  transfer: null,
  activity: [],
  running: false,
  offline: false,
  slide: 0,
}
export const nav = {}
let feedbackTimer
export function toast(message, bad = false) {
  const element = document.getElementById('feedback')
  clearTimeout(feedbackTimer)
  if (!message) {
    element.hidden = true
    return
  }
  element.hidden = false
  render(
    html`<div class="toast ${bad ? 'bad' : ''}">${icon(bad ? 'circle-alert' : 'circle-check')}<span>${message}</span>${ib('x', l('close'), () => toast(''))}</div>`,
    element,
  )
  typeset(element)
  feedbackTimer = setTimeout(
    () => {
      element.hidden = true
    },
    bad ? 9500 : 3400,
  )
}
export async function act(fn) {
  if (s.busy || s.running) return
  closeMenus()
  s.busy = true
  document.body.setAttribute('aria-busy', 'true')
  try {
    await fn()
  } catch (e) {
    if (['offline', 'unauthorized', 'noKey'].includes(e.message)) {
      s.error = e.message
      s.ready = false
      s.view = 'library'
      s.caps = null
      release()
    } else {
      toast(explain(e), true)
    }
  } finally {
    s.busy = false
    document.body.removeAttribute('aria-busy')
    nav.render()
  }
}
export function ib(name, label, action, cls = '', disabled = false) {
  return html`<button type="button" class="icon ${cls}" aria-label=${label} title=${label} ?disabled=${disabled} @click=${action}>${icon(name)}</button>`
}
export function btn(name, label, action, cls = '', disabled = false) {
  return html`<button type="button" class=${cls} ?disabled=${disabled} @click=${action}>${name ? icon(name) : nothing}<span>${label}</span></button>`
}
export function options(items, value, onChange, label, cls = '') {
  return html`<label class="picker ${cls}"><select aria-label=${label} title=${label} @change=${(e) => onChange(e.target.value)}>
    ${items.map(([v, title, disabled]) => html`<option value=${v} .selected=${value === v} ?disabled=${!!disabled}>${title}</option>`)}
  </select>${icon('chevron-down')}</label>`
}
export const linkName = (lib) => lib?.path?.split(/[\\/]/).filter(Boolean).at(-1) || lib?.id
export const chooseLibrary = () => s.library || s.caps?.libraries.find((l) => l.available)?.id
export function destination(selected, select) {
  const libs = s.caps?.libraries || []
  return html`<div class="field"><span>${l('destination')}</span>
    ${options(
      libs.map((lib) => [
        lib.id,
        lib.path + (lib.available ? '' : ' (' + l('offline') + ')'),
        !lib.available,
      ]),
      selected,
      select,
      l('destination'),
      'wide',
    )}
  </div>`
}
const modal = document.getElementById('modal')
let modalAction = false
// Release selected files, text and detached form handlers as soon as a
// dialog closes. A new confirmation can open before the close event fires.
modal.addEventListener('close', () => {
  if (!modal.open) render(nothing, modal)
})
modal.addEventListener('cancel', (e) => {
  if (modalAction) e.preventDefault()
})
modal.addEventListener('click', (e) => {
  if (modalAction || e.target !== modal) return
  const r = modal.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close()
})
export function dialog(title, content, submit, accept, config = {}) {
  closeMenus()
  toast('')
  const close = () => {
    if (!modalAction) modal.close()
  }
  const draw = () => {
    render(
      html`<form @submit=${send} @input=${(event) => {
        event.currentTarget.querySelector('#modal-error').textContent = ''
      }}>
      <div class="row modal-title"><h2 id="modal-heading">${title}</h2>${ib('x', l('close'), close)}</div>
      <div class="fields">${typeof content === 'function' ? content(draw, close) : content}</div>
      <div class="warning" role="alert" id="modal-error"></div>
      ${
        submit
          ? html`<div class="row modal-bottom">${btn(null, l('cancel'), close, 'quiet')}
        <button type="submit" class=${config.danger ? 'danger' : 'primary'} ?disabled=${config.disabled?.()}>${submit}</button></div>`
          : nothing
      }
    </form>`,
      modal,
    )
    typeset(modal)
  }
  async function send(e) {
    e.preventDefault()
    if (modalAction || !accept) return
    modalAction = true
    const form = e.target
    const error = form.querySelector('#modal-error')
    error.textContent = ''
    form.setAttribute('aria-busy', 'true')
    form.inert = true
    try {
      const data = new FormData(form)
      if ((await accept(data, form)) !== false) modal.close()
    } catch (err) {
      error.textContent = bindWords(explain(err))
    } finally {
      modalAction = false
      form.inert = false
      form.removeAttribute('aria-busy')
      if (error.textContent) {
        error.tabIndex = -1
        error.focus()
      }
      nav.render()
    }
  }
  render(nothing, modal)
  draw()
  modal.showModal()
  modal.querySelector('[autofocus]')?.focus()
}
export function input(label, name, value = '', limit = 150, placeholder = '') {
  return html`<label class="field"><span>${label}</span><input name=${name} maxlength=${limit} .value=${value} required placeholder=${placeholder} autofocus></label>`
}
export async function clipboard(value) {
  try {
    await navigator.clipboard.writeText(value)
    toast(l('copied'))
  } catch {
    toast(explain('clipboard'), true)
  }
}
export function pathDialog(doc) {
  const lib = s.caps.libraries.find((x) => x.id === doc.library_id)
  const path = doc.path || lib.path + (/[\\]/.test(lib.path) ? '\\' : '/') + doc.project_id
  dialog(
    l('folder'),
    html`<input aria-label=${l('folder')} .value=${path} readonly @focus=${(e) => e.target.select()}>`,
    l('path'),
    () => clipboard(path),
  )
}
export function closeMenus() {
  document.querySelectorAll('[popover]:popover-open').forEach((menu) => menu.hidePopover())
}
export function popover(id, label, items, glyph = 'ellipsis') {
  function show(e) {
    const target = e.currentTarget
    const item = document.getElementById('menu-' + id)
    if (item.matches(':popover-open')) {
      item.hidePopover()
      return
    }
    const r = target.getBoundingClientRect()
    item.showPopover()
    const top = r.bottom + item.offsetHeight + 12 > innerHeight ? r.top - item.offsetHeight - 4 : r.bottom + 4
    item.style.top = Math.max(8, top) + 'px'
    item.style.left =
      Math.max(8, Math.min(innerWidth - item.offsetWidth - 8, r.right - item.offsetWidth)) + 'px'
    item.querySelector('button')?.focus()
  }
  return html`<button type="button" class="icon" title=${label} aria-label=${label} aria-haspopup="true"
     aria-controls=${'menu-' + id} @click=${show}>${icon(glyph)}</button>
     <div popover="auto" class="menu" id=${'menu-' + id} @click=${closeMenus}>${items}</div>`
}
const urls = new Set()
export function urlOf(blob) {
  const url = URL.createObjectURL(blob)
  urls.add(url)
  return url
}
export function release(...retained) {
  const keep = new Set(retained.flatMap((images) => Array.from(images?.values() || [])))
  for (const url of urls) {
    if (keep.has(url)) continue
    URL.revokeObjectURL(url)
    urls.delete(url)
  }
}
export async function loadImages(doc) {
  const images = new Map()
  const queue = doc.validation.assets.filter((a) => a.uses)
  const worker = async () => {
    while (queue.length) {
      const asset = queue.shift()
      try {
        const blob = await api.media(doc, asset.name, !asset.error)
        images.set(asset.name, urlOf(blob))
      } catch (e) {
        if (!['missing_media', 'image', 'model', 'audio', 'weight', 'dimensions'].includes(e.message)) throw e
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
  return images
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 20000)
}
export function notice(text, cls = '') {
  return html`<div class="notice ${cls}">${icon(cls === 'warn' ? 'circle-alert' : 'info')}<span>${text}</span></div>`
}
export const back = (label, action) => btn('arrow-left', label, action, 'quiet back')
