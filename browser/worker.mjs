import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fork } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { approvedURL } from './net.mjs'
import { render } from './render.mjs'

const read = (file) => fs.readFileSync(file, 'utf8').trim()
const here = path.dirname(fileURLToPath(import.meta.url))

export function installedBrowser(env = process.env, platform = process.platform) {
  const paths =
    platform === 'win32'
      ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
          .filter(Boolean)
          .flatMap((base) =>
            [
              'Google/Chrome/Application/chrome.exe',
              'Microsoft/Edge/Application/msedge.exe',
              'Chromium/Application/chrome.exe',
            ].map((x) => path.join(base, x)),
          )
      : platform === 'darwin'
        ? ['/Applications', ...(env.HOME ? [path.join(env.HOME, 'Applications')] : [])].flatMap((base) =>
            ['Google Chrome', 'Microsoft Edge', 'Chromium'].map((n) =>
              path.join(base, n + '.app/Contents/MacOS', n),
            ),
          )
        : [
            '/usr/bin/google-chrome-stable',
            '/usr/bin/google-chrome',
            '/usr/bin/microsoft-edge-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium',
          ]
  return (env.PEREPLET_CHROMIUM ? [env.PEREPLET_CHROMIUM] : paths).find(
    (p) => path.isAbsolute(p) && fs.statSync(p, { throwIfNoEntry: false })?.isFile(),
  )
}

export async function launch(executablePath, local) {
  // launch() uses a temporary profile and an inherited pipe. Never connect to
  // a debugging port, the extension or the user's open Chrome/Edge instance.
  return chromium.launch({
    executablePath,
    headless: true,
    chromiumSandbox: local,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-extensions',
      '--disable-sync',
      '--disable-gpu',
      '--proxy-server=http://127.0.0.1:9',
      '--proxy-bypass-list=<-loopback>',
    ],
  })
}

export async function serve(browser, { base, key, origins, local, renderer, ready, diagnose, signal }) {
  const headers = {
    authorization: 'Bearer ' + key,
    'Pereplet-Worker': randomBytes(16).toString('hex'),
    'Pereplet-Mode': local ? 'local' : 'container',
  }
  // An existing background worker must honour changes to the site list
  // immediately, including when a second start reuses the same connection.
  const allowed = () =>
    (typeof origins === 'function' ? origins() : origins).map((o) => approvedURL(o).origin)
  allowed()
  let started = false,
    failures = 0
  const send = (route, job, body) =>
    fetch(base + '/runner/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: job
        ? { ...headers, 'Pereplet-Job': job }
        : local && !started && route === 'next'
          ? { ...headers, 'Pereplet-Connect': '1' }
          : headers,
      signal: AbortSignal.timeout(route === 'next' ? 25000 : 15000),
      body,
    })
  try {
    while (browser.isConnected() && !signal?.aborted) {
      let response
      try {
        response = await send('next')
        failures = 0
      } catch {
        if (++failures >= 4) throw Error('offline')
        await delay(800)
        continue
      }
      if (response.status === 409) throw Error('busy')
      if (response.status === 404 || response.status === 403) {
        if (started) break
        throw Error('offline')
      }
      if (!response.ok) throw Error('offline')
      if (!started) {
        ready?.()
        started = true
      }
      if (response.status === 204) continue
      const task = await response.json()
      if (!/^[a-f0-9]{32}$/.test(task.id)) throw Error('invalid')
      let result = Buffer.alloc(0)
      try {
        result = await render(browser, task, { local, renderer, origins: allowed() })
        if (result.length > 128 * 1024 * 1024) result = Buffer.alloc(0)
      } catch (err) {
        // No provided URLs, credentials or job details in production logs.
        diagnose?.(err)
      }
      await send('result', task.id, result)
    }
  } finally {
    await send('leave', null, Buffer.alloc(0)).catch(() => {})
  }
}

// Wait only for the authenticated handoff. No command line key, PID file,
// login item, listening port or dependency on an open terminal.
async function background(config) {
  const child = fork(fileURLToPath(import.meta.url), ['--local', config], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const status = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill()
      resolve('offline')
    }, 35000)
    const done = (value) => {
      clearTimeout(timer)
      resolve(value)
    }
    child.once('message', done)
    child.once('error', () => done('launch'))
    child.once('exit', () => done('offline'))
  })
  if (child.connected) child.disconnect()
  child.unref()
  if (status !== 'ready' && status !== 'busy') throw Error(status)
  console.log(
    status === 'busy'
      ? 'Pereplet · локальный браузер уже подключён.'
      : 'Pereplet · локальный браузер подключён в фоновом режиме.',
  )
}

async function main() {
  const local = process.argv[2] === '--local'
  const config = process.argv[3]
  if (process.argv[2] === '--start-local') return background(config)
  const binary = local ? installedBrowser() : '/usr/lib/chromium/chromium-headless-shell'
  if (!binary) throw Error('browser')
  const sources = local
    ? () => {
        const settings = JSON.parse(read(path.join(config, 'browser.json')))
        if (!settings.enabled || settings.mode !== 'local') throw Error('offline')
        return settings.origins
      }
    : (process.env.PEREPLET_BROWSER_ORIGINS || '').split(' ').filter(Boolean)
  const key = read(local ? path.join(config, 'keys/browser.key') : '/config/browser.key')
  const base = local ? 'http://127.0.0.1:8765' : 'http://app:8765'
  const renderer = path.join(here, 'preview.js')
  if (!key || !fs.statSync(renderer).isFile()) throw Error('runtime')
  const browser = await launch(binary, local).catch(() => {
    throw Error('launch')
  })
  const stop = new AbortController()
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(sig, () => {
      stop.abort()
      browser.close().catch(() => {})
    })
  try {
    await serve(browser, {
      base,
      key,
      origins: sources,
      local,
      renderer,
      signal: stop.signal,
      ready() {
        if (!local) fs.writeFileSync('/tmp/worker.ready', 'ready')
        if (process.connected) process.send('ready')
        console.log(
          local
            ? 'Pereplet · локальный браузер подключён. Для отключения нажмите Ctrl+C.'
            : 'Pereplet · browser ready',
        )
      },
    })
  } finally {
    await browser.close()
    if (!local) fs.rmSync('/tmp/worker.ready', { force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    const friendly = {
      browser: 'Укажите путь к Chrome, Edge или Chromium в PEREPLET_CHROMIUM или выберите browser on.',
      launch:
        'Не удалось запустить изолированный браузер. Проверьте установку и системную песочницу или выберите browser on.',
      busy: 'К Pereplet уже подключён браузер.',
      offline: 'Запустите Pereplet в нужном режиме браузера.',
    }
    if (process.connected) process.send(Object.hasOwn(friendly, err.message) ? err.message : 'failed')
    console.error(friendly[err.message] || 'Модуль браузера остановлен. Проверьте соединение и настройки.')
    process.exitCode = 1
  })
}
