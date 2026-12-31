import { guard } from 'lit-html/directives/guard.js'
import { api } from './api.mjs'
import { labels as l, t, date, bytes, blockLabel, language, explain } from './i18n.mjs'
import {
  s,
  nav,
  html,
  nothing,
  btn,
  ib,
  icon,
  hint,
  act,
  toast,
  dialog,
  input,
  options,
  notice,
  loadImages,
  release,
} from './ui.mjs'
import { appearanceDiff, editAppearance } from './appearance.mjs'
import { cardMenu } from './library.mjs'
import { normalize } from './model.mjs'
import { blockFields } from './block-fields.mjs'
import { reviewTypography, typographyLabel } from './typography-view.mjs'
import { typesetText } from './typesetter.mjs'
import { dragBlock, reorder } from './reorder.mjs'

const filename = (names) => names?.join(', ')
const indexLabel = (i) => String(i + 1).padStart(2, '0')
const number = (sha) => s.versions.length - s.versions.findIndex((v) => v.sha === sha)
const versionLabel = (sha) => t('Версия ', 'Version ') + number(sha)
export async function openProject(ref, scrollTo = 0, saved = null) {
  const [doc, versions, links] = await Promise.all([
    saved ?? api.open(ref),
    api.versions(ref),
    api.links(ref),
  ])
  const images = loadImages(doc)
  release(images)
  Object.assign(s, {
    doc,
    versions,
    links,
    shown: doc,
    images,
    compare: null,
    compareImages: null,
    page: 'preview',
    view: 'project',
    selected: scrollTo,
    offline: false,
    zoom: 0,
    phone: false,
    transfer: null,
    previewPosition: null,
    outline: innerWidth > 810,
  })
  nav.render()
  if (scrollTo) requestAnimationFrame(() => reveal(scrollTo))
  else window.scrollTo(0, 0)
}
export async function changePage(page) {
  if (s.page === 'preview') {
    s.previewPosition = {
      top: window.scrollY,
      zoom: s.zoom,
      left: document.querySelector('.paper-scroll')?.scrollLeft || 0,
      outline: document.querySelector('.structure nav')?.scrollTop || 0,
    }
  }
  if (page === 'preview') {
    s.transfer = null
    const images = s.shown === s.doc ? s.images : loadImages(s.doc)
    release(images)
    s.shown = s.doc
    s.images = images
    s.compare = null
    s.compareImages = null
  } else if (page === 'versions') await inspectVersion(s.versions[0].sha)
  else if (page === 'transfer') await nav.prepareTransfer()
  s.page = page
  const position = s.previewPosition
  if (page !== 'preview' || !position) return window.scrollTo(0, 0)
  s.zoom = position.zoom
  requestAnimationFrame(() => {
    if (s.view !== 'project' || s.page !== 'preview' || s.previewPosition !== position) return
    document.querySelector('.structure nav')?.scrollTo(0, position.outline)
    document.querySelector('.paper-scroll')?.scrollTo(position.left, 0)
    window.scrollTo(0, position.top)
  })
}
export function saveChanges(doc) {
  const paths = doc.changed
  if (!paths.length) return
  dialog(
    l('save'),
    html`
    <p>${t('Эти файлы изменились на диске. Проверьте, что сохранить в версии.', 'These files changed on disk. Check the list before saving this version.')}</p>
    <ul class="paths">${paths.map((name) => html`<li>${name} ${doc.staged?.includes(name) ? t('· в индексе', '· staged') : ''}</li>`)}</ul>
    ${input(t('Название версии', 'Version name'), 'title', t('Правки из рабочей папки', 'Saved external changes'), 180)}`,
    l('save'),
    async (data) => {
      await api.action(doc, 'versions', { paths, title: data.get('title') })
      if (s.view === 'library') await nav.library()
      else await openProject(doc)
      toast(l('saved'))
    },
  )
}

