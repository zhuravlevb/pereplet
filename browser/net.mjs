// No forwarding of profile cookies, submitted forms, authorization or browser headers.
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'

const internal = 'host.docker.internal'
const prohibited = ['hsedesign.ru', 'mediiia.ru', 'localhost', 'local', 'internal']
const ports = new Set(['0', '22', '2375', '2376', '8765', '8790', '9222'])
const MB = 1024 * 1024

export function approvedURL(value, origin) {
  const u = new URL(value)
  const host = u.hostname
  const local = host === internal
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    !host ||
    u.username ||
    u.password ||
    !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(host) ||
    host.includes('..') ||
    /[\x00-\x20\\]/.test(value) ||
    ports.has(u.port) ||
    /(?:^|\.)(?:\d+|0x[a-f0-9]+)$/.test(host) ||
    !/^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(value) ||
    (local ? +u.port < 1024 : prohibited.some((x) => host === x || host.endsWith('.' + x))) ||
    (origin && u.origin !== origin)
  )
    throw Error('Address not permitted')
  return u
}

export function isPublic(value) {
  const address = ipaddr.parse(value)
  return (
    address.range() === 'unicast' && (address.kind() === 'ipv4' || address.match(ipaddr.parse('2000::'), 3))
  )
}

async function resolve(u, local) {
  if (u.hostname === internal && local) return '127.0.0.1'
  const records = await lookup(u.hostname, { all: true })
  if (!records.length || (u.hostname !== internal && records.some((a) => !isPublic(a.address)))) {
    throw Error('Private address')
  }
  return (records.find((x) => x.family === 4) || records[0]).address
}

async function read(u, local) {
  const address = await resolve(u, local)
  const web = u.protocol === 'https:' ? https : http
  return new Promise((ok, fail) => {
    const req = web.get(
      {
        host: address,
        servername: u.hostname,
        port: u.port || undefined,
        path: u.pathname + u.search,
        agent: false,
        signal: AbortSignal.timeout(9000),
        headers: { Host: u.host, 'Accept-Encoding': 'identity' },
      },
      (res) => {
        const pieces = []
        let length = 0
        res.on('error', fail)
        res.on('data', (chunk) => {
          length += chunk.length
          if (length > 10 * MB) res.destroy(Error('Large response'))
          else pieces.push(chunk)
        })
        res.on('end', () => {
          // A redirect must never become an uninspected request from Chrome.
          if (res.statusCode >= 300 || res.statusCode < 200) return fail(Error('Use the final page URL'))
          ok({
            status: res.statusCode,
            headers: { 'content-type': res.headers['content-type'] || 'application/octet-stream' },
            body: Buffer.concat(pieces),
          })
        })
      },
    )
    req.on('error', fail)
  })
}

export async function restrict(context, origin, local) {
  let remaining = 64 * MB,
    requests = 0,
    pending = 0
  await context.routeWebSocket('**/*', (ws) => ws.close())
  await context.route('**/*', async (route) => {
    const req = route.request()
    if (
      origin &&
      req.method() === 'GET' &&
      ++requests <= 180 &&
      remaining > 0 &&
      pending < 10 &&
      !['eventsource', 'websocket'].includes(req.resourceType())
    ) {
      pending++
      try {
        const response = await read(approvedURL(req.url(), origin), local)
        remaining -= response.body.length
        if (remaining >= 0) return await route.fulfill(response)
      } catch {
        // Requests outside the selected site fail closed. No URL logging.
      } finally {
        pending--
      }
    }
    await route.abort().catch(() => {})
  })
}
