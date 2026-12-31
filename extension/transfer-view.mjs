import { api, transport } from './api.mjs'
import { linkedDrafts, resetReview, stepNumber, targetChoice } from './transfer-flow.mjs'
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
  verifyDraft,
} from './transfer.mjs'
import { keyed } from 'lit-html/directives/keyed.js'
import { blockFields } from './block-fields.mjs'
import { imageFile } from './contracts.mjs'
import { describeBlock, quoteNames } from './compare-fields.mjs'
import { nativeBlock, readRemote, legacy } from './merge.mjs'
import { bytes, date, count, blockLabel, explain, previewIssue } from './i18n.mjs'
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
  draftNotice,
  draftTitle,
  selectedTitle,
  noDraft,
  urlOf,
} from './ui.mjs'

const store = new ModelStore()
const keyOf = (mode, id) => mode + ':' + id
const last = (id) => '…' + id?.slice(-8)
const testDraft = () => t('Пробный черновик', 'Test draft')
const jobTitle = (job) => (job.target.startsWith('model:') ? testDraft() : 'HSE Design')
const targetLabel = (job) =>
  job.target.startsWith('model:')
    ? testDraft() + ' ' + last(job.target)
    : 'HSE Design · ' + draftTitle(job.body.expected?.title)
const modeLabel = (mode) => (mode === 'model' ? testDraft() : 'HSE Design')
const versionOptions = () => s.versions.map((v, i) => [v.sha, s.versions.length - i + '. ' + v.title])
const modelHint = () =>
  t(
    'Пробный черновик останется в этом браузере. На HSE Design ничего не изменится.',
    'This test draft stays in your browser. It will not appear on HSE Design.',
  )