export function preview(doc, images, onBlock = null, compact = false, original = false, phone = false) {
  return html`<pereplet-preview .data=${{ doc, images, language: language(), onBlock, compact, original, phone }}></pereplet-preview>`
}
function reveal(i) {
  s.selected = i
  if (innerWidth <= 810) s.outline = false
  nav.render()
  document.querySelector('.sheet pereplet-preview')?.reveal(i)
}
export function toggleOutline() {
  s.outline = !s.outline
  nav.render()
  if (innerWidth > 810) return
  const target = document.querySelector(s.outline ? '.structure .close-outline' : '.outline-toggle')
  target?.focus({ preventScroll: true })
  if (s.outline) document.querySelector('.structure')?.scrollIntoView({ block: 'start' })
}
function showAppearance() {
  if (s.doc.changed.length) return saveChanges(s.doc)
  editAppearance(s.doc, s.images, openProject)
}
function issueLabel(issue) {
  return language() === 'ru' ? issue.message : explain(issue.code)
}
function validation() {
  const { issues, assets } = s.doc.validation
  return html`<div class="validation">
    <div class="row">${
      issues.length
        ? html`<span class="badge problems">${icon('circle-alert')} ${t('Замечания', 'Issues')} (${issues.length})</span>`
        : hint(
            'validation-hint',
            t('Что проверено?', 'What was checked?'),
            html`<span class="badge clean">${icon('circle-check')} ${t('Проверено', 'Validated')}</span>`,
            t(
              'В локальной версии нет замечаний. Черновик HSE Design проверяется отдельно при переносе.',
              'No issues were found in the local version. Pereplet checks the HSE Design draft separately during transfer.',
            ),
          )
    }
      ${assets.length ? btn('images', t('Медиа', 'Media'), mediaDialog, 'small', !!pendingMove) : nothing}</div>
    ${issues.map(
      (
        issue,
      ) => html`<button class="issue" @click=${() => (issue.field === 'cover' ? showAppearance() : reveal(issue.block ?? 0))}>
      ${issue.block !== undefined ? html`<strong>${indexLabel(issue.block)}</strong>` : nothing}${issueLabel(issue)}</button>`,
    )}
  </div>`
}
function fileDetails(a) {
  if (a.width && a.height) return a.width + ' × ' + a.height
  const format = a.name.split('.').at(-1).toUpperCase()
  if (a.duration_ms !== undefined) {
    const sec = Math.round(a.duration_ms / 1000)
    return [
      format,
      Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'),
      a.sample_rate / 1000 + t(' кГц', ' kHz'),
    ].join(' · ')
  }
  return [format, a.model_version].filter(Boolean).join(' ')
}
function mediaDialog() {
  const assets = s.doc.validation.assets
  const need = assets.filter((a) => a.error && a.original_bytes > 0).map((a) => a.name)
  dialog(
    t('Медиа', 'Media'),
    html`<div class="stack">
    ${assets.map(
      (a) => html`<div class="detail">
      <h3>${a.name}</h3>${a.is_cover ? html`<small>${l('cover')}</small>` : nothing}
      <span class="row muted">${a.received ? t('Копия с HSE Design', 'Copy from HSE Design') : t('Оригинал', 'Original')} <span>${bytes(a.original_bytes)}</span></span>
      ${
        a.error
          ? html`<div class="warning">${issueLabel({ message: a.error, code: a.code })}</div>`
          : html`<span class="meta-pair">${t('Для переноса', 'For transfer')} <strong>${bytes(a.bytes)}</strong><small>${fileDetails(a)}</small></span>`
      }
    </div>`,
    )}
  </div>`,
    need.length ? t('Обновить копии', 'Update copies') : null,
    async () => {
      await api.action(s.doc, 'optimize', { names: need })
      await openProject(s.doc)
      toast(t('Копии обновлены. Сохраните версию.', 'Copies updated. Save a version.'))
    },
  )
}
function editBlock(i, add = false) {
  if (pendingMove) return
  const doc = s.doc
  if (doc.changed.length) return saveChanges(doc)
  const b = add ? {} : structuredClone(doc.blocks[i])
  const fields = blockFields(b, doc, s.images)
  document.getElementById('modal').addEventListener('close', fields.clear, { once: true })
  const title = add ? t('Добавить блок', 'Add block') : indexLabel(i) + ' ' + blockLabel(b.type)
  const message = add ? t('Добавлен блок', 'Added a block') : t('Изменён блок ', 'Edited block ') + (i + 1)
  dialog(
    title,
    (draw, close) => html`
      ${fields.view(draw, input(t('Название версии', 'Version name'), 'message', message, 180))}
      ${
        add
          ? nothing
          : html`<div>${btn(
              'trash-2',
              t('Убрать блок', 'Remove block'),
              () => {
                close()
                removeBlock(doc, i)
              },
              'quiet remove-block',
            )}</div>`
      }`,
    l('save'),
    async (data) => {
      const { block, assets } = fields.read(data)
      const blocks = doc.blocks.slice()
      blocks.splice(i, add ? 0 : 1, block)
      normalize({ version: 1, title: doc.meta.title, blocks: blocks.map(({ id, ...rest }) => rest) })
      const result = await api.edit(doc, { blocks, message: data.get('message') }, assets)
      await openProject(doc, i, result)
      if (!result.written.length) toast(explain('same'))
    },
  )
}
function removeBlock(doc, i) {
  const block = doc.blocks[i]
  dialog(
    t('Убрать блок из проекта?', 'Remove this block?'),
    html`<strong>${indexLabel(i)} ${blockLabel(block.type)}</strong>
      <p>${t('Блок останется в прошлых версиях. Все файлы сохранятся в папке проекта.', 'Previous versions will keep this block. Its files stay in the project folder.')}</p>`,
    t('Убрать блок', 'Remove block'),
    async () => {
      const blocks = doc.blocks.filter((_, index) => index !== i)
      const saved = await api.edit(
        doc,
        { blocks, message: t('Убран блок ', 'Removed block ') + (i + 1) },
        new Map(),
      )
      await openProject(doc, Math.max(0, Math.min(i, blocks.length - 1)), saved)
    },
    { danger: true },
  )
}
// Preview the new order only in the outline. The document and preview stay
// at the last confirmed revision until /edit succeeds.
let pendingMove
async function move(doc, from, to) {
  if (s.doc !== doc || s.page !== 'preview' || s.view !== 'project') throw Error('stale')
  if (from === to) return
  const blocks = reorder(doc.blocks, from, to)
  const message = t(
    `Блок ${from + 1} перемещён на место ${to + 1}`,
    `Moved block ${from + 1} to position ${to + 1}`,
  )
  let next
  pendingMove = { doc, blocks, to }
  try {
    nav.render()
    next = await api.edit(doc, { blocks, message })
    if (s.doc !== doc) return
    s.doc = s.shown = next
    s.selected = to
  } finally {
    pendingMove = null
    nav.render()
  }
  s.versions = await api.versions(next)
  toast(message)
  requestAnimationFrame(() => {
    if (s.doc !== next) return
    const handle = document.querySelectorAll('.structure .grip')[to]
    handle?.focus({ preventScroll: true })
    handle?.closest('.line').scrollIntoView({ block: 'nearest' })
  })
}
function handle(doc, i) {
  const size = doc.blocks.length
  if (size < 2) return nothing
  const commit = (to) => act(() => (doc.changed.length ? saveChanges(doc) : move(doc, i, to)))
  const keyboard = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: size - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    if (!e.repeat && to >= 0 && to < size && to !== i) void commit(to)
  }
  function choosePosition(e) {
    // A real drag also dispatches click. Only a tap or keyboard activation opens the picker.
    if ((e.detail && e.currentTarget.dataset.dragged) || s.busy) return
    if (doc.changed.length) return saveChanges(doc)
    let to = i
    dialog(
      t('Переместить блок ', 'Move block ') + (i + 1),
      html`
       <div class="field"><span>${t('Новое место в списке', 'New position')}</span>
       ${options(
         doc.blocks.map((_, j) => [String(j), String(j + 1)]),
         String(to),
         (v) => {
           to = Number(v)
         },
         t('Позиция блока', 'Block position'),
         'wide',
       )}</div>`,
      t('Переместить', 'Move'),
      () => move(doc, i, to),
    )
  }
  return html`<button class="icon grip" type="button" aria-label=${t('Переместить блок ', 'Move block ') + (i + 1)}
    aria-keyshortcuts="ArrowUp ArrowDown Home End" aria-describedby="grip-help"
    title=${t('Перетащите блок или нажмите, чтобы выбрать место', 'Drag the block or click to choose a position')}
    @pointerdown=${(e) => {
      if (!s.busy && !s.running) dragBlock(e, commit)
    }}
    @keydown=${keyboard} @click=${choosePosition}>${icon('grip-vertical')}</button>`
}
function outline() {
  const pending = pendingMove?.doc === s.doc ? pendingMove : null
  const blocks = pending?.blocks ?? s.doc.blocks
  const selected = pending?.to ?? s.selected
  return html`<div class="outline structure">
    <div class="row aside-title"><h2>${t('Структура', 'Outline')}</h2><span class="muted">${blocks.length}</span>
      ${ib('x', t('Скрыть список блоков', 'Hide block list'), toggleOutline, 'close-outline')}
    </div>
    ${!s.offline && blocks.length > 1 ? html`<span id="grip-help" hidden>${t('Перетащите блок мышью, нажмите на ручку и выберите место или используйте стрелки вверх и вниз.', 'Drag the block, click to choose a position, or use the up and down arrow keys.')}</span>` : nothing}
    <nav aria-label=${t('Блоки презентации', 'Presentation blocks')} aria-busy=${!!pending} ?inert=${!!pending}>${blocks.map(
      (
        b,
        i,
      ) => html`<div class="line ${selected === i ? 'selected' : ''} ${b !== s.doc.blocks[i] ? 'saving' : ''}">
      ${s.offline ? nothing : handle(s.doc, i)}
      <button type="button" class="line-label" aria-current=${selected === i ? 'true' : 'false'} title=${b.anchor || b.text || blockLabel(b.type)} @click=${() => reveal(i)}>
        <span>${indexLabel(i)}</span><span>${typesetText(b.anchor) || blockLabel(b.type)}</span></button>
      ${
        s.offline
          ? nothing
          : html`<div class="line-buttons">
        ${ib('pencil', l('change') + ' · ' + (i + 1), () => editBlock(i))}
      </div>`
      }</div>`,
    )}</nav>
    ${
      s.offline
        ? nothing
        : html`
      ${btn('plus', t('Добавить блок', 'Add block'), () => editBlock(blocks.length, true), 'flat', !!pending || blocks.length >= 100)}
      ${blocks.length ? validation() : nothing}
      ${previewAction()}`
    }
  </div>`
}
function previewAction() {
  if (s.doc.changed.length) return nothing
  if (!s.doc.blocks.length)
    return btn('plus', t('Добавить блок', 'Add block'), () => editBlock(0, true), 'primary add-first')
  return btn(
    'arrow-right',
    t('Перенести', 'Transfer'),
    () => act(() => changePage('transfer')),
    'primary transfer-now',
    !!pendingMove,
  )
}
function zoomControls() {
  return html`<div class="row zoom">
    ${ib(
      'minus',
      t('Уменьшить', 'Zoom out'),
      () => {
        s.zoom = Math.max(50, (s.zoom || 100) - 10)
        nav.render()
      },
      '',
      s.zoom === 50,
    )}
    ${btn(
      null,
      s.zoom ? s.zoom + '%' : t('По ширине', 'Fit width'),
      () => {
        s.zoom = 0
        nav.render()
      },
      'small',
    )}
    ${ib(
      'plus',
      t('Увеличить', 'Zoom in'),
      () => {
        s.zoom = Math.min(180, (s.zoom || 100) + 10)
        nav.render()
      },
      '',
      s.zoom === 180,
    )}
  </div>`
}
function viewSheet(doc, edit = false) {
  const { title, cover, background } = doc.meta
  const data = { title, cover, background, blocks: doc.blocks }
  const phone = !!s.phone && s.page === 'preview'
  const size = phone
    ? 'max-width:' + 3.9 * (s.zoom || 100) + 'px'
    : s.zoom
      ? 'width:' + s.zoom + '%;max-width:none'
      : ''
  return html`<div class="paper-scroll"><div class="sheet" style=${size}>
    ${guard([doc, s.images, edit, s.page, phone, language()], () =>
      preview(data, s.images, edit ? (i) => editBlock(i) : null, false, s.page === 'versions', phone),
    )}
    </div></div>`
}

