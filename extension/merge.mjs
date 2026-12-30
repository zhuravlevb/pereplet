// Compare project content. Local block IDs match remote post IDs via the last
// verified common base. Never infer identity from array position or the text.
import { normalize, layouts, check, measure } from './model.mjs'

export function plainBlock({ media, ...block }) {
  return block
}
export function legacy(doc) {
  const clean = { title: doc.title, version: 1, blocks: doc.blocks.map(({ id, media, ...block }) => block) }
  normalize(clean)
  return clean
}
export function onDisk(doc) {
  const hashes = new Map(doc.validation.assets.map((a) => [a.name, a.copy]))
  const blocks = doc.blocks.map((b) => ({
    ...b,
    ...(b.files ? { media: b.files.map((name) => hashes.get(name)) } : {}),
  }))
  const result = { title: doc.meta.title, blocks }
  check(doc.validation.valid, 'invalid')
  legacy(result)
  return result
}
function canonical(s, html = false) {
  const value = String(s ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim()
  return html
    ? value
        .replace(/<br\s*\/?>/gi, '<br>')
        .replace(/<(\/?)strong>/gi, '<$1b>')
        .replace(/<(\/?)i>/gi, '<$1em>')
        .replace(/&nbsp;/gi, ' ')
    : value
}
function key(block) {
  if (!block) return null
  const b = block
  return JSON.stringify([
    b.type,
    b.format || 'plain',
    canonical(b.text, b.format === 'html'),
    canonical(b.anchor),
    canonical(b.caption),
    (b.color || (b.type === 'heading' ? '#151515' : '')).toLowerCase(),
    b.media || b.files || [],
  ])
}
const equal = (a, b) => key(a) === key(b)
export function sameDoc(a, b) {
  return (
    a.title === b.title &&
    a.blocks.length === b.blocks.length &&
    a.blocks.every((v, i) => v.id === b.blocks[i].id && equal(v, b.blocks[i]))
  )
}
export function nativeBlock(b, ids) {
  normalize({ version: 1, title: 'Pereplet', blocks: [(({ id, ...rest }) => rest)(plainBlock(b))] })
  return {
    style: layouts[b.type].style,
    format: b.format || 'plain',
    text: b.text || '',
    anchor: b.anchor || '',
    caption: b.caption || '',
    color: b.color || (b.type === 'heading' ? '#151515' : 'white'),
    ids,
  }
}
export function rowMatches(row, b, ids) {
  if (!row) return false
  const planned = nativeBlock(b, ids)
  const html = planned.format === 'html'
  return (
    planned.style === row.style &&
    canonical(planned.text, html) === canonical(row.text, html) &&
    canonical(planned.caption) === canonical(row.caption) &&
    canonical(planned.anchor) === canonical(row.anchor) &&
    (b.type !== 'heading' || row.color.toLowerCase() === planned.color.toLowerCase()) &&
    JSON.stringify(ids) === JSON.stringify(row.attachments)
  )
}
export function from64(value) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
}
export function as64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}
export async function hash(bytes) {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), (v) => v.toString(16).padStart(2, '0')).join('')
}
export async function readRemote(snapshot, common, editor) {
  const ids = new Map(Object.entries(common?.ids || {}).map(([k, v]) => [v, k]))
  check(ids.size === Object.keys(common?.ids || {}).length, 'ambiguous')
  const files = new Map(Object.entries(common?.files || {}))
  const mapping = new Map(),
    assets = new Map(),
    blocks = [],
    skipped = []
  for (const [index, row] of snapshot.blocks.entries()) {
    try {
      check(row.remoteId && !mapping.has(row.remoteId), 'ambiguous')
      const id =
        ids.get(row.remoteId) || 'r-' + (await hash(new TextEncoder().encode(row.remoteId))).slice(0, 20)
      const type = Object.keys(layouts).find((k) => layouts[k].style === row.style)
      check(type, 'unsupported')
      const block = { id, type }
      if (row.anchor) block.anchor = row.anchor
      if (type === 'text' || type === 'heading') {
        check(!row.attachments.length && !row.caption, 'unsupported')
        block.text = row.text
        if (type === 'text' && /[<>]/.test(row.text)) {
          block.format = 'html'
          block.text = block.text.replace(/<br\s*\/?>/gi, '<br>').replace(/&nbsp;/gi, '\u00a0')
        }
        if (type === 'heading') block.color = row.color
      } else {
        check(!row.text, 'unsupported')
        if (row.caption) block.caption = row.caption
        block.files = []
        block.media = []
        for (const fileId of row.attachments) {
          check(fileId, 'missingMedia')
          if (!files.has(fileId)) {
            const file = await editor.send({ op: 'media', fileId, stamp: snapshot.stamp })
            const bytes = from64(file.base64)
            const suffix = { 'image/png': 'png', 'image/gif': 'gif', 'image/jpeg': 'jpg' }[file.mime]
            const signature = await hash(bytes)
            const name = 'hse-' + signature.slice(0, 16) + '.' + suffix
            measure(name, bytes)
            files.set(fileId, { name, hash: signature, download: true })
          }
          const info = files.get(fileId)
          block.files.push(info.name)
          block.media.push(info.hash)
          assets.set(fileId, info)
        }
      }
      legacy({ title: 'Pereplet', blocks: [block] })
      check(!mapping.has(id), 'ambiguous')
      mapping.set(id, row.remoteId)
      blocks.push(block)
    } catch (error) {
      skipped.push({ index, style: row.style, reason: error.message })
    }
  }
  check(new Set(mapping.values()).size === mapping.size, 'ambiguous')
  const doc = { title: snapshot.title, blocks }
  return { doc, ids: Object.fromEntries(mapping), files: Object.fromEntries(assets), skipped }
}

