import { typeset } from './typography.mjs'
import { render } from 'lit-html'
import './preview.mjs'
import { api, useKey } from './api.mjs'
import { resolveTitle } from './binding.mjs'
import { inEditor } from './editor.mjs'
import {
  s,
  nav,
  html,
  nothing,
  act,
  ib,
  btn,
  toast,
  back,
  notice,
  clipboard,
  closeMenus,
  release,
  l,
  t,
  icon,
} from './ui.mjs'
import { setLanguage, explain } from './i18n.mjs'
import { library, libraryView } from './library.mjs'
import {
  projectView,
  projectLabel,
  projectAction,
  saveChanges,
  openProject,
  changePage,
  closeComparison,
  toggleOutline,
} from './project.mjs'
import {
  activityView,
  transferView,
  prepareTransfer,
  checkImages,
  pull,
  journal,
  previousButton,
  previousStep,
  bindingChanged,
} from './transfer-view.mjs'

const root = document.getElementById('app')
const theme = matchMedia('(prefers-color-scheme: dark)')
const apple = /Mac|iPhone|iPad/.test(navigator.platform)
const windows = /Win/.test(navigator.platform)
document.documentElement.classList.toggle('apple', apple)
function apply() {
  setLanguage(s.lang)
  document.documentElement.dataset.theme = s.theme === 'auto' ? (theme.matches ? 'dark' : 'light') : s.theme
}
function preference(name, value) {
  s[name] = value
  chrome.storage.local.set({ [name]: value })
  apply()
  draw()
}
function filters() {
  const { sort, library, search } = s
  sessionStorage.setItem('filters', JSON.stringify({ sort, library, search }))
}
function loading() {
  return html`<main class="container library loading" aria-busy="true">
    <div class="row hero"><h1>${l('library')}</h1></div>
    <div class="row tools" role="status">${t('Открываем библиотеку…', 'Opening library…')}</div>
    <div class="grid" aria-hidden="true">${[1, 2, 3, 4].map(() => html`<div></div>`)}</div>
  </main>`
}
function home() {
  if (s.running) return
  act(async () => {
    s.trash = false
    s.view = 'library'
    s.offline = false
    if (s.key) await library()
    else {
      release()
      s.ready = false
    }
    window.scrollTo(0, 0)
  })
}
async function connect(value) {
  if (!value.trim()) return
  return act(async () => {
    try {
      await api.capabilities(value.trim())
    } catch (error) {
      if (s.ready && error.message === 'unauthorized') {
        toast(explain(error), true)
        return
      }
      throw error
    }
    await chrome.storage.local.set({ key: value.trim() })
    useKey(value)
    s.key = true
    s.search = ''
    s.trash = false
    await library()
  })
}
let settingsOrigin
function settings() {
  if (s.running || s.busy || s.view === 'settings') return
  settingsOrigin = {
    view: s.view,
    scroll: window.scrollY,
    trigger: document.activeElement?.getAttribute('aria-label'),
  }
  s.view = 'settings'
  window.scrollTo(0, 0)
  draw()
  if (s.key && s.ready) refreshTools()
}
function closeSettings() {
  if (s.busy) return
  const { view, scroll, trigger } = settingsOrigin
  if (!s.ready && !s.offline && view !== 'library') return home()
  s.view = view
  draw()
  window.scrollTo(0, scroll)
  if (trigger) document.querySelector('.settings-link')?.focus({ preventScroll: true })
}
const refreshTools = () =>
  act(async () => {
    s.caps = await api.capabilities()
  })
function textStatus(label, on, off = l('off')) {
  return html`<div class="row config-row"><strong>${label}</strong>
    <span class="row">${icon(on ? 'circle-check' : 'circle-dashed')}${on ? l('ready') : off}</span></div>`
}
const setting = (name, label, values) => html`<div class="row config-row">
  <strong>${label}</strong><div class="segmented">
    ${values.map(
      ([
        value,
        nameText,
        glyph,
      ]) => html`<button type="button" class=${s[name] === value ? 'selected' : ''} aria-pressed=${s[name] === value}
       @click=${() => preference(name, value)}>${glyph ? icon(glyph) : nothing}${nameText}</button>`,
    )}
  </div></div>`
