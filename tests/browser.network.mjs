// Optional suite. Run after npm ci --prefix browser. No external requests.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { approvedURL, isPublic, restrict } from '../browser/net.mjs'
import { installedBrowser, serve } from '../browser/worker.mjs'

test('only explicit HTTP origins and named sites are eligible', () => {
  for (const address of [
    'file:///private.txt',
    'ws://example.org/',
    'chrome-extension://id/a',
    'http://localhost:3000',
    'https://hsedesign.ru/',
    'https://start.hsedesign.ru/edit',
    'https://MEdiiia.ru',
    'https://files.mediiia.ru/x.png',
    'http://host.docker.internal:8765/',
    'http://0x7f000001/',
    'http://127.0.0.1:8080',
    'http://[::1]:8080',
    'http://127.1',
    'http://host.docker.internal/',
    'https://user@example.com',
    'https://@example.org/',
    'https://example.org:0',
    'https://example.org:/',
    'https://%65xample.org/',
    'https://example.org./',
    'https://example.org\\@second.test',
    'https://example.org\n',
  ])
    assert.throws(() => approvedURL(address), undefined, address)
  assert.equal(approvedURL('https://Example.org:443/проект').origin, 'https://example.org')
  assert.throws(() => approvedURL('https://another.example.org/a', 'https://example.org'))
  assert.throws(() => approvedURL('http://host.docker.internal:3001', 'http://host.docker.internal:3000'))
})

test('IPv4 and IPv6 records must be unicast addresses on the public Internet', () => {
  for (const ip of [
    '0.0.0.0',
    '127.0.0.1',
    '10.11.12.13',
    '172.31.0.2',
    '192.168.9.9',
    '100.64.0.1',
    '169.254.169.254',
    '198.19.0.2',
    '192.0.2.1',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::a',
    'fd00::7',
    '2001:db8::1',
  ]) {
    assert.equal(isPublic(ip), false, ip)
  }
  assert.equal(isPublic('8.8.8.8'), true)
  assert.equal(isPublic('2606:4700:4700::1111'), true)
})

test('worker routes only GET, strips cookies and refuses redirects, sockets and other ports', async (t) => {
  const received = []
  const site = createServer((req, res) => {
    received.push([req.url, req.headers.cookie, req.headers.authorization])
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/never' })
      res.end()
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Set-Cookie': 'should=stay-on-site' })
      res.end('ok')
    }
  })
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
  t.after(() => site.close())
  const home = 'http://host.docker.internal:' + site.address().port
  let handler, websocket
  await restrict(
    {
      route: (pattern, h) => {
        handler = h
      },
      routeWebSocket: (pattern, h) => {
        websocket = h
      },
    },
    home,
    true,
  )
  const call = async (url, method = 'GET', type = 'document') => {
    let response
    await handler({
      request: () => ({ url: () => url, method: () => method, resourceType: () => type }),
      fulfill: async (res) => {
        response = res
      },
      abort: async () => {
        response = 'denied'
      },
    })
    return response
  }
  const first = await call(home + '/first')
  assert.equal(first.body.toString(), 'ok')
  assert.deepEqual(first.headers, { 'content-type': 'text/plain' })
  assert.equal(await call(home + '/redirect'), 'denied')
  assert.equal(await call(home + '/post', 'POST'), 'denied')
  assert.equal(await call(home + '/events', 'GET', 'eventsource'), 'denied')
  assert.equal(await call('http://host.docker.internal:8765/healthz'), 'denied')
  assert.equal(await call('https://example.org/x'), 'denied')
  assert.deepEqual(received, [
    ['/first', undefined, undefined],
    ['/redirect', undefined, undefined],
  ])
  assert.equal(websocket({ close: () => true }), true)
})

test('explicit installed browser must be a real, absolute path', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pereplet-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const exe = path.join(dir, 'Мой браузер')
  writeFileSync(exe, '')
  assert.equal(installedBrowser({ PEREPLET_CHROMIUM: exe }), exe)
  assert.equal(installedBrowser({ PEREPLET_CHROMIUM: exe }, 'darwin'), exe)
  assert.equal(installedBrowser({ PEREPLET_CHROMIUM: 'relative' }), undefined)
  assert.equal(installedBrowser({ PEREPLET_CHROMIUM: dir }), undefined)
})

test('local registration waits for confirmation and rechecks permitted sites on every task', async (t) => {
  const site = 'https://example.org'
  const controller = new AbortController()
  const polls = [],
    problems = []
  let allowed = [],
    activated = 0,
    contexts = 0,
    tasks = 0
  const mock = createServer((req, res) => {
    if (req.url === '/runner/next') {
      polls.push(req.headers['pereplet-connect'])
      if (polls.length === 1) return res.writeHead(204).end()
      return res.end(JSON.stringify({ id: 'c'.repeat(32), kind: 'capture', url: site, width: 960 }))
    }
    if (req.url === '/runner/result') {
      tasks++
      allowed = tasks === 1 ? [site] : []
      if (tasks === 3) controller.abort()
    }
    res.writeHead(204).end()
  })
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
  t.after(() => mock.close())
  const browser = {
    isConnected: () => true,
    newContext() {
      contexts++
      throw Error('test context')
    },
  }
  await serve(browser, {
    base: 'http://127.0.0.1:' + mock.address().port,
    key: 'fixture',
    local: true,
    origins: () => allowed,
    ready() {
      activated++
    },
    diagnose: (e) => problems.push(e.message),
    signal: controller.signal,
  })
  assert.equal(activated, 1)
  assert.deepEqual(polls, ['1', undefined, undefined, undefined])
  assert.equal(contexts, 1)
  assert.deepEqual(problems, ['Origin unavailable', 'test context', 'Origin unavailable'])
})