async function inspectVersion(sha) {
  const shown = await readAt(sha)
  const images = loadImages(shown)
  release(images)
  Object.assign(s, { shown, images, compare: null, compareImages: null, zoom: 0 })
}
async function readAt(sha) {
  return sha ? api.open(s.doc, sha) : s.doc
}
async function compareWith(sha) {
  const current = s.shown.version
  const reversed = sha && number(current) > number(sha)
  const [left, right] = reversed ? [sha, current] : [current, sha]
  const [diff, peer] = await Promise.all([api.compare(s.doc, left, right), readAt(sha)])
  const images = loadImages(peer)
  release(s.images, images)
  s.compare = { peer, diff, left, right, reversed }
  s.compareImages = images
}
function restore() {
  const doc = s.doc,
    sha = s.shown.version
  if (doc.changed.length) return saveChanges(doc)
  dialog(
    t('Восстановить версию?', 'Restore version?'),
    html`
    <p class="meta-pair">${versionLabel(sha)} <code>${sha.slice(0, 8)}</code></p>
    <p class="muted">${t(
      'Pereplet вернёт текст, изображения и оформление в рабочую папку и создаст новую версию. Остальная история сохранится.',
      'Pereplet restores the text, images and appearance in a new version. Earlier versions stay in the history.',
    )}</p>`,
    l('restore'),
    async () => {
      await api.action(doc, 'restore', { version: sha })
      await openProject(doc)
      toast(l('saved'))
    },
  )
}
function comparison() {
  const { diff, left, right, reversed } = s.compare
  const [oldImages, newImages] = reversed ? [s.compareImages, s.images] : [s.images, s.compareImages]
  const [before, after] = reversed ? [s.compare.peer, s.shown] : [s.shown, s.compare.peer]
  const label = (sha) => (sha ? versionLabel(sha) : t('Рабочая папка', 'Working folder'))
  return html`<div class="changes">
    <div class="split diff-head">
      <div>${label(left)}${diff.before !== diff.after ? html`<small>${diff.before}</small>` : nothing}</div>
      <div>${label(right)}${diff.before !== diff.after ? html`<small>${diff.after}</small>` : nothing}</div>
    </div>
    ${appearanceDiff(diff, oldImages, newImages, label(left), label(right))}
    ${diff.changes.map(
      (c) => html`<article class="change">
      <div class="row wrap">
        ${c.flags.map((f) => html`<span class="flag">${l(f)}</span>`)}
        <span>${t('Блок ', 'Block ')}${indexLabel(c.old_index ?? c.new_index)}${c.flags.includes('moved') ? ' → ' + indexLabel(c.new_index) : ''}</span>
      </div>
      <div class="split">${[
        [c.before, oldImages, left, c.after, before.meta.background],
        [c.after, newImages, right, c.before, after.meta.background],
      ].map(([b, images, sha, other, background]) =>
        b
          ? html`<div><small class="narrow-only">${label(sha)}</small>${b.anchor ? html`<small>${b.anchor}</small>` : nothing}${preview({ blocks: [b], other, background }, images, null, true)}
           ${b.files ? html`<small>${filename(b.files)}</small>` : nothing}</div>`
          : html`<span class="absent">—</span>`,
      )}
      </div>
    </article>`,
    )}
    ${
      !diff.paths.length
        ? notice(explain('same'))
        : html`<details><summary>${t('Изменённые файлы', 'Changed files')} (${diff.paths.length})</summary>
       <ul class="paths">${diff.paths.map((p) => html`<li>${p}</li>`)}</ul></details>`
    }
  </div>`
}
export function closeComparison() {
  s.compare = null
  s.compareImages = null
  release(s.images)
  nav.render()
}
function versions() {
  const current = s.shown.version
  const index = s.versions.findIndex((v) => v.sha === current)
  return html`<section class="workspace has-outline history">
    <div class="outline">
      <div class="row aside-title"><h2>${l('versions')}</h2><span class="muted">${s.versions.length}</span></div>
      <nav class="timeline" aria-label=${l('versions')}>${s.versions.map(
        (
          v,
        ) => html`<button type="button" aria-current=${v.sha === current ? 'true' : 'false'} title=${v.sha} class="version ${v.sha === current ? 'selected' : ''}"
        @click=${() => act(() => inspectVersion(v.sha))}>
         <span class="v-num">${number(v.sha)}</span>
         <span><strong>${v.title}</strong><small>${date(v.date, true)}</small></span>
       </button>`,
      )}</nav>
    </div>
    <div class="canvas">
      <div class="row viewbar wrap">
        <h2>${versionLabel(current)}</h2>
        <div class="row wrap">
          ${
            s.compare
              ? html`
            ${options(
              [
                ['', t('Рабочая папка', 'Working folder')],
                ...s.versions.filter((v) => v.sha !== current).map((v) => [v.sha, versionLabel(v.sha)]),
              ],
              s.compare.peer.version || '',
              (v) => act(() => compareWith(v || null)),
              t('Сравнить с', 'Compare with'),
            )}
            ${ib('x', l('close'), closeComparison)}`
              : btn('git-compare', t('Сравнить', 'Compare'), () =>
                  act(() => compareWith(index === 0 ? s.versions[1]?.sha : null)),
                )
          }
          ${current !== s.doc.head ? btn('rotate-ccw', l('restore'), restore, 'primary') : nothing}
        </div>
      </div>
      ${s.compare ? comparison() : viewSheet(s.shown)}
    </div>
  </section>`
}
export function projectLabel() {
  const { doc, offline } = s
  return html`<div class="row doc-label" ?inert=${!!pendingMove}>
    ${ib('arrow-left', offline ? t('Вернуться к подключению', 'Back to connection') : l('library'), nav.home, 'go-home')}
    <h1 title=${doc.meta.title}>${typesetText(doc.meta.title)}</h1>
    ${!offline ? cardMenu(doc, () => act(() => openProject(doc))) : nothing}
    ${
      offline || !doc.changed.length
        ? html`<span class="row muted saved" role="status">
      ${pendingMove ? t('Сохраняем порядок…', 'Saving order…') : offline ? t('Локальный просмотр', 'Offline preview') : html`${icon('check')}${l('clean')}`}
    </span>`
        : nothing
    }
  </div>`
}
export function projectAction() {
  if (s.offline) return nothing
  const toVersions = s.page === 'preview'
  return btn(
    toVersions ? 'history' : 'eye',
    l(toVersions ? 'versions' : 'preview'),
    () => act(() => changePage(toVersions ? 'versions' : 'preview')),
    'quiet version-action',
    !!pendingMove,
  )
}
export function projectView() {
  const doc = s.doc
  const hasBlocks = !!doc.blocks.length
  const showOutline = hasBlocks && s.outline
  if (s.page === 'transfer') return nav.transferView()
  return html`<main class="project container">
    ${
      doc.changed.length
        ? html`<div class="row dirty-note wrap">
      <span>${t('Изменённые файлы', 'Changed files')} (${doc.changed.length})</span>
      ${btn('git-commit-horizontal', l('save'), () => saveChanges(doc), 'primary')}</div>`
        : nothing
    }
    ${
      s.page === 'versions'
        ? versions()
        : html`
      <section class="workspace ${showOutline ? 'has-outline' : ''}">
        ${showOutline ? outline() : nothing}
        <div class="canvas">
          <div class="row viewbar">
            <div class="row view-switch">
            ${
              hasBlocks
                ? html`<button type="button" class="outline-toggle" aria-expanded=${s.outline}
                 aria-label=${t('Блоки', 'Blocks')} title=${s.outline ? t('Скрыть список блоков', 'Hide block list') : t('Показать список блоков', 'Show block list')}
                 @click=${toggleOutline}>${icon(s.outline ? 'panel-left-close' : 'panel-left-open')}<span>${t('Блоки', 'Blocks')}</span></button>`
                : nothing
            }
            ${ib(
              s.phone ? 'monitor' : 'smartphone',
              s.phone ? t('Вид на компьютере', 'Desktop view') : t('Вид на телефоне', 'Mobile view'),
              () => {
                s.phone = !s.phone
                s.zoom = 0
                nav.render()
              },
              'phone-switch' + (s.phone ? ' current' : ''),
            )}
            </div>
            ${zoomControls()}
            ${
              !s.offline
                ? html`<div class="row paper-tools">
                ${
                  hasBlocks
                    ? html`<button type="button" class="paper-action" aria-label=${typographyLabel()} title=${typographyLabel()}
                  ?disabled=${!!pendingMove || !doc.validation.valid} @click=${() => reviewTypography(openProject, saveChanges)}>
                  ${icon('type')}<span>${typographyLabel()}</span></button>`
                    : nothing
                }
                <button type="button" class="paper-action appearance-open" ?disabled=${!!pendingMove} title=${l('appearance')} aria-label=${l('appearance')} @click=${showAppearance}>
                ${icon('palette')}<span>${l('appearance')}</span></button>
              </div>`
                : html`<span></span>`
            }
          </div>
          ${!showOutline && !s.offline ? previewAction() : nothing}
          ${viewSheet(doc, !s.offline)}
        </div>
      </section>`
    }
  </main>`
}