const command = (str) => html`<div class="command"><code>${str}</code>
   ${ib('copy', t('Скопировать команду', 'Copy command'), () => clipboard(str))}</div>`
function browserSettings(start) {
  const active = s.ready && s.caps?.browser
  const mode = s.caps?.browser_mode
  const label = mode === 'local' ? 'Chrome / Edge' : mode === 'container' ? 'Docker' : null
  return html`
    ${textStatus(label ? 'Playwright · ' + label : 'Playwright', active, mode ? t('Нет связи', 'Disconnected') : l('off'))}
    ${
      !active
        ? html`
      <p>${t(
        'По умолчанию Pereplet проверяет превью в установленном Chrome, Edge или Chromium с временным профилем. Этой командой можно подключить браузер заново.',
        'By default, Pereplet checks previews in an installed Chrome, Edge or Chromium with a temporary profile. Use this command to reconnect.',
      )}</p>
      ${command(start + ' browser local')}
      <details class="browser-alternative">
        <summary>${t('Отдельный браузер в Docker', 'Separate browser in Docker')}</summary>
        <p>${t(
          'При первом запуске Docker скачает отдельный браузер Chromium.',
          'Docker downloads a separate copy of Chromium on first use.',
        )}</p>
        ${command(start + ' browser on')}
      </details>`
        : html`<p>${
            mode === 'local'
              ? t(
                  'Для проверки превью Pereplet использует временный профиль в фоновом режиме. Ваши вкладки и пароли остаются в основном профиле.',
                  'Preview checks run in the background with a temporary profile. Your tabs and passwords stay in your regular profile.',
                )
              : t(
                  'Агент может проверить превью. Для снимков сайта укажите его адрес в команде запуска.',
                  'Your agent can check previews. To capture a site, include its address in the startup command.',
                )
          }</p>`
    }
    ${
      mode
        ? html`<div class="field"><span>${t('Отключить проверку', 'Disable visual checks')}</span>
      ${command(start + ' browser off')}</div>`
        : nothing
    }
    ${s.ready ? btn('refresh-cw', t('Проверить подключение', 'Check connection'), refreshTools, 'quiet') : nothing}
  `
}
const start = windows ? '.\\start.bat' : './start.sh'
function startup() {
  return html`<p>${t(
    'Запустите Docker. Выполните команду в папке Pereplet. Терминал покажет путь к файлу extension.key.',
    'Start Docker and run this command in the Pereplet folder. The terminal will show the path to extension.key.',
  )}</p>
        ${command(start)}`
}
function settingsView() {
  const changeKey = html`<form class="key-form" @submit=${(e) => {
    e.preventDefault()
    connect(e.target.elements.key.value)
  }}>
    <label class="field"><span>${s.key ? t('Новый ключ', 'New key') : t('Ключ расширения', 'Extension key')}</span>
    <input type="password" name="key" autocomplete="off" required></label>
    <button type="submit" class="primary">${t('Подключить', 'Connect')}</button>
  </form>`
  return html`<main class="container preferences">
    <div class="row hero"><h1>${l('settings')}</h1></div>
    <div class="settings-grid">
      <section class="notes">
        ${setting('theme', l('theme'), [
          ['light', l('light'), 'sun'],
          ['dark', l('dark'), 'moon'],
          ['auto', l('auto'), 'monitor'],
        ])}
        ${setting('lang', t('Язык', 'Language'), [
          ['ru', 'Русский'],
          ['en', 'English'],
          ['auto', t('Авто', 'Auto')],
        ])}
      </section>
      <details class="config-group" ?open=${!s.ready}>
        <summary>${l('server')}<small>${s.ready ? l('online') : l('offline')}</small>${icon('chevron-down')}</summary>
        <div class="notes">
        ${textStatus('127.0.0.1:8765', s.ready, l('offline'))}
        ${startup()}
        ${s.ready ? html`<details class="config-details"><summary>${t('Изменить ключ', 'Change key')}</summary>${changeKey}</details>` : changeKey}
        ${
          s.key
            ? btn(
                'unplug',
                t('Забыть ключ', 'Forget key'),
                () =>
                  act(async () => {
                    await chrome.storage.local.remove('key')
                    useKey('')
                    s.ready = false
                    s.key = false
                    s.caps = null
                    s.error = ''
                    s.items = []
                    s.doc = null
                    s.offline = false
                    s.transfer = null
                    release()
                  }),
                'quiet',
              )
            : nothing
        }
      </div></details>
      <details class="config-group">
        <summary>${t('Папки библиотек', 'Library folders')}${icon('chevron-down')}</summary>
        <div class="notes">
        ${s.caps?.libraries.map(
          (lib) => html`<div class="row config-row">
           <span class="row">${icon(lib.available ? 'folder' : 'hard-drive')}<span>${lib.path}<small class="meta-pair"><code>${lib.id}</code><span>${lib.available ? l('online') : l('offline')}</span></small></span></span>
           ${ib('copy', l('path'), () => clipboard(lib.path))}</div>`,
        )}
        <p>${t(
          'Укажите полный путь к папке. Если отключить библиотеку, файлы останутся на диске.',
          'Use the full path to the folder. If you disconnect the library, the files stay on disk.',
        )}</p>
        ${command(start + ' library add ' + (windows ? '"D:\\Projects"' : '"$HOME/Projects"'))}
        ${command(start + ' library remove <id>')}
      </div></details>
      <details class="config-group">
        <summary>${t('Агенты и браузер', 'Agents and browser')}${icon('chevron-down')}</summary>
        <div class="notes">
        ${textStatus('MCP', s.ready && s.caps?.mcp)}
        <p>${t(
          'Подключите скилл и MCP к Codex или Claude Code. Перед установкой вы увидите, какие файлы изменятся.',
          'Connect the skill and MCP to Codex or Claude Code. Review the files before applying changes.',
        )}</p>
        ${command(start + ' agents install')}
        ${browserSettings(start)}
      </div></details>
    </div>
  </main>`
}
const isTransfer = () => s.view === 'move' || (s.view === 'project' && s.page === 'transfer')
function header() {
  const isDark = document.documentElement.dataset.theme === 'dark'
  const transfer = isTransfer()
  const project = s.view === 'project' && !transfer
  const toSettings = s.view !== 'settings' && s.view !== 'loading'
  const showJournal =
    s.ready &&
    (s.view === 'library' ||
      (transfer && !['run', 'resume'].includes(s.transfer.step) && s.transfer.origin !== 'journal'))
  let lead
  if (transfer) lead = previousButton()
  else if (project) lead = projectLabel()
  else if (s.view === 'settings')
    lead = back(settingsOrigin.view === 'library' && s.ready ? l('library') : l('back'), closeSettings)
  else if (s.view === 'journal') lead = back(l('library'), home)
  else
    lead = html`<button class="brand" type="button" @click=${home}>
    <img src="./icon48.png" width="28" height="28" alt="">Pereplet</button>`
  return html`<header class="topbar"><div class="container row">
    ${lead}
    ${
      toSettings
        ? html`<nav class="row">
      ${project ? projectAction() : nothing}
      ${showJournal ? btn('history', l('journal'), journal, 'journal-link quiet') : nothing}
      ${ib(isDark ? 'sun' : 'moon', isDark ? l('light') : l('dark'), () => preference('theme', isDark ? 'light' : 'dark'), 'quiet')}
      ${transfer ? nothing : ib('settings', l('settings'), settings, 'quiet settings-link')}
    </nav>`
        : nothing
    }
  </div></header>`
}
function draw() {
  const view = {
    library: libraryView,
    project: projectView,
    settings: settingsView,
    journal: activityView,
    move: transferView,
    loading,
  }[s.view]
  if (s.view === 'library' && s.ready) filters()
  const lastStep = root.querySelector('.move h1')
  render(html`${header()}${view()}`, root)
  typeset(root)
  const step = root.querySelector('.move h1')
  const title = s.view === 'project' ? s.doc.meta.title : l(s.view === 'loading' ? 'library' : s.view)
  document.title = (step?.textContent || title) + ' | Pereplet'
  if (step && step !== lastStep) {
    step.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}
Object.assign(nav, {
  render: draw,
  library,
  home,
  connect,
  settings,
  startup,
  journal,
  saveChanges,
  open: openProject,
  changePage,
  transferView,
  prepareTransfer,
  checkImages,
  pull,
  retryTitle() {
    if (s.binding && s.binding.title === undefined) {
      selectBinding(s.binding)
      draw()
    }
  },
})
theme.addEventListener('change', () => {
  apply()
  draw()
})
matchMedia('(max-width: 810px)').addEventListener('change', ({ matches }) => {
  // Keep the active block available to the keyboard when the sidebar collapses.
  if (matches && document.activeElement?.closest('.structure .line')) return
  const transferFocused = document.activeElement?.matches('.transfer-now')
  s.outline = !matches
  if (s.view === 'project' && s.page === 'preview') {
    draw()
    if (transferFocused) document.querySelector('.transfer-now')?.focus({ preventScroll: true })
  }
})
window.addEventListener('scroll', closeMenus, { passive: true })
window.addEventListener('resize', closeMenus)
window.addEventListener('beforeunload', (event) => {
  if (s.running) {
    event.preventDefault()
    event.returnValue = ''
  }
})
document.addEventListener('keydown', (e) => {
  if (s.running || document.querySelector('dialog[open]')) return
  if (e.key === 'Escape') {
    if (document.querySelector('[popover]:popover-open')) return
    if (s.view === 'settings') return closeSettings()
    if (isTransfer()) return previousStep()
    if (s.view === 'project' && s.page === 'versions') {
      if (s.compare) return closeComparison()
      return act(() => changePage('preview'))
    }
    if (s.view === 'project' && s.outline && s.doc.blocks.length && innerWidth <= 810) return toggleOutline()
    if (s.view !== 'library' || s.trash) home()
  }
  if (e.key === '/' && s.view === 'library' && !e.target.matches('input,textarea')) {
    e.preventDefault()
    document.querySelector('input[type="search"]')?.focus()
  }
})
function selectBinding(binding) {
  s.binding = binding || null
  if (!binding || binding.title?.trim()) return
  binding.title = null
  void resolveTitle(chrome, binding, inEditor, () => s.binding).then(() => {
    if (s.binding === binding && !s.running) draw()
  })
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.binding) {
    selectBinding(changes.binding.newValue)
    if (s.running) return
    if (isTransfer()) bindingChanged()
    draw()
  }
})
async function init() {
  const selected = s.binding
  const [{ key, theme, lang }, { binding }] = await Promise.all([
    chrome.storage.local.get(['key', 'theme', 'lang']),
    chrome.storage.session.get('binding'),
  ])
  Object.assign(s, { key: !!key, theme: theme || 'auto', lang: lang || 'auto' })
  if (s.binding === selected) selectBinding(binding)
  apply()
  const saved = sessionStorage.getItem('filters')
  if (saved) {
    const { library, sort, search } = JSON.parse(saved)
    Object.assign(s, { library, sort, search })
  }
  if (key) {
    s.view = 'loading'
    draw()
    useKey(key)
    await act(library)
  } else draw()
}
init().catch((e) => {
  s.ready = false
  draw()
  toast(explain(e), true)
})
