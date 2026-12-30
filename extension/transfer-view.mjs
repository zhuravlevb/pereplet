import { api, transport } from './api.mjs'
import { downloadCover, swatch } from './appearance.mjs'
import { printVersion, typesetText } from './typesetter.mjs'
import { typographyChoice, typographyDiff } from './typography-view.mjs'
import { coverBytes, sameAppearance } from './model-appearance.mjs'
import { inEditor } from './editor.mjs'
import { boundSend } from './binding.mjs'
import { ModelEditor, ModelStore } from './simulator.mjs'
import {
  execute,
  fetchAttachment,
  inspectResume,
  needsRemovalConsent,
  planTransfer,
  plannedUploads,
  progressOf,
  uid,
} from './transfer.mjs'
import { keyed } from 'lit-html/directives/keyed.js'
import { blockFields } from './block-fields.mjs'
import { imageFile } from './contracts.mjs'
import { describeBlock, quoteNames } from './compare-fields.mjs'
import { nativeBlock, readRemote, legacy } from './merge.mjs'
import { bytes, date, count, blockLabel, explain } from './i18n.mjs'
import {
  s,
  nav,
  html,
  nothing,
  btn,
  ib,
  icon,
  l,
  t,
  act,
  toast,
  clipboard,
  dialog,
  options,
  notice,
  destination,
  chooseLibrary,
  back,
  urlOf,
} from './ui.mjs'

const store = new ModelStore()
const keyOf = (mode, id) => mode + ':' + id
const last = (id) => '…' + id?.slice(-8)
const jobTitle = (job) => (job.target.startsWith('model:') ? l('model') : 'HSE Design')
const targetLabel = (target) =>
  target.startsWith('model:') ? l('model') + ' ' + last(target) : 'HSE Design ' + last(target)
const modeLabel = (mode) => (mode === 'model' ? l('model') : 'HSE Design')
const versionOptions = () =>
  s.versions.map((v, i) => [v.sha, s.versions.length - i + '. ' + v.title + ' (' + v.sha.slice(0, 8) + ')'])
const bindingHint = () =>
  t(
    'Войдите на hsedesign.ru, откройте нужную работу и нажмите значок Pereplet в этой вкладке.',
    'Sign in at hsedesign.ru, open the project and click the Pereplet icon on that tab.',
  )
const modelHint = () =>
  t(
    'Учебный черновик хранится в этом браузере. Pereplet ничего не отправляет на сайт.',
    'This test draft stays in your browser. Pereplet sends nothing to the site.',
  )
function getEditor(mode, id) {
  if (mode === 'model') return new ModelEditor(store, id)
  if (!s.binding || s.binding.id !== id) throw Error('tab')
  return { model: false, id, send: boundSend(chrome, s.binding, inEditor) }
}
const initial = (kind, mode) => ({
  kind,
  mode,
  library: chooseLibrary(),
  step: 'select',
  choices: {},
  thumbnails: new Map(),
  selected: null,
  typography: true,
  autoCover: true,
  autoColor: true,
  doc: kind === 'pull' ? null : s.doc,
  editing: false,
})