export function differences(before, after) {
  const result = [],
    order = before.blocks.map((b) => b.id)
  const current = new Map(before.blocks.map((b) => [b.id, b]))
  const desired = new Map(after.blocks.map((b) => [b.id, b]))
  if (before.title !== after.title) result.push({ action: 'title', title: after.title })
  for (const b of after.blocks) {
    if (!current.has(b.id)) {
      result.push({ action: 'append', id: b.id })
      order.push(b.id)
    } else if (!equal(current.get(b.id), b)) result.push({ action: 'replace', id: b.id })
  }
  for (const id of current.keys()) {
    if (!desired.has(id)) {
      result.push({ action: 'remove', id })
      order.splice(order.indexOf(id), 1)
    }
  }
  for (const [to, b] of after.blocks.entries()) {
    const at = order.indexOf(b.id)
    if (at !== to) {
      result.push({ action: 'move', id: b.id, to })
      order.splice(to, 0, ...order.splice(at, 1))
    }
  }
  return result
}

export function merge(base, local, remote, choices = {}) {
  const conflicts = []
  function pick(id, kind, a, b) {
    const value = Object.hasOwn(choices, id) ? choices[id] : null
    conflicts.push({ key: id, kind, local: a ?? null, remote: b ?? null, choice: value })
    return value === 'remote' ? b : a
  }
  function reconcile(id, kind, original, a, b, match) {
    if (match(a, b)) return a
    if (match(a, original)) return b
    if (match(b, original)) return a
    return pick(id, kind, a, b)
  }
  const title = reconcile('title', 'title', base.title, local.title, remote.title, (a, b) => a === b)
  const all = [base, local, remote].map((doc) => new Map(doc.blocks.map((b) => [b.id, b])))
  for (const [i, doc] of [base, local, remote].entries())
    check(all[i].size === doc.blocks.length, 'ambiguous')
  const [original, left, right] = all
  const result = new Map()
  for (const id of new Set(all.flatMap((set) => Array.from(set.keys())))) {
    const a = left.get(id),
      b = right.get(id)
    const block = reconcile('block-' + id, !a || !b ? 'delete' : 'block', original.get(id), a, b, equal)
    if (block) result.set(id, block)
  }
  // Order the shared survivors first. Insert each side's new runs after its
  // nearest surviving predecessor, preserving order within each run.
  const surviving = (map) => [...map.keys()].filter((id) => result.has(id) && all.every((s) => s.has(id)))
  const order = reconcile(
    'order',
    'order',
    ...all.map(surviving),
    (a, b) => JSON.stringify(a) === JSON.stringify(b),
  ).slice()
  for (const map of [left, right, original]) {
    let pos = 0
    for (const id of map.keys()) {
      if (!result.has(id)) continue
      const found = order.indexOf(id)
      if (found !== -1) pos = found + 1
      else order.splice(pos++, 0, id)
    }
  }
  const desired = { title, blocks: order.map((id) => result.get(id)) }
  const localOps = differences(local, desired),
    remoteOps = differences(remote, desired)
  return {
    conflicts,
    desired,
    localOps,
    remoteOps,
    ready: conflicts.every((c) => ['local', 'remote'].includes(c.choice)),
  }
}
