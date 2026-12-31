import { zipSync } from 'fflate'
import sample from 'pereplet:sample'
import { imageFile } from './contracts.mjs'
import { api } from './api.mjs'
import { normalize, uniqueNames, parse, measure } from './model.mjs'
import { bytes, date, count, explain, language } from './i18n.mjs'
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
  dialog,
  input,
  destination,
  chooseLibrary,
  linkName,
  options,
  pathDialog,
  popover,
  notice,
  download,
  urlOf,
  release,
} from './ui.mjs'

const projectState = (item) =>
  item.error
    ? 'broken'
    : item.changed?.length
      ? 'dirty'
      : !item.count
        ? 'empty'
        : item.issues
          ? 'problems'
          : item.linked
            ? 'link'
            : 'clean'
const statusIcon = {
  clean: 'circle-check',
  empty: 'circle-dashed',
  link: 'link-2',
  broken: 'triangle-alert',
  dirty: 'circle-dot',
  problems: 'circle-alert',
}
export async function library() {
  const [caps, items] = await Promise.all([api.capabilities(), api.list(s.trash)])
  release()
  Object.assign(s, {
    caps,
    items,
    ready: true,
    error: '',
    view: 'library',
    offline: false,
    doc: null,
    transfer: null,
    shown: null,
    images: new Map(),
    compare: null,
    compareImages: null,
  })
  if (!caps.libraries.find((x) => x.id === s.library && x.available)) s.library = ''
  nav.render()
  const queue = items.filter((x) => x.thumbnail && !s.trash)
  const worker = async () => {
    while (queue.length && s.items === items && s.view === 'library') {
      const item = queue.shift()
      try {
        const blob = await api.media(item, item.thumbnail, false)
        if (s.items !== items || s.view !== 'library') return
        item.image = urlOf(blob)
        nav.render()
      } catch {
        item.image = null
      }
    }
  }
  for (let i = 0; i < 3; i++) void worker()
}
function create() {
  let selected = chooseLibrary()
  if (!selected) return toast(explain('noFolder'), true)
  dialog(
    l('new'),
    () => html`${input(l('title'), 'title', '', 150, t('Название проекта', 'Project title'))}
              ${destination(selected, (value) => (selected = value))}`,
    t('Создать', 'Create'),
    async (data) => {
      const created = await api.create(selected, data.get('title'))
      s.library = ''
      s.search = ''
      s.trash = false
      await nav.open(created)
    },
  )
}
export function rename(doc, duplicate = false) {
  if (doc.changed?.length) return nav.saveChanges(doc)
  let selected = doc.library_id
  const label = duplicate ? l('duplicate') : l('rename')
  const title = doc.meta?.title || doc.title
  dialog(
    label,
    () => html`${input(l('title'), 'title', duplicate ? (t('Копия · ', 'Copy · ') + title).slice(0, 150) : title)}
    ${duplicate ? destination(selected, (value) => (selected = value)) : nothing}`,
    label,
    async (data) => {
      const value = data.get('title')
      if (!duplicate && value === title) return
      const result = duplicate
        ? await api.action(doc, 'duplicate', { title: value, destination: selected })
        : await api.edit(doc, { title: value, message: t('Изменено название', 'Renamed presentation') })
      if (s.view === 'library') {
        if (duplicate) {
          s.search = ''
          s.library = ''
        }
        await library()
      } else await nav.open(result)
      toast(duplicate ? t('Копия создана', 'Copy created') : l('saved'))
    },
  )
}
function trash(doc) {
  dialog(
    t('Переместить в корзину?', 'Move to trash?'),
    html`<p>${doc.meta?.title || doc.title}</p>
   <p class="muted">${t(
     'Из корзины можно вернуть всю папку вместе с историей. Работа на HSE Design останется на месте.',
     'You can restore the folder and its history from Trash. The project on HSE Design stays where it is.',
   )}</p>`,
    l('delete'),
    async () => {
      await api.action(doc, 'trash')
      await library()
      toast(t('Презентация в корзине', 'Moved to trash'))
    },
    { danger: true },
  )
}
export function exportArchive(doc) {
  if (doc.changed.length) return nav.saveChanges(doc)
  let history = 'all'
  const label = t('Содержимое архива', 'Archive contents')
  dialog(
    l('export'),
    (draw) => html`<h3>${doc.meta?.title || doc.title}</h3>
   <p class="muted">${t('Текущие файлы', 'Current files')} · ${bytes(doc.bytes)}</p>
   <div class="field"><span>${label}</span>
     ${options(
       [
         ['all', t('Все версии с историей Git', 'All versions with Git history')],
         ['current', t('Только текущие файлы', 'Current files only')],
       ],
       history,
       (value) => {
         history = value
         draw()
       },
       label,
       'wide',
     )}
   </div>
   ${notice(
     history === 'all'
       ? t(
           'В ZIP войдут все версии и оригиналы, даже файлы, которые вы потом удалили. Перед отправкой проверьте, нет ли в них личных данных.',
           'This ZIP includes all versions and originals, even files you later deleted. Check for private information before sharing.',
         )
       : t(
           'В ZIP войдут текущие блоки, исходники и оригиналы. Папка .git останется на компьютере. При импорте начнётся новая история.',
           'The ZIP includes the current blocks, source files and originals. The .git folder stays on your computer. Importing this ZIP starts a new history.',
         ),
   )}`,
    t('Подготовить ZIP', 'Prepare ZIP'),
    async () => {
      const include_history = history === 'all'
      const archive = await api.action(doc, 'export', { include_history }, true)
      download(archive, doc.project_id + (include_history ? '-git.zip' : '.zip'))
      toast(t('ZIP готов', 'ZIP ready') + ' · ' + bytes(archive.size))
    },
  )
}
export function cardMenu(doc, refresh) {
  const key = doc.library_id + '-' + doc.project_id
  const name = doc.meta?.title || doc.title
  return popover(
    key,
    l('actions') + ' · ' + name,
    html`
      ${
        !doc.error
          ? html`
        ${refresh ? btn('refresh-cw', l('refresh'), refresh) : nothing}
        ${btn('pencil', l('rename'), () => rename(doc))}
        ${btn('files', l('duplicate'), () => rename(doc, true))}
        ${btn('file-archive', l('export'), () => exportArchive(doc))}`
          : nothing
      }
      ${btn('folder-open', l('folder'), () => pathDialog(doc))}
      ${!doc.error ? btn('trash-2', l('delete'), () => trash(doc), 'red') : nothing}
    `,
  )
}
async function fromDisk(files) {
  if (!files.length) throw Error('missing')
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return files[0]
  const entries = Object.create(null)
  let size = 0
  for (const file of files) {
    let name = file.webkitRelativePath?.split('/').slice(1).join('/') || file.name
    if (/(^|\/)(?:\.DS_Store|Thumbs\.db)$/.test(name)) continue
    if (
      Object.hasOwn(entries, name) ||
      name.split('/').some((part) => ['..', '__proto__', 'constructor', 'prototype'].includes(part))
    )
      throw Error('collision')
    size += file.size
    if (size > 512 * 1024 ** 2) throw Error('size')
    entries[name] = new Uint8Array(await file.arrayBuffer())
  }
  return new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' })
}
function pick(accept, directory, multiple, action) {
  const field = document.createElement('input')
  field.type = 'file'
  field.accept = accept
  field.multiple = multiple
  field.webkitdirectory = directory
  field.onchange = () => {
    if (field.files.length) action(Array.from(field.files))
  }
  field.click()
}
export function importDialog() {
  let selected = chooseLibrary(),
    files = [],
    mode = 'archive',
    history = 'auto'
  const pickSource = (draw) => html`
    <div class="stack">
      ${[
        ['archive', 'file-archive', t('ZIP презентации', 'Presentation ZIP')],
        ['folder', 'folder-open', t('Папка Pereplet', 'Pereplet folder')],
        ['legacy', 'files', t('Файл .hse.json и медиа', '.hse.json file and media')],
      ].map(([key, shape, text]) =>
        btn(
          shape,
          text,
          () =>
            pick(
              key === 'archive'
                ? '.zip'
                : key === 'legacy'
                  ? '.json,.gif,.png,.jpg,.jpeg,.wav,.mp3,.glb,.fbx'
                  : '',
              key === 'folder',
              key !== 'archive',
              (result) => {
                mode = key
                history = 'auto'
                files = result
                draw()
              },
            ),
          'flat',
        ),
      )}
    </div>
  `
  dialog(
    t('Импорт в библиотеку', 'Import to library'),
    (draw) =>
      !files.length
        ? pickSource(draw)
        : html`
    <div class="row import-choice">
      <div><strong>${files[0].webkitRelativePath?.split('/')[0] || files[0].name}</strong>
      <small>${bytes(files.reduce((a, f) => a + f.size, 0))}</small></div>
      ${btn(
        'replace',
        t('Выбрать другой', 'Change source'),
        () => {
          files = []
          draw()
        },
        'quiet',
      )}
    </div>
    ${
      mode === 'folder' && history === 'auto'
        ? notice(
            t(
              'Браузер может скрыть папку .git. Чтобы перенести все версии, выберите ZIP с историей из Pereplet.',
              'The browser may hide .git. Use a Pereplet ZIP to preserve all versions.',
            ),
          )
        : nothing
    }
    ${
      mode === 'legacy'
        ? nothing
        : html`<div class="field">
      <span>${t('История изменений', 'Version history')}</span>
      ${options(
        [
          ['auto', t('Сохранить, если есть', 'Keep existing history')],
          ['fresh', t('Начать новую историю', 'Start a new history')],
        ],
        history,
        (value) => {
          history = value
          draw()
        },
        t('История изменений', 'Version history'),
        'wide',
      )}
    </div>`
    }
    ${destination(selected, (v) => (selected = v))}
    <p class="muted">${
      mode === 'legacy' || history === 'fresh'
        ? t(
            'Pereplet сохранит текущие файлы как первую версию. Исходная папка и её история останутся на месте.',
            'Pereplet saves the current files as the first version. Your original folder and history stay intact.',
          )
        : t(
            'Если истории Git нет, Pereplet создаст первую версию. У новой копии нет связи с исходным черновиком.',
            'If there is no Git history, Pereplet creates the first version. The copy is independent of the original draft.',
          )
    }</p>`,
    l('import'),
    async () => {
      if (!files.length) throw Error('chooseFiles')
      const doc = await api.archive(selected, await fromDisk(files), mode !== 'legacy' && history === 'auto')
      s.trash = false
      s.search = ''
      s.library = ''
      await nav.open(doc)
      toast(
        doc.import_history === 'preserved'
          ? t('История сохранена', 'History preserved')
          : t('Создана первая версия', 'First version created'),
      )
    },
    { disabled: () => !files.length },
  )
}
export function openOffline(load = false) {
  const open = (plan, images, cover) => {
    release(images)
    s.offline = true
    s.outline = innerWidth > 810
    s.phone = false
    s.images = images
    s.view = 'project'
    s.page = 'preview'
    const doc = {
      meta: { title: plan.title, cover },
      blocks: plan.blocks,
      validation: { valid: true, issues: [], assets: [] },
      changed: [],
    }
    s.shown = doc
    s.doc = doc
    s.selected = 0
    s.zoom = 0
    s.versions = []
    nav.render()
    window.scrollTo(0, 0)
  }
  if (!load) return open(normalize(sample.doc), new Map(Object.entries(sample.pictures)), sample.cover)
  pick('.json,.gif,.png,.jpg,.jpeg,.wav,.mp3,.glb,.fbx', false, true, (files) =>
    act(async () => {
      const docs = files.filter((f) => f.name.endsWith('.json'))
      if (docs.length !== 1) throw Error('json')
      const doc = parse(await docs[0].text())
      const images = new Map()
      for (const name of uniqueNames(doc)) {
        const file = files.find((f) => f.name.normalize('NFC') === name)
        if (!file) throw Error('missing_media')
        measure(name, new Uint8Array(await file.arrayBuffer()))
        if (imageFile(name)) {
          const bitmap = await createImageBitmap(file)
          bitmap.close()
        }
        images.set(name, urlOf(file))
      }
      open(doc, images)
    }),
  )
}
export function connectView() {
  const failed = s.error && s.error !== 'noKey'
  return html`<main class="welcome container">
      <h1>${t('Подключите библиотеку', 'Connect your library')}</h1>
      <p>${t(
        'Запустите Pereplet на компьютере. Терминал покажет путь к файлу extension.key. Скопируйте ключ из файла и вставьте его сюда.',
        'Start Pereplet on your computer. The terminal shows the path to extension.key. Copy the key from that file and paste it here.',
      )}</p>
      <label class="key-label" for="connect-key">${t('Ключ расширения', 'Extension key')}</label>
      <form class="key-form" @submit=${(e) => {
        e.preventDefault()
        nav.connect(e.target.elements.key.value)
      }}>
        <input id="connect-key" type="password" name="key" autocomplete="off" required
          aria-invalid=${s.error === 'unauthorized'} aria-describedby="connection-error">
        <button type="submit" class="primary">${t('Подключить', 'Connect')}</button>
      </form>
      <div id="connection-error" role="alert" class="warning">${failed ? explain(s.error) : nothing}</div>
      ${s.key && failed ? btn('refresh-cw', t('Проверить ещё раз', 'Retry'), nav.home, 'quiet') : nothing}
      <details class="start-help">
        <summary>${t('Как запустить Pereplet', 'How to start Pereplet')}</summary>
        ${nav.startup()}
      </details>
      <section class="offline-options">
        <h2>${t('Просмотр без подключения', 'Offline preview')}</h2>
        <button type="button" class="welcome-demo" @click=${() => openOffline()}>
          <img src=${sample.pictures['field.png']} alt="">
          <span>${sample.doc.title}<small>${t('Открыть пример', 'View sample')}</small></span>
        </button>
        ${btn('folder-open', t('Открыть файл .hse.json', 'Open .hse.json file'), () => openOffline(true), 'quiet')}
      </section>
    </main>`
}
function tile(item) {
  const state = projectState(item)
  const open = () =>
    s.trash
      ? act(async () => {
          await api.action(item, 'trash?restore=true')
          await library()
          toast(l('undo'))
        })
      : item.error
        ? pathDialog(item)
        : act(() => nav.open(item))
  const lib = s.caps.libraries.find((x) => x.id === item.library_id)
  return html`<div class="tile"><article class="card ${item.error ? 'damaged' : ''}">
    <div class="row card-top">
      <div class="row fine">
        ${item.error ? l(state) : html`<span>${count(item.count)}</span>`}
      </div>
      <span class="status-symbol ${state}" role="img" aria-label=${l(state)} title=${l(state)}>${icon(statusIcon[state])}</span>
      ${s.trash ? ib('archive-restore', l('undo'), open) : cardMenu(item)}
    </div>
    <button type="button" class="card-body" @click=${open}>
      ${!s.trash && item.thumbnail ? html`<div class="thumb">${item.image ? html`<img src=${item.image} alt="">` : nothing}</div>` : nothing}
      <div class="card-info">
        <h2>${item.title}</h2>
        <span class="card-meta">${
          item.error
            ? language() === 'en'
              ? explain(item.error)
              : item.error
            : s.trash
              ? l('undo')
              : html`
            <time>${date(item.date)}</time>
            ${s.caps.libraries.length > 1 && !s.library ? html`<span>${linkName(lib)}</span>` : nothing}
            ${!['clean', 'empty'].includes(state) ? html`<span>${l(state)}</span>` : nothing}`
        }</span>
      </div>
    </button>
  </article></div>`
}
export function libraryView() {
  if (!s.ready) return connectView()
  const items = s.items.filter(
    (p) =>
      (!s.library || p.library_id === s.library) &&
      p.title.toLowerCase().includes(s.search.toLowerCase().trim()),
  )
  items.sort((a, b) =>
    s.sort === 'name'
      ? a.title.localeCompare(b.title)
      : s.sort === 'count'
        ? (b.count || 0) - (a.count || 0)
        : b.date - a.date,
  )
  const offline = s.caps.libraries.filter((x) => !x.available)
  const hasFolder = !!chooseLibrary()
  return html`<main class="container library">
    <div class="row hero">
      <h1>${s.trash ? l('trash') : l('library')}</h1>
      <div class="row hero-actions">
        ${
          s.trash
            ? btn('arrow-left', l('library'), nav.home)
            : html`
         ${btn('folder-input', l('import'), importDialog, 'surface', !hasFolder)}
         ${btn('plus', l('new'), create, 'primary', !hasFolder)}`
        }
      </div>
    </div>
    ${offline.map((lib) => notice(t('Диск недоступен', 'Drive unavailable') + ' · ' + lib.path, 'warn'))}
    ${
      s.binding && !s.trash
        ? html`<div class="row site-note wrap">
      <span class="row">${icon('link-2')} ${t('Выбран черновик HSE Design', 'HSE Design draft selected')} <code>${s.binding.id.slice(-8)}</code></span>
      ${btn('folder-down', l('pull'), () => nav.pull('hse'), 'surface', !hasFolder)}</div>`
        : nothing
    }
    <div class="row tools">
      <div class="row">
        <label class="search">${icon('search')}<input name="search" type="search" autocomplete="off" .value=${s.search} placeholder=${t('Поиск', 'Search')}
            aria-label=${l('search')} @input=${(e) => {
              s.search = e.target.value
              nav.render()
            }}></label>
        ${
          s.caps.libraries.length < 2
            ? nothing
            : options(
                [
                  ['', t('Все папки', 'All folders')],
                  ...s.caps.libraries.map((lib) => [lib.id, linkName(lib), !lib.available]),
                ],
                s.library,
                (v) => {
                  s.library = v
                  nav.render()
                },
                t('Фильтр по папке', 'Folder filter'),
              )
        }
      </div>
      <div class="row">
        ${options(
          [
            ['date', t('Сначала новые', 'Newest first')],
            ['name', t('По названию', 'By title')],
            ['count', t('По числу блоков', 'By block count')],
          ],
          s.sort,
          (v) => {
            s.sort = v
            nav.render()
          },
          t('Сортировка', 'Sort by'),
        )}
        ${ib('refresh-cw', l('refresh'), () => act(library))}
        ${ib(
          'trash-2',
          l('trash'),
          () =>
            act(async () => {
              s.trash = !s.trash
              s.search = ''
              await library()
            }),
          s.trash ? 'selected' : '',
        )}
      </div>
    </div>
    ${
      items.length
        ? html`<div class="grid">${items.map(tile)}</div>`
        : html`<div class="empty">
      <h2>${
        s.search
          ? t('Ничего не найдено', 'No results')
          : s.trash
            ? t('Корзина пуста', 'Trash is empty')
            : t('Здесь пока нет презентаций', 'This folder has no presentations')
      }</h2>
      ${
        s.search
          ? btn('x', t('Сбросить поиск', 'Clear search'), () => {
              s.search = ''
              nav.render()
            })
          : !s.trash && hasFolder
            ? btn('book-open', t('Добавить «Поле» в библиотеку', 'Add sample to library'), () =>
                act(async () => {
                  await api.demo(chooseLibrary())
                  await library()
                }),
              )
            : nothing
      }
    </div>`
    }
  </main>`
}