function getEditor(mode, id) {
  if (mode === 'model') return new ModelEditor(store, id)
  if (!s.binding || s.binding.id !== id) throw Error('tab')
  const binding = s.binding
  const send = boundSend(chrome, binding, inEditor)
  return {
    model: false,
    id,
    async send(message) {
      const result = await send(message)
      if (message.op === 'snapshot' && binding === s.binding && typeof result.title === 'string')
        binding.title = result.title
      return result
    },
  }
}
function imageReport({ checked, restored, skipped }) {
  const parts = []
  if (checked) parts.push(t(`Проверено изображений — ${checked}.`, `Images checked — ${checked}.`))
  if (restored)
    parts.push(t(`Снова открылись в редакторе — ${restored}.`, `Restored in the editor — ${restored}.`))
  if (skipped)
    parts.push(
      t(
        `Без адреса копии для показа — ${skipped}. Проверьте эти изображения в редакторе.`,
        `No display URL for ${skipped} images. Check them in the editor.`,
      ),
    )
  return parts.join(' ')
}
export function checkImages() {
  const binding = s.binding
  if (!binding || binding.article) return
  return act(async () => {
    s.checkingImages = binding
    nav.render()
    try {
      await navigator.locks.request('pereplet-hse:' + binding.id, { ifAvailable: true }, async (lock) => {
        if (!lock) throw Error('busy')
        if (binding !== s.binding) return
        const editor = getEditor('hse', binding.id)
        const snapshot = await editor.send({ op: 'snapshot' })
        const report = await verifyDraft(editor, snapshot)
        if (binding === s.binding)
          toast(
            report ? imageReport(report) : t('В блоках нет изображений.', 'No images in the draft blocks.'),
            !!report?.skipped,
          )
      })
    } catch (error) {
      if (binding === s.binding) throw error
    } finally {
      s.checkingImages = null
    }
  })
}
const initial = (kind, mode) => ({
  ...resetReview(),
  kind,
  mode,
  origin: s.view,
  library: chooseLibrary(),
  thumbnails: new Map(),
  typography: true,
  autoCover: true,
  autoColor: true,
  doc: kind === 'pull' ? null : s.doc,
})
export async function prepareTransfer() {
  s.models = await store.list()
  const choice = targetChoice(s)
  toast('')
  s.transfer = { ...initial(choice.kind, choice.mode), ...choice }
}
export function pull(mode = 'hse', id = null) {
  return act(async () => {
    s.models = await store.list()
    const choice = targetChoice(s, { mode, kind: 'pull', selected: id })
    s.transfer = { ...initial('pull', mode), ...choice }
    s.view = 'move'
  })
}
function switchTarget(mode, kind, selected) {
  const m = s.transfer
  const choice = targetChoice(s, { mode, kind: m.kind === 'pull' ? 'pull' : kind, selected })
  toast('')
  // Replacing the selection also invalidates checks in progress on the old tab.
  s.transfer = { ...m, ...resetReview(), ...choice, doc: choice.kind === 'sync' ? s.doc : m.doc }
  nav.render()
}
export function bindingChanged() {
  const m = s.transfer
  if (s.running || m?.mode !== 'hse' || m.step === 'run') return
  if (m.step === 'resume') {
    m.confirmRemove = false
    m.error = 'resumeTabChanged'
    return
  }
  switchTarget('hse')
}
export function previousStep() {
  const m = s.transfer
  if (s.running || s.busy || !m) return
  toast('')
  if (m.step === 'run') return nav.home()
  if (m.step === 'review') {
    Object.assign(m, resetReview())
    nav.render()
    return
  }
  if (m.step === 'resume' || m.origin === 'journal') return journal()
  if (s.view !== 'project') return nav.home()
  return act(async () => {
    await nav.changePage('preview')
    requestAnimationFrame(() => document.querySelector('.transfer-now')?.focus({ preventScroll: true }))
  })
}
export function previousButton() {
  const m = s.transfer
  if (m.step === 'run' && !s.running) return btn('arrow-left', l('library'), previousStep, 'quiet back')
  if (m.step === 'run')
    return html`<span class="row brand"><img src="./icon48.png" width="28" height="28" alt="">Pereplet</span>`
  const label =
    m.step === 'review'
      ? l('back')
      : m.step === 'resume' || m.origin === 'journal'
        ? l('journal')
        : s.view === 'project'
          ? l('preview')
          : l('library')
  return btn('arrow-left', label, previousStep, 'quiet back', !!m.checking)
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
  const entering = m.step === 'select'
  m.error = null
  m.confirmRemove = false
  m.checking = true
  nav.render()
  try {
    if (m.mode === 'model' && m.kind === 'push' && !m.selected) m.selected = uid()
    m.editor = getEditor(m.mode, m.selected)
    const common =
      m.kind === 'sync'
        ? linkedDrafts(s, m.mode).find((item) => item.target === keyOf(m.mode, m.selected))?.common
        : null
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
    if (m !== s.transfer) return
    if (
      m.plan &&
      (m.plan.job.body.expected?.stamp !== plan.job.body.expected?.stamp ||
        !sameAppearance(m.plan.job.body.expected?.appearance, plan.job.body.expected?.appearance))
    ) {
      Object.assign(m, resetReview())
      throw Error('stale')
    }
    await loadChoices(m, plan)
    if (m !== s.transfer) return
    m.plan = plan
    m.step = 'review'
    if (entering) toast('')
  } catch (e) {
    if (m !== s.transfer) return
    m.error = e
    requestAnimationFrame(() => document.querySelector('.check-error')?.focus())
  } finally {
    m.checking = false
  }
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
  return html`<div class="stack notes manual-appearance">
    <h2>${l('appearance')}</h2>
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
                    'Заменить белый фон цветом презентации, если редактор это позволяет',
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
function draftName(m) {
  const title = m.typography ? typesetText(m.doc.meta.title) : m.doc.meta.title
  const waiting = m.mode === 'hse' && !m.selected && m.kind === 'push'
  return html`<div class="row draft-line">
    <div><strong class="draft-title" data-verbatim>${title}</strong>
      <small>${count(m.doc.blocks.length)}</small></div>
    ${
      m.mode === 'hse' && m.kind === 'push'
        ? btn(
            'copy',
            t('Скопировать название', 'Copy title'),
            () => clipboard(title),
            waiting ? 'primary' : 'flat',
          )
        : nothing
    }
  </div>`
}
function tabGuide(m) {
  const site = html`<a href="https://hsedesign.ru/" rel="noopener noreferrer" target="_blank">hsedesign.ru</a>`
  const mark = html`<span class="extension-name"><img src="./icon32.png" width="18" height="18" alt=""> Pereplet</span>`
  const first =
    m.kind === 'push'
      ? t(
          html`В профиле на ${site} нажмите «Создать проект». Оставьте черновик пустым. Название можно не указывать.`,
          html`Choose Create project in your profile on ${site}. Leave the draft empty. The title is optional.`,
        )
      : m.kind === 'sync'
        ? t(
            html`Откройте на ${site} черновик, в который уже переносили эту презентацию.`,
            html`On ${site}, open the draft you used for this presentation.`,
          )
        : t(
            html`Откройте в редакторе ${site} презентацию, которую хотите сохранить.`,
            html`Open the presentation you want to save in the editor on ${site}.`,
          )
  return html`<ol class="tab-guide">
    <li>${first}</li>
    <li>${t(
      html`На вкладке редактора нажмите значок ${mark} на панели браузера. Вы вернётесь сюда для проверки.`,
      html`In the editor tab, click the ${mark} icon on your browser toolbar. You’ll return here to review the draft.`,
    )}</li>
  </ol>`
}
function draftSource(m, linked) {
  if (m.mode === 'model') {
    const drafts = s.models.filter(
      (d) => m.kind !== 'sync' || linked.some((item) => item.target === keyOf('model', d.id)),
    )
    return html`<div class="stack">
      ${
        m.kind === 'push'
          ? nothing
          : !drafts.length
            ? notice(
                t(
                  'Сначала создайте пробный черновик из презентации.',
                  'Create a test draft from a presentation first.',
                ),
              )
            : html`<div class="field"><span>${l('draft')}</span>
          ${options(
            drafts.map((d) => [d.id, d.title + ' (' + last(d.id) + ')']),
            m.selected,
            (id) => switchTarget('model', m.kind, id),
            l('draft'),
            'wide',
          )}</div>`
      }
      <p>${modelHint()}</p>
    </div>`
  }
  if (!m.selected) return html`<div class="stack"><strong>${noDraft()}</strong>${tabGuide(m)}</div>`
  const mismatch = m.kind === 'sync' && !linked.some((item) => item.target === keyOf('hse', m.selected))
  return html`<div class="stack">
    <div class="row chosen-tab">${icon('link-2')}<span>${s.binding?.article ? t('Проект', 'Project') : t('Выбран черновик', 'Selected draft')} · ${selectedTitle()}</span></div>
    ${
      mismatch
        ? notice(
            t(
              'Откройте связанный с презентацией черновик и нажмите значок Pereplet.',
              'Open the draft linked to this presentation and click the Pereplet icon.',
            ),
            'warn',
          )
        : m.kind === 'push' && m.error?.message !== 'notEmpty'
          ? html`<p>${t(
              'Выберите пустой черновик без названия или с тем же названием, что у презентации.',
              'Choose an empty draft with no title or the same title as the presentation.',
            )}</p>`
          : m.kind === 'sync'
            ? html`<p>${t(
                'Сохраните правки в редакторе и закройте форму блока.',
                'Save your edits and close the block form in the editor.',
              )}</p>`
            : nothing
    }
    <details class="guide-details"><summary>${t('Как выбрать другую вкладку', 'How to select another tab')}</summary>
      ${tabGuide(m)}
    </details>
  </div>`
}
const checkError = (m, message) =>
  m.error
    ? html`<div class="check-error" tabindex="-1" role="alert">
        ${notice(message ?? explain(m.error), 'warn')}
      </div>`
    : nothing
function transferOptions(m) {
  if (m.kind === 'pull')
    return destination(m.library, (id) => {
      m.library = id
      m.error = null
      nav.render()
    })
  const version = m.doc.version || s.doc.head
  const number = s.versions.length - s.versions.findIndex((v) => v.sha === version)
  return html`<details class="flow-details">
    <summary>${t('Параметры переноса', 'Transfer options')}
      <small>${t('Версия ', 'Version ')}${number}</small>${icon('chevron-down')}</summary>
    <div class="fields">
    ${
      m.kind === 'push' && s.versions.length > 1
        ? html`<div class="field"><span>${t('Версия для переноса', 'Version to transfer')}</span>
       ${options(
         versionOptions(),
         version,
         (v) =>
           act(async () => {
             m.doc = v === s.doc.head ? s.doc : await api.open(s.doc, v)
             Object.assign(m, resetReview())
           }),
         l('versions'),
         'wide',
       )}</div>`
        : nothing
    }
    ${typographyChoice(m.typography, (value) => {
      m.typography = value
      m.error = null
      nav.render()
    })}
    ${appearanceHelp(m)}
    </div>
  </details>`
}
function selection(m) {
  const linked = linkedDrafts(s, m.mode)
  const model = m.mode === 'model'
  const pull = m.kind === 'pull'
  const sync = m.kind === 'sync'
  const available = !!m.selected || (model && m.kind === 'push')
  const matched = linked.some((item) => item.target === keyOf(m.mode, m.selected))
  const occupied = !model && m.kind === 'push' && m.error?.message === 'notEmpty'
  const compare = occupied && matched
  const olderVersion = compare && m.doc.version && m.doc.version !== s.doc.head
  const source = compare ? s.doc : m.doc
  const valid = pull ? !!m.library : source.validation.valid && !source.changed.length
  const warning = olderVersion
    ? t(
        'В черновике уже есть блоки. Сверить можно только последнюю версию. Для переноса выбранной версии откройте пустой черновик.',
        'This draft already has blocks. You can compare it with the latest version only. To transfer the selected version, open an empty draft.',
      )
    : compare
      ? t(
          'В черновике уже есть блоки. Можно сверить их с этой презентацией.',
          'This draft already has blocks. You can compare them with this presentation.',
        )
      : undefined
  function reviewLabel() {
    if (m.checking) return t('Проверяем…', 'Checking…')
    if (pull) return t('Проверить перед сохранением', 'Review before saving')
    if (olderVersion) return t('Сверить последнюю версию', 'Compare latest version')
    if (sync || compare) return l('sync')
    return model ? t('Проверить перенос', 'Review transfer') : t('Проверить черновик', 'Check draft')
  }
  async function checkDraft() {
    if (m !== s.transfer) return
    // Reuse the normal sync review, including the latest version and fresh consent.
    if (compare) switchTarget('hse', 'sync', m.selected)
    await preparePlan()
  }
  return html`<article class="surface-pane flow-step transfer-main">
    <h1 tabindex="-1">${pull ? l('pull') : t('Куда перенести презентацию?', 'Where should the presentation go?')}</h1>
    <div class="fields" ?inert=${m.checking}>
      <div class="segmented" role="group" aria-label=${pull ? t('Источник', 'Source') : t('Куда перенести', 'Destination')}>
        ${['hse', 'model'].map(
          (
            mode,
          ) => html`<button aria-pressed=${m.mode === mode} type="button" class=${m.mode === mode ? 'selected' : ''}
              @click=${() => {
                if (mode !== m.mode) switchTarget(mode)
              }}>${modeLabel(mode)}</button>`,
        )}
      </div>
      ${
        !pull && linked.length
          ? options(
              [
                ['sync', l('sync')],
                ['push', t('Новый черновик', 'New draft')],
              ],
              m.kind,
              (kind) => switchTarget(m.mode, kind),
              t('Действие', 'Action'),
              'wide',
            )
          : nothing
      }
      ${m.doc ? draftName(m) : nothing}
      ${draftSource(m, linked)}
      ${transferOptions(m)}
      ${m.doc?.validation.issues.map((i) => notice((i.block !== undefined ? i.block + 1 + ' · ' : '') + t(i.message, explain(i.code)), 'warn'))}
      ${m.doc?.changed.length ? notice(l('dirty'), 'warn') : nothing}
    </div>
    ${checkError(m, warning)}
    ${
      available && (!sync || matched)
        ? html`<div class="stack send-actions">
      <small>${
        occupied && !matched
          ? t(
              'Если перенос прервался, проверьте его в «Журнале».',
              'If a transfer was interrupted, check Activity.',
            )
          : t(
              'На следующем шаге вы увидите список изменений. Пока ничего не сохранится.',
              'Review the changes on the next step before you confirm.',
            )
      }</small>
      ${btn(
        compare ? 'arrow-left-right' : 'arrow-right',
        reviewLabel(),
        () => act(checkDraft),
        'primary transfer-now',
        !valid || m.checking,
      )}
    </div>`
        : nothing
    }
  </article>`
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
        : t('Создать пробный черновик', 'Create test draft')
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
  const ready =
    plan.ready &&
    !missing &&
    !unresolved &&
    !m.checking &&
    !m.applying &&
    !m.error &&
    (!consent || m.confirmRemove)
  const pull = m.kind === 'pull'
  const model = m.mode === 'model'
  const totalFiles = pull
    ? b.desired.blocks.reduce(
        (n, x) => n + (x.files?.length || 0),
        b.localOps.some((op) => op.action === 'appearance' && op.name) ? 1 : 0,
      )
    : files.length
  const fileLabel = { one: 'файл', few: 'файла', many: 'файлов' }[
    new Intl.PluralRules('ru').select(totalFiles)
  ]
  const sideLabel = (side) =>
    side === 'local'
      ? t('Изменения в Pereplet', 'Changes in Pereplet')
      : model
        ? t('Изменения в пробном черновике', 'Test draft changes')
        : t('Изменения в HSE Design', 'HSE Design changes')
  const coverHelp = appearanceHelp(m)
  return html`<article class="surface-pane flow-step review">
    <h1 tabindex="-1">${
      resumable
        ? t('Проверьте, что осталось', 'Review remaining changes')
        : unresolved
          ? t('Выберите, какие правки оставить', 'Choose which changes to keep')
          : t('Проверьте изменения', 'Review changes')
    }</h1>
    <div class="stack review-summary">
      <strong class="draft-title" data-verbatim>${b.print?.title || b.desired.title}</strong>
      <div class="row wrap meta-pair">
        ${!pull && !resumable && s.versions.length > 1 ? html`<span>${t('Версия ', 'Version ')}${s.versions.length - s.versions.findIndex((v) => v.sha === (m.doc.version || m.doc.head))}</span>` : nothing}
        <span>${count(b.desired.blocks.length)}</span>
        ${totalFiles ? html`<span>${totalFiles} ${t(fileLabel, totalFiles === 1 ? 'file' : 'files')}</span>` : nothing}
        ${stats && files.length && !missing ? html`<span>${weight('bytes')}</span>` : nothing}
      </div>
      <div class="row wrap route">
        ${pull ? modeLabel(m.mode) : 'Pereplet'} ${icon(m.kind === 'sync' ? 'arrow-left-right' : 'arrow-right')}
        ${pull ? 'Pereplet' : modeLabel(m.mode)}
        ${b.expected && !model ? html`<small><span data-verbatim>${draftTitle(b.expected.title)}</span> · ${b.expected.writable ? t('Черновик доступен', 'Draft available') : t('Только чтение', 'Read only')}</small>` : nothing}
      </div>
      ${b.untitled ? html`<small>${t('На сайте черновик останется без названия. Его можно добавить в редакторе.', 'The draft will stay untitled. You can add a title in the editor.')}</small>` : nothing}
      ${pull ? html`<p>${t('Новая папка в ', 'New folder in ')}<code>${s.caps.libraries.find((x) => x.id === m.library)?.path}</code></p>` : nothing}
    </div>
    ${
      resumable
        ? notice(
            t(
              'Готово ' + progress.count + ' из ' + progress.total + '. Эти операции не повторятся.',
              'Already completed ' +
                progress.count +
                ' of ' +
                progress.total +
                '. These actions won’t be repeated.',
            ),
          )
        : nothing
    }
    ${b.skipped.map((item) => notice(t('Пропустим блок ', 'Skipping block ') + (item.index + 1) + ' · ' + item.style + ' · ' + explain(item.reason), 'warn'))}
      ${conflicts.map(
        (c) => html`<div class="fields conflict">
        <h2>${c.kind === 'block' ? t('Два варианта блока', 'Two versions of this block') : c.kind === 'delete' ? t('Один вариант удалён', 'One version was deleted') : l(c.kind)}</h2>
        <div class="split">${['local', 'remote'].map(
          (source) => html`
          <button type="button" ?disabled=${m.checking} aria-pressed=${c.choice === source} class="decision ${c.choice === source ? 'selected' : ''}"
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
    ${missing ? notice(explain('missing_media'), 'warn') : nothing}
    ${checkError(m)}
    ${
      !unresolved
        ? html`<div class="review-details">
      ${[
        ['local', b.localDone ? [] : b.localOps],
        ['remote', b.remoteOps.slice(b.cursor)],
      ].map(([side, ops]) =>
        ops.length
          ? html`<details class="flow-details" ?open=${m.kind === 'sync'}>
            <summary>${sideLabel(side)} <small>${ops.length}</small> ${icon('chevron-down')}</summary>
            ${details(ops, b.desired, side, m)}
          </details>`
          : nothing,
      )}
      ${
        !missing && files.length
          ? html`<details class="flow-details file-summary">
          <summary>${t('Файлы для отправки', 'Files to upload')} <small>${files.length}</small> ${icon('chevron-down')}</summary>
          <p>${t('До сжатия', 'Before compression')} ${weight('original_bytes')}</p>
          <ul class="op-list">${uploads.map((file) => html`<li><span>${file.name}</span><span>${bytes(file.bytes)}</span></li>`)}</ul>
        </details>`
          : nothing
      }
      ${b.print ? typographyDiff(b.desired, printVersion(b), true) : nothing}
    </div>`
        : nothing
    }
    ${coverHelp}
      ${
        consent && plan.ready && !unresolved
          ? html`<div class="stack removal">
        <h2>${t('Удаление из черновика HSE Design', 'Removal from the HSE Design draft')}</h2>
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
    <div class="stack send-actions">
      ${
        unresolved
          ? html`<small>${t(
              'Выберите вариант для каждого блока. Затем проверьте список изменений.',
              'Choose a version for each conflict, then check the list of changes.',
            )}</small>`
          : plan.ready
            ? html`<small>${
                model
                  ? modelHint()
                  : pull
                    ? t(
                        'Pereplet сохранит отдельную копию. Проект на сайте останется без изменений.',
                        'Pereplet saves a separate copy. The project on the site will stay as it is.',
                      )
                    : t(
                        'Проверьте аккаунт и черновик на сайте. Pereplet сохранит правки без публикации.',
                        'Check the account and draft on HSE Design. Pereplet saves your changes without publishing.',
                      )
              }</small>`
            : nothing
      }
      ${btn(
        pull ? 'folder-down' : m.kind === 'sync' ? 'arrow-left-right' : 'arrow-right',
        resumable ? l('resume') : actionName(m),
        (e) => {
          if (e.isTrusted) void run(m)
        },
        'primary transfer-now',
        !ready,
      )}
    </div>
  </article>`
}
async function run(m) {
  if (s.running || s.busy || s.transfer !== m || !m.plan?.ready || m.error) return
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
    m.error = e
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
  const percent = finished ? 100 : total ? Math.min(99, Math.floor((done / total) * 100)) : 0
  const model = m.mode === 'model'
  const pull = m.kind === 'pull'
  const toEditor = !model && !pull && s.binding?.id === m.selected
  const retryImages =
    toEditor &&
    !s.binding.article &&
    job.state === 'paused' &&
    previewIssue(m.error) &&
    !job.body.pending &&
    job.body.cursor === job.body.remoteOps.length &&
    !job.body.localOps.length
  const pauseMessage = retryImages
    ? t('Блоки сохранены. Осталось проверить изображения.', 'Blocks saved. Only the image check remains.')
    : t('Откройте журнал, чтобы продолжить.', 'Open activity to resume.')
  const heading = finished
    ? pull
      ? t('Презентация сохранена', 'Presentation saved')
      : job.body.previews?.skipped
        ? t('Блоки сохранены. Проверьте изображения', 'Blocks saved. Check the images')
        : l('done')
    : m.error
      ? job.state === 'paused'
        ? l('paused')
        : t('Перенос прерван', 'Transfer interrupted')
      : m.stop
        ? t('Ставим на паузу…', 'Pausing…')
        : pull
          ? t('Сохраняем в Pereplet', 'Saving to Pereplet')
          : t('Переносим презентацию', 'Transferring presentation')
  const open = () => act(() => nav.open({ library_id: job.library, project_id: job.project }))
  return html`<article class="surface-pane flow-step progress">
    <h1 tabindex="-1">${heading}</h1>
    <div class="stack">
      <strong class="draft-title" data-verbatim>${job.body.print?.title || job.body.desired.title}</strong>
      <small>${modeLabel(m.mode)}${finished ? html` · ${m.kind === 'sync' ? t('Изменения', 'Changes') : t('Проверено блоков', 'Verified blocks')} ${done} / ${total}` : nothing}</small>
    </div>
    ${
      !finished
        ? html`<div class="meter" role="status" aria-live="polite">
      <div class="row"><strong>${percent}%</strong>
        <div class="stack"><span>${m.error ? pauseMessage : action ? l(action) : l(phase)}</span>
        <small>${m.kind === 'sync' ? t('Изменения', 'Changes') : t('Проверено блоков', 'Verified blocks')} ${done} / ${total}</small></div></div>
      <progress value=${percent} max="100" aria-label=${heading}></progress>
    </div>`
        : html`<div class="stack">
      ${
        [...job.body.remoteOps, ...job.body.localOps].some((op) =>
          ['siteCover', 'siteColor', 'appearance'].includes(op.action),
        )
          ? html`<span class="row appearance-done">${icon('circle-check')}${l('appearanceSaved')}</span>`
          : nothing
      }
      ${job.body.previews ? notice(imageReport(job.body.previews), job.body.previews.skipped ? 'warn' : '') : nothing}
      <p>${
        pull
          ? t('Копия появилась в библиотеке Pereplet.', 'You can find the copy in your Pereplet library.')
          : model
            ? modelHint()
            : t(
                'Обновите вкладку редактора и проверьте блоки и оформление. Перед обновлением сохраните ручные правки.',
                'Save any manual edits, refresh the editor tab and check the blocks and appearance.',
              )
      }</p>
    </div>`
    }
    ${checkError(m)}
    ${job.body.skipped.map((item) => notice(t('Пропущен блок ', 'Skipped block ') + (item.index + 1) + ' · ' + item.style, 'warn'))}
    ${finished ? appearanceHelp(m) : nothing}
    ${
      !s.running
        ? html`<details class="flow-details">
      <summary>${t('Подробности операции', 'Operation details')}${icon('chevron-down')}</summary>
      <dl class="receipt">
        <dt>${t('Операция', 'Operation')}</dt><dd>${last(job.id)}</dd>
        <dt>${l('draft')}</dt><dd data-verbatim>${model ? last(job.target) : draftTitle(job.body.expected?.title)}</dd>
        <dt>${t('Подтверждено', 'Confirmed')}</dt><dd>${done}</dd>
        <dt>${t('Пропущено', 'Skipped')}</dt><dd>${job.body.skipped.length}</dd>
        <dt>${t('Без ответа', 'Unconfirmed')}</dt><dd>${job.body.pending ? 1 : 0}</dd>
        ${job.body.localDone ? html`<dt>Git</dt><dd>${job.body.localDone.head.slice(0, 8)}</dd>` : nothing}
      </dl>
    </details>`
        : nothing
    }
    ${
      s.running
        ? btn(
            'pause',
            t('Приостановить', 'Pause'),
            () => {
              m.stop = true
              nav.render()
            },
            'flat pause',
            m.stop,
          )
        : finished
          ? html`<div class="stack send-actions">
        ${
          toEditor
            ? btn(
                'external-link',
                t('Вернуться в редактор', 'Return to editor'),
                () =>
                  act(async () => {
                    if (s.binding?.id !== m.selected) throw Error('tab')
                    await chrome.tabs.update(s.binding.tabId, { active: true })
                  }),
                'primary transfer-now',
              )
            : nothing
        }
        ${btn('book-open', t('Открыть в Pereplet', 'Open in Pereplet'), open, toEditor ? 'flat' : 'primary transfer-now')}
        <div class="row wrap after-actions">
          ${
            model
              ? html`
            ${btn('pencil', t('Изменить черновик', 'Edit draft'), () => act(() => modelEdit(m.editor)), 'quiet')}
            ${!pull ? btn('folder-down', l('pull'), () => pull('model', m.editor.id), 'quiet') : nothing}`
              : nothing
          }
          ${toEditor && !s.binding.article && job.body.previews ? btn('images', l(s.checkingImages === s.binding ? 'checkingImages' : 'checkImages'), checkImages, 'quiet', s.busy) : nothing}
          ${btn('history', l('journal'), journal, 'quiet')}
        </div>
      </div>`
          : retryImages
            ? html`<div class="stack send-actions">
              ${btn(
                'refresh-cw',
                t('Повторить проверку', 'Check again'),
                (e) => {
                  if (!e.isTrusted || s.binding?.id !== m.selected || s.binding.article) return
                  m.editor = getEditor('hse', m.selected)
                  m.error = null
                  m.stop = false
                  void run(m)
                },
                'primary transfer-now',
              )}
              ${btn('history', l('journal'), journal, 'quiet')}
            </div>`
            : btn('history', l('journal'), journal, 'primary transfer-now')
    }
  </article>`
}
function steps(m) {
  const current = stepNumber(m.step)
  const labels = [
    m.kind === 'pull' ? t('Источник', 'Source') : l('draft'),
    t('Проверка', 'Review'),
    m.plan?.job?.state === 'done'
      ? t('Готово', 'Done')
      : m.kind === 'pull'
        ? t('Копия', 'Copy')
        : l('transfer'),
  ]
  return html`<ol class="step-list" aria-label=${t('Этапы переноса', 'Transfer steps')}>
    ${labels.map(
      (
        label,
        i,
      ) => html`<li aria-current=${current === i + 1 ? 'step' : 'false'} class=${current > i + 1 ? 'complete' : ''}>
      <span>${current > i + 1 ? icon('check') : i + 1}</span>${label}</li>`,
    )}
  </ol>`
}
export function transferView() {
  const m = s.transfer
  if (!m) return nothing
  const content = m.step === 'select' ? selection(m) : m.step === 'run' ? progress(m) : review(m)
  return html`<main class="container move">${steps(m)}${content}</main>`
}
async function modelEdit(editor) {
  const snapshot = await editor.send({ op: 'snapshot' })
  const result = await readRemote(snapshot, null, editor)
  if (!result.doc.blocks.length) throw Error('missing_media')
  let index = 0
  const current = () => blockFields(result.doc.blocks[index], result.doc, new Map())
  let form = current()
  dialog(
    t('Пробный черновик', 'Test draft'),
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
    t('Сохранить в черновике', 'Save to draft'),
    async (data) => {
      const { block } = form.read(data)
      legacy({ ...result.doc, blocks: result.doc.blocks.map((b, i) => (i === index ? block : b)) })
      const row = snapshot.blocks.find((x) => x.remoteId === result.ids[block.id])
      await editor.modify(snapshot.stamp, {
        remoteId: row.remoteId,
        action: 'replace',
        block: nativeBlock(block, row.attachments),
      })
      toast(t('Черновик сохранён', 'Draft saved'))
    },
  )
}
export function journal() {
  return act(async () => {
    s.activity = await api.jobs()
    s.models = await store.list()
    s.transfer = null
    s.view = 'journal'
    window.scrollTo(0, 0)
  })
}
async function jobDetails(id) {
  const job = await api.job(id)
  const pending = !['stopped', 'done'].includes(job.state)
  const [mode, target] = job.target.split(':')
  dialog(
    job.body.desired.title,
    (_, close) => html`
    <div class="stack"><strong class="badge ${job.state}">${l(job.state)}</strong>
      <small><span data-verbatim>${targetLabel(job)}</span> · ${t('Операция ', 'Operation ')}${last(id)}</small>
    </div>
    <details class="flow-details" ?open=${!pending}>
      <summary>${t('Ход переноса', 'Transfer history')}${icon('chevron-down')}</summary>
      ${job.head || job.body.localDone ? html`<small>Git ${(job.head || job.body.localDone.head).slice(0, 8)}</small>` : nothing}
    <div class="log-list">${job.events.map(
      (event) => html`
      <div class="row"><span>${date(event.time, true)}</span><span>${l(event.phase)}${event.action ? ' · ' + l(event.action) : ''}</span>
        <span>${event.count} / ${event.total}</span></div>`,
    )}</div></details>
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
function activityRow(job) {
  const local = s.items.find((item) => item.library_id === job.library && item.project_id === job.project)
  const model = s.models.find((item) => keyOf('model', item.id) === job.target)
  const current = s.doc?.library_id === job.library && s.doc.project_id === job.project
  const name = (current && s.doc.meta.title) || local?.title || model?.title
  const pull = job.kind === 'pull'
  const stateIcon =
    job.state === 'done'
      ? 'circle-check'
      : job.state === 'stopped'
        ? 'square'
        : job.state === 'paused'
          ? 'pause'
          : job.state === 'running'
            ? 'refresh-cw'
            : 'circle-alert'
  return html`<button type="button" class="log ${job.state}" @click=${() => act(() => jobDetails(job.id))}>
    ${icon(stateIcon)}
    <span><strong>${name || l(job.kind)}</strong>
      <small class="row">${pull ? jobTitle(job) : 'Pereplet'} ${icon(job.kind === 'sync' ? 'arrow-left-right' : 'arrow-right')} ${pull ? 'Pereplet' : jobTitle(job)}</small>
    </span>
    <span class="log-status"><strong class="badge">${l(job.state)}</strong><small>${date(job.updated, true)}</small></span>
    ${icon('chevron-right')}
  </button>`
}
export function activityView() {
  return html`<main class="container journal">
    <div class="row hero"><h1>${l('journal')}</h1>${btn('refresh-cw', l('refresh'), journal, 'surface')}</div>
    <div class="stack">
      ${
        !s.activity.length
          ? html`<div class="empty">
        <h2>${t('Пока нет переносов', 'No transfers yet')}</h2>
        <p>${t(
          'Откройте презентацию в библиотеке и нажмите «Перенести». Здесь вы увидите результат и сможете продолжить после паузы.',
          'Open a presentation in the library and choose Transfer. You can check the result or resume a paused transfer here.',
        )}</p>
      </div>`
          : nothing
      }
      ${s.activity.map(activityRow)}
    </div>
    ${draftNotice()}
    ${
      s.models.length
        ? html`<section class="test-drafts">
      <h2>${t('Пробные черновики', 'Test drafts')}</h2>
      <p>${t('Они хранятся только в этом браузере.', 'These drafts are stored in this browser only.')}</p>
      ${s.models.map(
        (d) => html`<div class="row wrap model-entry">
        <div><strong>${d.title}</strong><small>${count(d.count)}${s.models.some((another) => another.id !== d.id && another.title === d.title) ? ' · ' + last(d.id) : nothing}</small></div>
        <div class="row">
          ${btn('pencil', l('change'), () => act(() => modelEdit(getEditor('model', d.id))), 'quiet', !d.count)}
          ${btn('folder-down', l('pull'), () => pull('model', d.id), 'surface')}
        </div>
      </div>`,
      )}
    </section>`
        : nothing
    }
  </main>`
}