export async function prepareTransfer() {
  s.models = await store.list()
  const link = s.links.find((v) => v.target === keyOf('hse', s.binding?.id)) || s.links[0]
  const mode = link ? link.target.split(':')[0] : 'hse'
  s.transfer = initial(link && !link.common.partial ? 'sync' : 'push', mode)
  if (link) s.transfer.selected = link.target.split(':')[1]
  refreshChoice()
}
function refreshChoice() {
  const m = s.transfer
  m.choices = {}
  m.plan = null
  m.error = null
  m.stop = false
  m.step = 'select'
  if (m.kind === 'push' && m.mode === 'model') m.selected = uid()
  else if (m.mode === 'hse') m.selected = s.binding?.id
  else if (m.kind === 'pull')
    m.selected = s.models.some((item) => item.id === m.selected) ? m.selected : s.models[0]?.id
  else
    m.selected = s.links
      .find((item) => item.target.startsWith('model:') && !item.common.partial)
      ?.target.split(':')[1]
}
export function pull(mode = 'hse', id = null) {
  return act(async () => {
    s.models = await store.list()
    s.view = 'move'
    s.transfer = initial('pull', mode)
    s.transfer.selected = id
    refreshChoice()
    window.scrollTo(0, 0)
  })
}
async function loadChoices(m, plan) {
  const { job } = plan
  for (const c of plan.conflicts) {
    if (c.kind === 'cover') {
      for (const digest of [c.local, c.remote]) {
        if (!digest || m.thumbnails.has(digest)) continue
        if (digest === c.local) m.thumbnails.set(digest, urlOf(await api.media(m.doc, m.doc.meta.cover)))
        else {
          const file = await m.editor.readCover(job.body.expected.stamp, digest)
          m.thumbnails.set(digest, urlOf(new Blob([await coverBytes(file, digest)], { type: 'image/jpeg' })))
        }
      }
      continue
    }
    if (!mediaChanged(c)) continue
    for (const block of [c.local, c.remote]) {
      for (const [i, digest] of (block?.media || []).entries()) {
        if (!imageFile(block.files[i]) || m.thumbnails.has(digest)) continue
        const local = m.doc.validation.assets.find((row) => row.copy === digest && !row.error)
        const pair = Object.entries(job.body.files).find(([, meta]) => meta.hash === digest)
        if (!local && !pair) throw Error('missing_media')
        const blob = local
          ? await api.media(m.doc, local.name)
          : await fetchAttachment(job, transport(m.editor), job.body.expected.stamp, ...pair)
        m.thumbnails.set(digest, urlOf(blob))
      }
    }
  }
}
async function preparePlan() {
  const m = s.transfer
  m.error = null
  try {
    m.editor = getEditor(m.mode, m.selected)
    const common =
      m.kind === 'sync' ? s.links.find((item) => item.target === keyOf(m.mode, m.selected))?.common : null
    const plan = await planTransfer({
      editor: m.editor,
      local: m.doc,
      library: m.library,
      kind: m.kind,
      common,
      choices: m.choices,
      typography: m.typography,
      cover: m.autoCover,
      background: m.autoColor,
    })
    if (
      m.plan &&
      (m.plan.job.body.expected?.stamp !== plan.job.body.expected?.stamp ||
        !sameAppearance(m.plan.job.body.expected?.appearance, plan.job.body.expected?.appearance))
    ) {
      refreshChoice()
      throw Error('stale')
    }
    await loadChoices(m, plan)
    m.plan = plan
    m.confirmRemove = false
    m.step = 'review'
  } catch (e) {
    m.error = explain(e)
  }
}
function switchMode(mode) {
  const m = s.transfer
  m.mode = mode
  if (m.kind !== 'pull') {
    m.kind = s.links.some((link) => link.target.startsWith(mode + ':') && !link.common.partial)
      ? 'sync'
      : 'push'
    m.doc = s.doc
  }
  refreshChoice()
  nav.render()
}
function chooseTab(m) {
  const title = m.typography ? typesetText(m.doc?.meta.title) : m.doc?.meta.title
  const push = m.kind === 'push'
  dialog(
    push
      ? t('Откройте пустой черновик', 'Choose an empty draft')
      : t('Выберите проект на HSE Design', 'Choose a project on HSE Design'),
    html`
       ${
         push
           ? html`<p>${t('Войдите на hsedesign.ru и создайте пустой черновик с этим названием.', 'Sign in at hsedesign.ru and create an empty draft with this title.')}</p>
         <strong class="draft-title" data-verbatim>${title}</strong>
         <p>${t('На вкладке черновика нажмите значок Pereplet в панели браузера. Затем проверьте список блоков.', 'Open the draft and click Pereplet in the browser toolbar. Then return here to review the transfer.')}</p>`
           : html`<p>${bindingHint()}</p>`
       }
      `,
    push ? t('Скопировать название', 'Copy title') : l('ok'),
    () => (push ? clipboard(title) : undefined),
  )
}
function appearanceHelp(m) {
  if (m.mode === 'model') return nothing
  const body = m.plan?.job?.body
  if (m.kind === 'pull') {
    if (body?.siteCoverSkipped)
      return notice(
        t(
          'На сайте есть обложка, но получить JPEG 1140 × 1600 не удалось. Выберите оригинал в «Оформлении».',
          'The site has a cover, but there’s no accessible 1140 × 1600 JPEG. Add the original in Appearance.',
        ),
        'warn',
      )
    return body
      ? nothing
      : notice(
          t(
            'Pereplet проверит блоки, фон и обложку. Для обложки нужен доступный JPEG 1140 × 1600.',
            'Pereplet checks the blocks, background and cover. The cover must be an accessible 1140 × 1600 JPEG.',
          ),
        )
  }
  const doc = m.doc
  if (!doc || doc.changed.length || (!doc.validation.cover?.valid && !doc.meta.background)) return nothing
  // Download from the exact selected commit, including after a reconnect.
  const pinned = { ...doc, version: doc.version || doc.head }
  const cover = doc.validation.cover
  const background = doc.meta.background
  const card = body?.expected?.card
  const offer = m.step === 'select' && m.kind === 'push'
  const change = (field, label) => html`<label class="type-choice">
    <input type="checkbox" .checked=${m[field]} @change=${(e) => {
      m[field] = e.target.checked
      m.plan = null
      m.error = null
      nav.render()
    }}>
    <span>${label}</span>
  </label>`
  const planned = (action) => body?.remoteOps.some((op) => op.action === action)
  const helpCover = cover?.valid && !planned('siteCover')
  const helpColor = background && !planned('siteColor') && card?.color !== background
  if (!helpCover && !helpColor) return nothing
  return html`<div class="surface-pane notes manual-appearance">
    <h3>${l('appearance')}</h3>
    ${
      helpCover
        ? html`${
            offer
              ? change(
                  'autoCover',
                  t('Загрузить обложку, если в черновике её нет', 'Upload the cover if the draft has none'),
                )
              : html`<p>${
                  card?.state === 'present'
                    ? t(
                        'В черновике уже есть обложка. Она останется на месте.',
                        'The draft keeps its existing cover.',
                      )
                    : t(
                        'Чтобы добавить обложку вручную, скачайте файл и выберите его в карточке проекта.',
                        'Download the cover and choose it in the project settings.',
                      )
                }</p>`
          }
      <div class="row wrap">
        ${btn('download', t('Скачать обложку', 'Download cover'), () => act(() => downloadCover(pinned)), 'flat')}
        <small>JPEG 1140 × 1600 · ${bytes(cover.bytes)}</small>
      </div>`
        : nothing
    }
    ${
      helpColor
        ? html`${
            offer
              ? change(
                  'autoColor',
                  t(
                    'Задать цвет вместо белого фона, если редактор это позволяет',
                    'Set the page color if the background is white and the editor allows it',
                  ),
                )
              : html`<p>${t('Фон останется прежним. Чтобы задать цвет вручную, вставьте код в настройках презентации.', 'To change the current background, paste this code into the page settings.')}</p>`
          }
      <div class="row wrap">
        ${btn('copy', t('Скопировать цвет', 'Copy color'), () => clipboard(background), 'flat')}
        <span class="row">${swatch(background)}<code>${background.toUpperCase()}</code></span>
      </div>
      <small>${t('На телефоне фон страницы белый. Выбранный цвет виден на компьютере.', 'The page is white on phones. Your chosen color appears on desktop.')}</small>`
        : nothing
    }
  </div>`
}
function selection(m) {
  const linked = s.links.filter((link) => link.target.startsWith(m.mode + ':') && !link.common.partial)
  const model = m.mode === 'model'
  const canStart =
    (!model || m.selected) &&
    (m.kind === 'pull' ? m.library : m.doc.validation.valid && !m.doc.changed.length)
  const review =
    m.kind === 'pull'
      ? t('Проверить перед сохранением', 'Review before saving')
      : m.kind === 'sync'
        ? l('sync')
        : model
          ? t('Перенести в локальную модель', 'Transfer to local model')
          : t('Перенести в HSE Design', 'Transfer to HSE Design')
  const hint =
    !model && !m.selected
      ? m.kind === 'push'
        ? t(
            'Сначала выберите пустой черновик. По кнопке откроется инструкция.',
            'You need an empty draft first. This button shows how to select one.',
          )
        : bindingHint()
      : t(
          'Сначала проверьте список изменений. Затем подтвердите перенос.',
          'Review the changes before you confirm the transfer.',
        )
  return html`<div class="transfer-grid">
    <article class="transfer-main surface-pane">
      <div>
        <h2>${m.kind === 'pull' ? modeLabel(m.mode) : 'Pereplet'} ${icon(m.kind === 'sync' ? 'arrow-left-right' : 'arrow-right')}
          ${m.kind === 'pull' ? 'Pereplet' : modeLabel(m.mode)}</h2>
      </div>
      <div class="fields">
        <div class="segmented">
         ${['hse', 'model'].map(
           (
             mode,
           ) => html`<button aria-pressed=${m.mode === mode} type="button" class=${m.mode === mode ? 'selected' : ''}
              @click=${() => switchMode(mode)}>${modeLabel(mode)}</button>`,
         )}
        </div>
        ${
          m.kind !== 'pull' && linked.length
            ? options(
                [
                  ['sync', l('sync')],
                  ['push', t('Новый черновик', 'New draft')],
                ],
                m.kind,
                (v) => {
                  m.kind = v
                  m.doc = s.doc
                  refreshChoice()
                  nav.render()
                },
                t('Действие', 'Action'),
                'wide',
              )
            : nothing
        }
        ${
          m.kind === 'push'
            ? html`<div class="field"><span>${t('Версия для переноса', 'Version to transfer')}</span>
          ${options(
            versionOptions(),
            m.doc.version || s.doc.head,
            (v) =>
              act(async () => {
                m.doc = v === s.doc.head ? s.doc : await api.open(s.doc, v)
                refreshChoice()
              }),
            l('versions'),
            'wide',
          )}</div>`
            : nothing
        }
        ${
          model && m.kind !== 'push'
            ? html`<div class="field"><span>${l('draft')}</span>
          ${options(
            s.models
              .filter((d) => m.kind !== 'sync' || linked.some((item) => item.target === keyOf('model', d.id)))
              .map((d) => [d.id, d.title + ' (' + last(d.id) + ')']),
            m.selected,
            (id) => {
              m.selected = id
              nav.render()
            },
            l('draft'),
            'wide',
          )}</div>`
            : nothing
        }
        ${
          m.kind === 'pull'
            ? destination(m.library, (v) => {
                m.library = v
                nav.render()
              })
            : typographyChoice(m.typography, (value) => {
                m.typography = value
                m.plan = null
                m.error = null
                nav.render()
              })
        }
      </div>
      ${m.error ? notice(m.error, 'warn') : nothing}
      <div class="stack send-actions">
        ${canStart ? html`<small>${hint}</small>` : nothing}
        ${btn(m.kind === 'pull' ? 'folder-down' : m.kind === 'sync' ? 'git-compare' : 'arrow-left-right', review, () => (!model && !m.selected ? chooseTab(m) : act(preparePlan)), 'primary transfer-now', !canStart)}
        ${m.kind === 'pull' ? btn('arrow-left', l('library'), nav.home, 'quiet') : nothing}
      </div>
    </article>
    <aside class="fields">
      <div class="surface-pane notes">
        <span class="row">${icon(model ? 'monitor' : 'globe')}${modeLabel(m.mode)}</span>
        ${
          model
            ? html`<p>${modelHint()}</p>${!m.selected ? notice(t('Сначала создайте черновик из презентации.', 'Create a draft from a presentation first.')) : nothing}`
            : html`<p>${s.binding ? t('Выбрана вкладка ', 'Selected tab ') + last(s.binding.id) : bindingHint()}</p>
          ${
            m.kind === 'push'
              ? notice(
                  t(
                    'Нужен пустой черновик с тем же названием, что и у презентации.',
                    'Use an empty draft with the same title as your presentation.',
                  ),
                )
              : nothing
          }`
        }
        ${
          m.kind === 'sync' && !model
            ? html`<p>${t(
                'Сохраните правки в редакторе и закройте форму блока. Pereplet сверит черновик с локальной версией.',
                'Save your edits and close the block form. Pereplet will compare the draft with your local version.',
              )}</p>`
            : nothing
        }
      </div>
      ${
        m.doc
          ? html`<div class="surface-pane notes">
        <h3>${m.doc.meta.title}</h3>
        <span class="muted meta-pair"><span>${count(m.doc.blocks.length)}</span><span>${bytes(m.doc.validation.bytes)}</span></span>
        ${m.doc.validation.issues.map((i) => notice((i.block !== undefined ? i.block + 1 + ' · ' : '') + t(i.message, explain(i.code)), 'warn'))}
      </div>`
          : nothing
      }
      ${appearanceHelp(m)}
    </aside>
  </div>`
}
const proposedAction = (action) =>
  ({
    append: t('Добавить блок', 'Add block'),
    replace: t('Изменить блок', 'Edit block'),
    remove: t('Убрать блок', 'Remove block'),
    move: t('Переместить блок', 'Move block'),
    title: t('Изменить название', 'Change title'),
  })[action] || l(action)
