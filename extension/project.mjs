import { api } from './api.mjs'
import { labels as l, t, date, bytes, count, blockLabel, language, explain } from './i18n.mjs'
import {
  s,
  nav,
  html,
  nothing,
  btn,
  ib,
  icon,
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
import { textField } from './text-field.mjs'
import { reviewTypography, typographyLabel } from './typography-view.mjs'
import { typesetText } from './typesetter.mjs'
import { dragBlock, reorder } from './reorder.mjs'

const filename = (names) => names?.join(', ')
const indexLabel = (i) => String(i + 1).padStart(2, '0')
const number = (sha) => s.versions.length - s.versions.findIndex((v) => v.sha === sha)
const versionLabel = (sha) => t('Версия ', 'Version ') + number(sha)
export async function openProject(ref, scrollTo = 0) {
  const [doc, versions, links] = await Promise.all([api.open(ref), api.versions(ref), api.links(ref)])
  const images = await loadImages(doc)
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
    outline: innerWidth >= 810,
  })
  nav.render()
  if (scrollTo) requestAnimationFrame(() => reveal(scrollTo))
  else window.scrollTo(0, 0)
}
export async function changePage(page) {
  if (page === 'preview') {
    const images = s.shown === s.doc ? s.images : await loadImages(s.doc)
    release(images)
    s.shown = s.doc
    s.images = images
    s.compare = null
    s.compareImages = null
  } else if (page === 'versions') await inspectVersion(s.versions[0].sha)
  else if (page === 'transfer') await nav.prepareTransfer()
  s.page = page
  window.scrollTo(0, 0)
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
  nav.render()
  document.querySelector('.sheet pereplet-preview')?.reveal(i)
  if (innerWidth < 810) {
    s.outline = false
    nav.render()
  }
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
    <div class="row"><span class="row">${icon(issues.length ? 'circle-alert' : 'circle-check')}
      ${issues.length ? t('Замечания', 'Issues') + ' (' + issues.length + ')' : t('Проверено', 'Validated')}</span>
      ${assets.length ? btn('images', t('Медиа', 'Media'), mediaDialog, 'small') : nothing}</div>
    ${issues.map(
      (
        issue,
      ) => html`<button class="issue" @click=${() => (issue.field === 'cover' ? showAppearance() : reveal(issue.block ?? 0))}>
      ${issue.block !== undefined ? html`<strong>${indexLabel(issue.block)}</strong>` : nothing}${issueLabel(issue)}</button>`,
    )}
  </div>`
}
function mediaDialog() {
  const assets = s.doc.validation.assets
  const need = assets.filter((a) => a.error && a.original_bytes > 0).map((a) => a.name)
  dialog(
    t('Изображения', 'Images'),
    html`<div class="stack">
    ${assets.map(
      (a) => html`<div class="detail">
      <h3>${a.name}</h3>${a.is_cover ? html`<small>${l('cover')}</small>` : nothing}
      <span class="row muted">${a.received ? t('Копия с HSE Design', 'Copy from HSE Design') : t('Оригинал', 'Original')} <span>${bytes(a.original_bytes)}</span></span>
      ${
        a.error
          ? html`<div class="warning">${issueLabel({ message: a.error, code: a.code })}</div>`
          : html`<span class="meta-pair">${t('Для переноса', 'For transfer')} <strong>${bytes(a.bytes)}</strong><small>${a.width} × ${a.height}</small></span>`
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
  const doc = s.doc
  if (doc.changed.length) return saveChanges(doc)
  const b = add ? {} : structuredClone(doc.blocks[i])
  let type = b.type || 'text'
  const names = b.files?.slice() || []
  const inputs = new Map()
  const selectedImages = new Map()
  document.getElementById('modal').addEventListener(
    'close',
    () => {
      for (const url of selectedImages.values()) URL.revokeObjectURL(url)
      selectedImages.clear()
    },
    { once: true },
  )
  const textTypes = ['text', 'heading']
  const all = ['text', 'heading', 'image', 'pair', 'slider']
  const isMedia = () => !textTypes.includes(type)
  const title = add ? t('Добавить блок', 'Add block') : indexLabel(i) + ' ' + blockLabel(type)
  const message = add ? t('Добавлен блок', 'Added a block') : t('Изменён блок ', 'Edited block ') + (i + 1)
  dialog(
    title,
    (draw) => html`
    ${
      add
        ? options(
            all.map((x) => [x, blockLabel(x)]),
            type,
            (value) => {
              type = value
              names.length = 0
              inputs.clear()
              draw()
            },
            t('Тип блока', 'Block type'),
            'wide',
          )
        : nothing
    }
    ${
      !isMedia()
        ? html`
      ${textField(type, b.text)}
      ${type === 'heading' ? html`<label class="field"><span>${t('Фон заголовка', 'Heading background')}</span><input type="color" name="color" .value=${b.color || '#151515'}></label>` : nothing}
    `
        : html`
      ${
        !add
          ? html`<div class="stack">${names.map(
              (name, j) => html`
        <label class="image-input">
          ${selectedImages.has(j) || (!inputs.has(j) && s.images.has(name)) ? html`<img src=${selectedImages.get(j) || s.images.get(name)} alt="">` : icon('image')}
          <span>${name}</span>${icon(inputs.has(j) ? 'check' : 'replace')}
          <input type="file" aria-label=${t('Заменить ', 'Replace ') + name} accept=".png,.jpg,.jpeg,.gif"
            @change=${(e) => {
              const file = e.target.files[0]
              if (file) {
                if (selectedImages.has(j)) URL.revokeObjectURL(selectedImages.get(j))
                selectedImages.delete(j)
                if (['image/png', 'image/jpeg', 'image/gif'].includes(file.type)) {
                  selectedImages.set(j, URL.createObjectURL(file))
                }
                inputs.set(j, file)
                names[j] = file.name.normalize('NFC')
                draw()
              }
            }}>
        </label>`,
            )}</div>`
          : html`
        <label class="field"><span>${t('PNG, JPG или GIF', 'PNG, JPG or GIF')}</span>
          <input type="file" accept=".png,.jpg,.jpeg,.gif" ?multiple=${type !== 'image'} required
            @change=${(e) => {
              inputs.clear()
              names.length = 0
              Array.from(e.target.files).forEach((file, k) => {
                inputs.set(k, file)
                names.push(file.name.normalize('NFC'))
              })
            }}>
        </label>`
      }
      <label class="field"><span>${t('Подпись', 'Caption')}</span><textarea rows="3" name="caption" maxlength="200" .value=${b.caption || ''}></textarea></label>
    `
    }
    <label class="field"><span>${t('Пункт меню', 'Menu label')}</span><input name="anchor" maxlength="60" .value=${b.anchor || ''}></label>
    ${input(t('Название версии', 'Version name'), 'message', message, 180)}`,
    l('save'),
    async (data) => {
      const block = b.id ? { type, id: b.id } : { type }
      if (type === 'text' && /[<>]/.test(data.get('text'))) block.format = 'html'
      for (const field of ['text', 'anchor', 'caption', 'color'])
        if (data.get(field)) block[field] = data.get(field)
      const assets = new Map()
      if (isMedia()) {
        for (const [j, file] of inputs) {
          let name = names[j]
          // Replacing a shared image must never replace it in unrelated blocks.
          if (
            doc.validation.assets.some((a) => a.name === name && (a.uses > 1 || b.files?.[j] !== name)) ||
            assets.has(name)
          ) {
            name = crypto.randomUUID().slice(0, 8) + '-' + name
            names[j] = name
          }
          assets.set(name, file)
        }
        block.files = names
      }
      const blocks = doc.blocks.slice()
      blocks.splice(i, add ? 0 : 1, block)
      normalize({ version: 1, title: doc.meta.title, blocks: blocks.map(({ id, ...rest }) => rest) })
      const result = await api.edit(doc, { blocks, message: data.get('message') }, assets)
      await openProject(doc, i)
      if (!result.written.length) toast(explain('same'))
    },
  )
}
async function move(doc, from, to) {
  if (s.doc !== doc || s.page !== 'preview' || s.view !== 'project') throw Error('stale')
  if (from === to) return
  const blocks = reorder(doc.blocks, from, to)
  const message = t(
    `Блок ${from + 1} перемещён на место ${to + 1}`,
    `Moved block ${from + 1} to position ${to + 1}`,
  )
  const next = await api.edit(doc, { blocks, message })
  if (s.doc !== doc) return
  s.doc = s.shown = next
  s.selected = to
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
  const blocks = s.doc.blocks
  return html`<aside class="outline structure">
    <div class="row aside-title"><h2>${t('Структура', 'Outline')}</h2><span class="muted">${blocks.length}</span></div>
    ${!s.offline && blocks.length > 1 ? html`<span id="grip-help" hidden>${t('Перетащите блок мышью, нажмите на ручку и выберите место или используйте стрелки вверх и вниз.', 'Drag the block, click to choose a position, or use the up and down arrow keys.')}</span>` : nothing}
    <nav aria-label=${t('Блоки презентации', 'Presentation blocks')}>${blocks.map(
      (b, i) => html`<div class="line ${s.selected === i ? 'selected' : ''}">
      ${s.offline ? nothing : handle(s.doc, i)}
      <button type="button" class="line-label" aria-current=${s.selected === i ? 'true' : 'false'} title=${b.anchor || b.text || blockLabel(b.type)} @click=${() => reveal(i)}>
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
      ${btn('plus', t('Добавить блок', 'Add block'), () => editBlock(blocks.length, true), 'flat', blocks.length >= 100)}
      ${validation()}
      ${transferButton()}`
    }
  </aside>`
}
function transferButton() {
  const doc = s.doc
  const go = () => act(() => (doc.changed.length ? saveChanges(doc) : changePage('transfer')))
  return btn('arrow-left-right', t('Перенести', 'Transfer'), go, 'primary transfer-now', !doc.blocks.length)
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
    ${preview(data, s.images, edit ? (i) => editBlock(i) : null, false, s.page === 'versions', phone)}
    ${
      !data.blocks.length
        ? html`<div class="empty first-block">
        <p>${t('Соберите презентацию с локальным агентом или добавьте первый блок.', 'Use your local agent or add the first block here.')}</p>
        ${edit ? btn('plus', t('Добавить блок', 'Add block'), () => editBlock(0, true), 'primary') : nothing}
        </div>`
        : nothing
    }
    </div></div>`
}

async function inspectVersion(sha) {
  const [shown, images] = await readAt(sha)
  release(images)
  Object.assign(s, { shown, images, compare: null, compareImages: null, zoom: 0 })
}
async function readAt(sha) {
  const shown = sha ? await api.open(s.doc, sha) : s.doc
  return [shown, await loadImages(shown)]
}
async function compareWith(sha) {
  const current = s.shown.version
  const reversed = sha && number(current) > number(sha)
  const [left, right] = reversed ? [sha, current] : [current, sha]
  const [diff, [peer, images]] = await Promise.all([api.compare(s.doc, left, right), readAt(sha)])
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
function versions() {
  const current = s.shown.version
  const index = s.versions.findIndex((v) => v.sha === current)
  return html`<section class="workspace has-outline history">
    <aside class="outline">
      <div class="row aside-title"><h2>${l('versions')}</h2><span class="muted">${s.versions.length}</span></div>
      <nav class="timeline">${s.versions.map(
        (
          v,
        ) => html`<button type="button" aria-current=${v.sha === current ? 'true' : 'false'} class="version ${v.sha === current ? 'selected' : ''}"
        @click=${() => act(() => inspectVersion(v.sha))}>
         <span class="v-num">${number(v.sha)}</span>
         <span><strong>${v.title}</strong><small>${date(v.date, true)}</small><small>${v.sha.slice(0, 8)}</small></span>
       </button>`,
      )}</nav>
    </aside>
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
            ${ib('x', l('close'), () => {
              s.compare = null
              s.compareImages = null
              release(s.images)
              nav.render()
            })}`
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
export function projectView() {
  const doc = s.doc
  return html`<main class="project container">
    <div class="project-heading">
      <div class="row doc-label">
        ${ib('arrow-left', l('library'), nav.home, 'surface')}
        <div><h1>${typesetText(doc.meta.title)}</h1>
          <div class="muted meta-pair" role="status"><span>${count(doc.blocks.length)}</span>
            ${
              s.offline
                ? t('Локальный просмотр', 'Offline preview')
                : doc.changed.length
                  ? l('dirty')
                  : html`<span>${l('clean')}</span><code>${doc.head.slice(0, 8)}</code>`
            }</div></div>
        ${!s.offline ? cardMenu(doc) : nothing}
      </div>
      ${
        !s.offline
          ? html`<div class="row tabs">
        ${[
          ['preview', 'eye'],
          ['versions', 'history'],
          ['transfer', 'arrow-left-right'],
        ].map(
          ([key, shape]) => html`
          <button type="button" class=${key === s.page ? 'selected' : ''} aria-pressed=${s.page === key}
            @click=${() => act(() => changePage(key))}>${icon(shape)}${l(key)}</button>`,
        )}
        ${ib('refresh-cw', l('refresh'), () => act(() => openProject(doc)), 'surface')}
      </div>`
          : nothing
      }
    </div>
    ${
      doc.changed.length
        ? html`<div class="row dirty-note wrap">
      <span>${t('Изменённые файлы', 'Changed files')} (${doc.changed.length})</span>
      ${btn('git-commit-horizontal', l('save'), () => saveChanges(doc), 'primary')}</div>`
        : nothing
    }
    ${
      s.page === 'transfer'
        ? nav.transferView()
        : s.page === 'versions'
          ? versions()
          : html`
      <section class="workspace ${s.outline ? 'has-outline' : ''}">
        ${s.outline ? outline() : nothing}
        <div class="canvas">
          <div class="row viewbar">
            <div class="row view-switch">
            ${ib(s.outline ? 'panel-left-close' : 'panel-left-open', t('Структура', 'Outline'), () => {
              s.outline = !s.outline
              nav.render()
            })}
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
                ${ib('type', typographyLabel(), () => reviewTypography(openProject, saveChanges), '', !doc.validation.valid)}
                <button type="button" class="appearance-open" title=${l('appearance')} aria-label=${l('appearance')} @click=${showAppearance}>
                ${icon('palette')}<span>${l('appearance')}</span></button>
                ${ib('folder-open', l('folder'), () => nav.path(doc))}
              </div>`
                : html`<span></span>`
            }
          </div>
          ${!s.outline && !s.offline ? transferButton() : nothing}
          ${viewSheet(doc, !s.offline)}
        </div>
      </section>`
    }
  </main>`
}
