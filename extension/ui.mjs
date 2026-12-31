import { html, render, nothing } from 'lit-html'
import { until } from 'lit-html/directives/until.js'
import { loadMedia, release, reusableImages, urlOf } from './media-loader.mjs'
import { icon } from './icons.mjs'
import { t, labels as l, explain } from './i18n.mjs'
import { api } from './api.mjs'
import { bindWords, typeset } from './typography.mjs'

export { html, nothing, icon, l, t, release, urlOf }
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
  checkingImages: null,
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
export const draftTitle = (title) => {
  if (title === null) return t('Загружаем название…', 'Loading title…')
  if (typeof title !== 'string') return t('Название недоступно', 'Title unavailable')
  return title.trim() || t('Без названия', 'Untitled')
}
export const noDraft = () => t('Черновик не выбран', 'No draft selected')
export function selectedTitle() {
  return html`<strong data-verbatim aria-live="polite">${draftTitle(s.binding?.title)}</strong>
  ${
    s.binding && s.binding.title === undefined
      ? ib('refresh-cw', t('Загрузить название ещё раз', 'Retry loading title'), nav.retryTitle, 'quiet')
      : nothing
  }`
}
export function draftNotice(disabled = false) {
  if (!s.binding)
    return html`<div class="row site-note unbound">
    ${icon('info')}<div><strong>${noDraft()}</strong>
      <small>${t(
        'Откройте черновик в редакторе HSE Design и нажмите значок Pereplet на панели браузера.',
        'Open the draft in the HSE Design editor and click the Pereplet icon on your browser toolbar.',
      )}</small>
    </div>
  </div>`
  return html`<div class="row site-note wrap">
    <div class="row bound-title">${icon('link-2')}<div>
      <small>${s.binding.article ? t('Проект HSE Design', 'HSE Design project') : t('Выбран черновик HSE Design', 'HSE Design draft selected')}</small>
      ${selectedTitle()}
    </div></div>
    <div class="row wrap draft-actions">
      ${s.binding.article ? nothing : btn('images', l(s.checkingImages === s.binding ? 'checkingImages' : 'checkImages'), nav.checkImages, 'quiet', disabled || s.busy)}
      ${btn('folder-down', l('pull'), () => nav.pull('hse'), 'surface', disabled || s.busy)}
    </div>
  </div>`
}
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
// A top-layer hint stays visible inside the scrolling outline and the block dialog.
export function hint(id, label, content, description) {
  function show(e) {
    if (e.type === 'pointerenter' && e.pointerType === 'touch') return
    const trigger = e.currentTarget.closest('.with-hint').querySelector('button')
    const tip = document.getElementById(id)
    if (tip.matches(':popover-open')) return
    const r = trigger.getBoundingClientRect()
    tip.showPopover()
    const above = r.top >= tip.offsetHeight + 8
    tip.style.top = (above ? r.top - tip.offsetHeight : r.bottom) + 'px'
    tip.style.left =
      Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2)) +
      'px'
  }
  function hide(e) {
    if (
      e.pointerType === 'touch' ||
      (e.type === 'pointerleave' && e.currentTarget.matches(':has(:focus-visible)'))
    )
      return
    document.getElementById(id)?.hidePopover()
  }
  return html`<span class="with-hint" @pointerenter=${show} @pointerleave=${hide}>
    ${content}
    <button class="icon hint-button" type="button" aria-label=${label} aria-describedby=${id}
      @focus=${show} @blur=${hide} @click=${show}>${icon('info')}</button>
    <span id=${id} class="hint" role="tooltip" popover="auto">${description}</span>
  </span>`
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
    const above = r.bottom + item.offsetHeight + 12 > innerHeight
    const top = above ? r.top - item.offsetHeight - 4 : r.bottom + 4
    item.style.top = Math.max(8, top) + 'px'
    const left = Math.max(8, Math.min(innerWidth - item.offsetWidth - 8, r.right - item.offsetWidth))
    item.style.left = left + 'px'
    item.style.transformOrigin = r.left + r.width / 2 - left + 'px ' + (above ? 'bottom' : 'top')
    item.querySelector('button')?.focus()
  }
  return html`<button type="button" class="icon" title=${label} aria-label=${label} aria-haspopup="true"
     aria-controls=${'menu-' + id} @click=${show}>${icon(glyph)}</button>
     <div popover="auto" class="menu" id=${'menu-' + id} @click=${closeMenus}>${items}</div>`
}
export function loadImages(doc) {
  const entries = doc.validation.assets.filter((a) => a.uses).map((a) => [a.name, a])
  const loaded = reusableImages(doc, s.shown, s.images)
  let reported = false
  return loadMedia(
    entries,
    (asset, signal) => api.media(doc, asset.name, !asset.error, signal),
    (error) => {
      if (
        reported ||
        ['missing_media', 'image', 'model', 'audio', 'weight', 'dimensions'].includes(error.message)
      )
        return
      reported = true
      toast(explain(error), true)
    },
    loaded,
  )
}
export function thumbnail(images, key, alt = '', fallback = nothing) {
  const picture = (url) => (url ? html`<img src=${url} alt=${alt}>` : fallback)
  const pending = images.pending?.get(key)
  if (!pending) return picture(images.get(key))
  return until(
    pending.ready.then(picture),
    html`<span class="media-placeholder" aria-busy="true">${icon('image')}</span>`,
  )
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