const actionName = (m) =>
  m.kind === 'sync'
    ? t('Применить изменения', 'Apply changes')
    : m.kind === 'push'
      ? m.mode === 'hse'
        ? t('Перенести в черновик HSE Design', 'Transfer to HSE Design draft')
        : t('Перенести в новый черновик', 'Transfer to a new draft')
      : l(m.kind)
function details(ops, doc, side, m) {
  return html`<ul class="op-list">${ops.map((op) => {
    if (op.action === 'siteCover') return html`<li><span>${l('cover')}</span><span>${op.name}</span></li>`
    if (op.action === 'siteColor')
      return html`<li><span>${l('background')}</span><span class="row">${swatch(op.value)}${op.value.toUpperCase()}</span></li>`
    if (op.action === 'appearance') {
      const current = op.previous || m.plan.job.body.expected?.appearance
      return html`
        ${(current?.cover ?? null) !== op.value.cover ? html`<li><span>${l('cover')}</span><span>${op.name || t('Убрать', 'Remove')}</span></li>` : nothing}
        ${(current?.background ?? null) !== op.value.background ? html`<li><span>${l('background')}</span><span class="row">${swatch(op.value.background)}${(op.value.background || '#ffffff').toUpperCase()}</span></li>` : nothing}`
    }
    const i = doc.blocks.findIndex((b) => b.id === op.id)
    const body = (m.plan.observed || m.plan.job).body
    const before = side === 'local' ? m.doc?.blocks : body.expected?.blocks
    const index = before?.findIndex((b) =>
      side === 'local' ? b.id === op.id : b.remoteId === body.ids[op.id],
    )
    const row = before?.[index]
    let removed
    if (op.action === 'remove') {
      if (row)
        removed =
          index +
          1 +
          '. ' +
          (
            row.anchor ||
            row.caption ||
            row.text ||
            row.files?.join(', ') ||
            row.style ||
            blockLabel(row.type)
          ).slice(0, 85)
    }
    if (op.action === 'replace' && row && i >= 0) {
      const current = doc.blocks[i]
      const marks = current.type === 'quote' ? quoteNames()[current.marks || 'type3'] : null
      return html`<li><span>${proposedAction(op.action)}</span><span>${index + 1}. ${blockLabel(current.type)}${marks ? ', ' + marks : ''}</span></li>`
    }
    if (op.action === 'move' && i >= 0)
      return html`<li><span>${proposedAction(op.action)}</span><span>${blockLabel(doc.blocks[i].type)}
        ${t('на место ', 'to position ')}${op.to + 1}</span></li>`
    return html`<li><span>${proposedAction(op.action)}</span><span>
       ${i >= 0 ? i + 1 + '. ' + blockLabel(doc.blocks[i].type) : op.action === 'title' ? op.title : removed || op.id || ''}</span></li>`
  })}</ul>`
}
const mediaChanged = (c) => JSON.stringify(c.local?.media || []) !== JSON.stringify(c.remote?.media || [])
function optionContent(value, m, peer) {
  if (value === null) return t('Удалён', 'Removed')
  if (Array.isArray(value))
    return value.map((id) => m.plan.job.body.desired.blocks.findIndex((b) => b.id === id) + 1).join(' → ')
  if (typeof value === 'object') return describeBlock(value, peer)
  return value
}
function review(m) {
  const plan = m.plan
  const { job, conflicts, reason } = plan
  const b = (plan.observed || job).body
  const stats = m.doc?.validation
  const resumable = m.step === 'resume'
  const files = plannedUploads(b)
  const uploads = files.map((f) => stats?.assets.find((a) => a.name === f.name && a.copy === f.hash))
  const missing = uploads.some((row) => !row)
  const progress = progressOf(plan.observed || job)
  const unresolved = conflicts.some((c) => !c.choice)
  const weight = (field) => bytes(uploads.reduce((sum, row) => sum + (row?.[field] || 0), 0))
  const consent = needsRemovalConsent(plan.observed || job)
  const ready = plan.ready && !missing && !m.applying && !m.error && (!consent || m.confirmRemove)
  return html`<div class="transfer-grid">
    <article class="surface-pane fields review">
      <h2>${resumable ? t('Проверка перед продолжением', 'Check before resuming') : t('Проверка переноса', 'Review transfer')}</h2>
      ${
        resumable
          ? notice(
              t(
                'Pereplet сверил версию с черновиком. Готово ' +
                  progress.count +
                  ' из ' +
                  progress.total +
                  '.',
                'Pereplet checked the draft against the saved version. Completed ' +
                  progress.count +
                  ' of ' +
                  progress.total +
                  '.',
              ),
            )
          : nothing
      }
      <div class="stack">
        <h3 data-verbatim>${b.print?.title || b.desired.title}</h3>
        ${job.head ? html`<span class="muted">Git <code>${job.head.slice(0, 8)}</code></span>` : nothing}
        ${m.kind === 'pull' ? html`<p>${t('Новая папка', 'New folder')} <code>${s.caps.libraries.find((x) => x.id === m.library)?.path}</code></p>` : nothing}
      </div>
      ${b.print ? typographyDiff(b.desired, printVersion(b), true) : nothing}
      <div class="metrics">
        <div><small>${resumable ? t('Осталось', 'Remaining') : t('Блоки', 'Blocks')}</small><strong>${resumable ? progress.total - progress.count : b.desired.blocks.length}</strong></div>
        ${
          m.kind === 'pull'
            ? html`<div><small>${t('Файлы', 'Files')}</small><strong>${b.desired.blocks.reduce((n, x) => n + (x.files?.length || 0), b.localOps.some((op) => op.action === 'appearance' && op.name) ? 1 : 0)}</strong></div>`
            : html`<div><small>${t('Загрузки', 'Uploads')}</small><strong>${files.length}</strong></div>`
        }
        ${stats && !missing ? html`<div><small>${t('Для отправки', 'To upload')}</small><strong>${weight('bytes')}</strong></div>` : nothing}
      </div>
      ${
        missing
          ? notice(explain('missing_media'), 'warn')
          : files.length
            ? html`<details class="file-summary">
        <summary>${t('Файлы для отправки', 'Files to upload')} (${files.length})</summary>
        <p>${t('До сжатия', 'Before compression')} ${weight('original_bytes')}</p>
        <ul class="op-list">${uploads.map((file) => html`<li><span>${file.name}</span><span>${bytes(file.bytes)}</span></li>`)}</ul>
      </details>`
            : nothing
      }
      ${conflicts.map(
        (c) => html`<div class="fields conflict">
        <h3>${c.kind === 'block' ? t('Два варианта блока', 'Two versions of this block') : c.kind === 'delete' ? t('Один вариант удалён', 'One version was deleted') : l(c.kind)}</h3>
        <div class="split">${['local', 'remote'].map(
          (source) => html`
          <button type="button" aria-pressed=${c.choice === source} class="decision ${c.choice === source ? 'selected' : ''}"
            @click=${() =>
              act(async () => {
                m.choices[c.key] = source
                await preparePlan()
              })}>
            <strong>${l(source)} ${c.choice === source ? icon('check') : nothing}</strong>
            ${mediaChanged(c) ? (c[source]?.media || []).map((digest, i) => (m.thumbnails.has(digest) ? html`<img src=${m.thumbnails.get(digest)} alt=${c[source].files[i]}>` : nothing)) : nothing}
            ${
              c.kind === 'cover' && c[source]
                ? html`<img src=${m.thumbnails.get(c[source])} alt=${l('cover')}>`
                : html`<span class="row wrap">${c.kind === 'background' ? swatch(c[source]) : nothing}${optionContent(c[source], m, c[source === 'local' ? 'remote' : 'local'])}</span>`
            }
          </button>`,
        )}
        </div></div>`,
      )}
      ${reason ? notice(explain(reason), reason === 'same' ? '' : 'warn') : nothing}
      ${m.error ? notice(m.error, 'warn') : nothing}
      ${
        consent && plan.ready && !unresolved
          ? html`<div class="stack">
        <h3>${t('Удаление из черновика HSE Design', 'Removal from the HSE Design draft')}</h3>
        ${details(
          b.remoteOps.slice(b.cursor).filter((op) => op.action === 'remove'),
          b.desired,
          'remote',
          m,
        )}
        <label class="type-choice"><input type="checkbox" .checked=${!!m.confirmRemove} @change=${(e) => {
          m.confirmRemove = e.isTrusted && e.currentTarget.checked
          nav.render()
        }}>${t('Подтверждаю удаление из черновика', 'Confirm removal from the draft')}</label>
      </div>`
          : nothing
      }
      <div class="row wrap send-actions">
        ${
          resumable
            ? btn('arrow-left', l('journal'), journal, 'quiet')
            : back(l('back'), () => {
                refreshChoice()
                nav.render()
              })
        }
        ${btn(
          m.kind === 'pull' ? 'folder-down' : m.kind === 'sync' ? 'arrow-left-right' : 'file-plus-2',
          resumable ? l('resume') : actionName(m),
          (e) => {
            if (e.isTrusted) void run(m)
          },
          'primary transfer-now',
          !ready,
        )}
      </div>
    </article>
    <aside class="fields">
      <div class="surface-pane notes">
        <h3>${m.mode === 'model' ? l('model') : 'HSE Design'}</h3>
        <p>${
          m.mode === 'model'
            ? modelHint()
            : t(
                'Проверьте аккаунт и открытую работу. Pereplet перенесёт только блоки из списка. Обновить вкладку редактора нужно вручную.',
                'Check the account and project. Pereplet will transfer only the listed blocks. Refresh the editor tab yourself when you finish.',
              )
        }</p>
        ${b.expected ? html`<small class="meta-pair"><code>${last(job.target)}</code><span>${b.expected.writable ? t('Черновик доступен', 'Draft available') : t('Только чтение', 'Read only')}</span></small>` : nothing}
        ${b.skipped.map((item) => notice(t('Пропуск', 'Skipped') + ' · ' + (item.index + 1) + ' · ' + item.style + ' · ' + explain(item.reason), 'warn'))}
      </div>
      ${appearanceHelp(m)}
      ${
        unresolved
          ? notice(
              t(
                'Выберите, какие правки оставить, и проверьте итоговый список.',
                'Choose a version for each conflict, then check the list of changes.',
              ),
            )
          : [
              ['local', b.localDone ? [] : b.localOps],
              ['remote', b.remoteOps.slice(b.cursor)],
            ].map(([side, ops]) =>
              ops.length
                ? html`<div class="surface-pane notes">
        <h3>${l(side)}</h3>${details(ops, b.desired, side, m)}
      </div>`
                : nothing,
            )
      }
    </aside>
  </div>`
}
async function run(m) {
  if (s.running || s.busy || !m.plan.ready || m.error) return
  if (needsRemovalConsent(m.plan.observed || m.plan.job) && !m.confirmRemove) return
  const { job } = m.plan
  s.running = true
  m.applying = true
  m.step = 'run'
  m.error = null
  m.event = { phase: job.version ? 'resume' : 'start', ...progressOf(job) }
  nav.render()
  try {
    await navigator.locks.request('pereplet-' + job.target, { ifAvailable: true }, async (lock) => {
      if (!lock) throw Error('busy')
      const io = transport(
        m.editor,
        (event) => {
          m.event = event
          nav.render()
        },
        () => m.stop,
      )
      await execute(job, { ...io, confirmRemove: m.confirmRemove === true })
    })
  } catch (e) {
    m.error = explain(e)
  } finally {
    s.running = false
    m.applying = false
    nav.render()
  }
}
function progress(m) {
  const { job } = m.plan
  const { phase, action, count: done, total } = m.event
  const finished = job.state === 'done'
  const percent = total ? Math.min(finished ? 100 : 99, Math.floor((done / total) * 100)) : null
  const title = finished ? l('done') : m.error ? l(job.state) : action ? l(action) : l(phase)
  const model = m.mode === 'model'
  return html`<div class="transfer-grid">
    <article class="surface-pane progress">
      <div class="row"><h2>${job.body.desired.title}</h2>${icon(finished ? 'circle-check' : m.error ? 'triangle-alert' : 'arrow-left-right')}</div>
      <div class="meter" role="status" aria-live="polite">
        <span>${title}</span>
        ${percent !== null ? html`<strong>${percent}%</strong>` : nothing}
        <div class="row"><span>${job.kind === 'sync' ? t('Изменения', 'Changes') : t('Проверено блоков', 'Verified blocks')}</span>
          <span>${done} / ${total}</span></div>
        <progress class=${percent === 100 ? 'full' : ''} value=${percent || 0} max="100" aria-label=${title}></progress>
      </div>
      ${m.error ? notice(m.error, 'warn') : nothing}
      <div class="row wrap">
      ${
        s.running
          ? btn(
              'pause',
              t('Приостановить', 'Pause'),
              () => {
                m.stop = true
                nav.render()
              },
              'flat',
              m.stop,
            )
          : html`${finished ? btn('book-open', t('Открыть в Pereplet', 'Open in Pereplet'), () => act(() => nav.open({ library_id: job.library, project_id: job.project })), 'primary') : nothing}
         ${btn('history', l('journal'), journal, 'flat')}`
      }
      </div>
    </article>
    <aside class="fields">
      <div class="surface-pane notes">
       <h3>${targetLabel(job.target)}</h3>
       <p>${
         model
           ? modelHint()
           : t(
               'Если вы что-то меняли в редакторе, сохраните правки. После переноса обновите вкладку и проверьте изображения и оформление.',
               'Save any manual edits in the editor. After the transfer, refresh the tab and check the images and layout.',
             )
       }</p>
       ${
         finished &&
         [...job.body.remoteOps, ...job.body.localOps].some((op) =>
           ['siteCover', 'siteColor', 'appearance'].includes(op.action),
         )
           ? html`<span class="row">${icon('circle-check')}${l('appearanceSaved')}</span>`
           : nothing
       }
       ${job.body.skipped.map((x) => notice(t('Пропущен блок ', 'Skipped block ') + (x.index + 1) + ' · ' + x.style, 'warn'))}
       ${
         finished && model
           ? html`
         ${btn('pencil', t('Изменить в модели', 'Edit model'), () => act(() => modelEdit(m.editor)), 'flat')}
         ${btn('folder-down', l('pull'), () => pull('model', m.editor.id), 'flat')}`
           : nothing
       }
       ${finished && !model ? btn('external-link', t('Вернуться в редактор', 'Return to editor'), () => act(() => chrome.tabs.update(s.binding.tabId, { active: true }))) : nothing}
      </div>
      ${finished ? appearanceHelp(m) : nothing}
      <div class="surface-pane notes">
        <h3>${t('Операция', 'Operation')} ${last(job.id)}</h3>
        <dl class="receipt">
          <dt>${t('Подтверждено', 'Confirmed')}</dt><dd>${done}</dd>
          <dt>${t('Пропущено', 'Skipped')}</dt><dd>${job.body.skipped.length}</dd>
          <dt>${t('Без ответа', 'Unconfirmed')}</dt><dd>${job.body.pending ? 1 : 0}</dd>
          ${job.body.localDone ? html`<dt>Git</dt><dd>${job.body.localDone.head.slice(0, 8)}</dd>` : nothing}
        </dl>
      </div>
    </aside>
  </div>`
}
export function transferView() {
  const m = s.transfer
  if (!m) return nothing
  const content = m.step === 'select' ? selection(m) : m.step === 'run' ? progress(m) : review(m)
  return s.view === 'project' ? content : html`<main class="container move">${content}</main>`
}
async function modelEdit(editor) {
  const snapshot = await editor.send({ op: 'snapshot' })
  const result = await readRemote(snapshot, null, editor)
  if (!result.doc.blocks.length) throw Error('missing_media')
  let index = 0
  const current = () => blockFields(result.doc.blocks[index], result.doc, new Map())
  let form = current()
  dialog(
    t('Правка в локальной модели', 'Edit in the local model'),
    (draw) => html`
    ${notice(modelHint())}
    ${options(
      result.doc.blocks.map((b, i) => [String(i), i + 1 + '. ' + blockLabel(b.type)]),
      String(index),
      (v) => {
        index = Number(v)
        form = current()
        draw()
      },
      t('Блок', 'Block'),
      'wide',
    )}
    ${keyed(index, form.view(draw))}`,
    t('Сохранить в модели', 'Save in model'),
    async (data) => {
      const { block } = form.read(data)
      legacy({ ...result.doc, blocks: result.doc.blocks.map((b, i) => (i === index ? block : b)) })
      const row = snapshot.blocks.find((x) => x.remoteId === result.ids[block.id])
      await editor.modify(snapshot.stamp, {
        remoteId: row.remoteId,
        action: 'replace',
        block: nativeBlock(block, row.attachments),
      })
      toast(t('Изменения записаны в модель', 'Changes saved in the model'))
    },
  )
}
export function journal() {
  return act(async () => {
    s.activity = await api.jobs()
    s.models = await store.list()
    s.view = 'journal'
    window.scrollTo(0, 0)
  })
}
async function jobDetails(id) {
  const job = await api.job(id)
  const pending = !['stopped', 'done'].includes(job.state)
  const [mode, target] = job.target.split(':')
  dialog(
    t('Операция ', 'Operation ') + last(id),
    (_, close) => html`
    <h3>${job.body.desired.title}</h3>
    <p>${targetLabel(job.target)} · ${job.head?.slice(0, 8) || job.body.localDone?.head.slice(0, 8) || '—'}</p>
    <div class="log-list">${job.events.map(
      (event) => html`
      <div class="row"><span>${date(event.time, true)}</span><span>${l(event.phase)}${event.action ? ' · ' + l(event.action) : ''}</span>
        <span>${event.count} / ${event.total}</span></div>`,
    )}</div>
    ${
      pending
        ? html`
      ${notice(
        t(
          'Pereplet сверит черновик с выбранной версией. Блоки, которые уже перенесены, останутся на месте.',
          'Pereplet will check the draft against the selected version. Blocks already transferred will stay in place.',
        ),
      )}
      ${btn(
        'square',
        t('Завершить без повтора', 'Close without retrying'),
        () => {
          close()
          dialog(
            t('Остановить перенос?', 'Stop transfer?'),
            notice(t('Уже добавленные блоки останутся.', 'Existing blocks will remain.')),
            l('stop'),
            async () => {
              await transport(null).record(job, { phase: 'stopped', ...progressOf(job) }, 'stopped')
              await journal()
            },
            { danger: true },
          )
        },
        'quiet red',
      )}
    `
        : nothing
    }`,
    pending ? t('Проверить и продолжить', 'Review and resume') : null,
    async () => {
      const editor = getEditor(mode, target)
      const { doc, observed } = await inspectResume(job, transport(editor))
      s.transfer = {
        ...initial(job.kind, mode),
        editor,
        step: 'resume',
        plan: { job, observed, ready: true, conflicts: [] },
        doc,
        selected: target,
        library: job.library,
      }
      s.view = 'move'
    },
  )
}
export function activityView() {
  return html`<main class="container journal">
    <div class="row hero"><h1>${l('journal')}</h1>${btn('refresh-cw', l('refresh'), journal, 'surface')}</div>
    <div class="activity-grid">
      <section class="stack">
        ${!s.activity.length ? html`<div class="empty"><h2>${t('Здесь появится история переносов', 'Transfers will appear here')}</h2></div>` : nothing}
        ${s.activity.map(
          (job) => html`<button type="button" class="log" @click=${() => act(() => jobDetails(job.id))}>
          ${icon(job.state === 'done' ? 'circle-check' : job.state === 'stopped' ? 'square' : 'circle-alert')}
          <span><strong>${l(job.kind)}</strong><small>${jobTitle(job)} ${last(job.target)}</small></span>
          <span><strong>${l(job.state)}</strong><small>${date(job.updated, true)}</small></span>
          ${icon('chevron-right')}</button>`,
        )}
      </section>
      <aside class="fields">
        <div class="surface-pane notes">
          <h2>HSE Design</h2>
          ${s.binding ? btn('folder-down', l('pull'), () => pull('hse'), 'primary') : html`<p>${bindingHint()}</p>`}
        </div>
        <div class="surface-pane notes">
          <h2>${l('model')}</h2>
          <p>${modelHint()}</p>
          ${s.models.map(
            (d) => html`<div class="model-entry">
             <strong>${d.title}</strong><small class="meta-pair"><span>${count(d.count)}</span><code>${last(d.id)}</code></small>
             <div class="row">
               ${btn('folder-down', l('pull'), () => pull('model', d.id), 'flat small')}
               ${ib('pencil', l('change'), () => act(() => modelEdit(getEditor('model', d.id))), 'flat', !d.count)}
             </div></div>`,
          )}
        </div>
      </aside>
    </div>
  </main>`
}
