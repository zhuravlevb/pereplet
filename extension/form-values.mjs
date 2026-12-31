// UI inputs accept the common values an author gets from the share menu.
// Only the canonical URL or ID enters the project. HTML is never mounted.
import { imageFile, assetLimit } from './contracts.mjs'
import { richParts } from './model.mjs'

// The interchange format forbids nested spans. Split an existing highlight
// at the selection boundaries so recolouring a word preserves its neighbours.
export function highlightEdit(value, from, to, color) {
  if (!/^#[a-f\d]{6}$/i.test(color)) throw Error('color')
  const phrase = value.slice(from, to)
  if (!phrase.trim()) throw Error('selection')
  const close = '</span>'
  const before = value.slice(0, from)
  const start = before.lastIndexOf('<span ')
  const open =
    start < 0
      ? null
      : /^<span style=" *background(?:-color)? *: *(#[a-f\d]{6}) *;? *">/i.exec(before.slice(start))
  const end = value.indexOf(close, from)
  let left = ''
  let right = ''
  let apply = true
  if (open && start > before.lastIndexOf(close) && end >= to) {
    apply = open[1].toUpperCase() !== color.toUpperCase()
    if (start + open[0].length === from) from = start
    else left = close
    if (end === to) to += close.length
    else right = open[0]
  }
  if (apply) {
    left += `<span style="background: ${color.toUpperCase()}">`
    right = close + right
  }
  const replacement = left + phrase + right
  const result = value.slice(0, from) + replacement + value.slice(to)
  if (result.length > 2400) throw Error('length')
  richParts(result)
  const anchor = from + left.length
  return { from, to, replacement, anchor, focus: anchor + phrase.length }
}

export function embedURL(value) {
  let link = value.trim()
  if (/^<iframe\s/i.test(link)) {
    const source =
      /^<iframe\s+[^<>]*?\bsrc\s*=\s*(["'])(https:\/\/[^<>"'\s]+)\1[^<>]*>(?:\s*<\/iframe>)?$/i.exec(link)
    if (!source || /\s(?:srcdoc|data-src)\s*=/i.test(link)) throw Error('playerLink')
    link = source[2].replace(/&amp;/gi, '&')
  }
  return link
    .replace(
      /^https:\/\/(?:www\.)?rutube\.ru\/video\/([\w-]+)\/?(?:\?.*)?$/i,
      'https://rutube.ru/play/embed/$1/',
    )
    .replace(
      /^https:\/\/(?:www\.)?youtube\.com\/embed\/([\w-]+)(?:\?.*)?$/i,
      'https://www.youtube.com/watch?v=$1',
    )
}
export function identifiers(value, projects = false) {
  return value
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((token) => {
      if (!projects || !token.includes('/')) return token
      const id =
        /^https:\/\/hsedesign\.ru\/(?:project|edit)\/(?:[^/?#]+-)?([a-f0-9]{32})\/?(?:[?#].*)?$/i.exec(token)
      if (!id) throw Error('projectLink')
      return id[1]
    })
}
// Accept paste from spreadsheets and delimited text. Quotes escape literal
// tabs, commas and newlines. Refuse a partial paste rather than lose columns.
export function readTable(raw) {
  if (typeof raw !== 'string' || raw.length > 1024 * 1024) throw Error('tableShape')
  const s = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n+$/, '')
  const header = s.split('\n', 1)[0]
  const delimiter = header.includes('\t') ? '\t' : header.includes(';') ? ';' : ','
  const table = [],
    row = []
  let field = '',
    quoted = false,
    closed = false
  for (let i = 0; i <= s.length; i++) {
    const c = i === s.length ? '\n' : s[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (s[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (c === delimiter || c === '\n') {
      row.push(field.trim())
      if (row.length > 24) throw Error('tableShape')
      field = ''
      closed = false
      if (c === '\n') {
        if (table.length > 1000 || (table.length && row.length !== table[0].length)) throw Error('tableShape')
        table.push(row.splice(0))
      }
    } else if (c === '"' && !field && !closed) quoted = true
    else if (closed && !/\s/.test(c)) throw Error('tableShape')
    else field += c
  }
  if (quoted || table.length < 3 || table[0].length < 2) throw Error('tableShape')
  return table
}
export function mediaRules(type, poster = false) {
  const shape = {
    image: ['.png,.jpg,.jpeg,.gif', 1, 1],
    pair: ['.png,.jpg,.jpeg,.gif', 2, 2],
    slider: ['.png,.jpg,.jpeg,.gif', 2, 15],
    audio: ['.mp3,.wav', 1, 30],
    model: poster ? ['.jpg,.jpeg,.png', 0, 1] : ['.glb,.fbx', 1, 1],
    dual_greeting: ['.png,.jpg,.jpeg,.gif', 0, 1],
  }[type]
  if (!shape) throw Error('unknown')
  const [accept, min, max] = shape
  return { accept, min, max }
}
export function validatePick(type, files, poster = false) {
  const { accept, max } = mediaRules(type, poster)
  if (files.length > max) throw Error('fileCount')
  for (const file of files) {
    const name = file.name.normalize('NFC')
    const suffix = name.slice(name.lastIndexOf('.')).toLowerCase()
    if (!accept.split(',').includes(suffix)) throw Error('wrongFormat')
    if (!file.size || file.size > (poster ? 10 * 1024 * 1024 : assetLimit(name)))
      throw Error(poster ? 'posterSize' : imageFile(name) ? 'imageSize' : 'binarySize')
  }
}
export function allocateMedia(entries, existing) {
  const fold = (name) => name.normalize('NFC').toLowerCase()
  const owned = new Map(existing.map((a) => [fold(a.name), a]))
  const used = new Set([...owned.keys(), ...entries.map((e) => fold(e.name))])
  const keep = new Set(entries.filter((row) => !row.file).map((row) => fold(row.name)))
  const assets = new Map(),
    claimed = new Set()
  const files = entries.map(({ file, name, original }) => {
    if (!file) return name
    const key = fold(name),
      old = owned.get(key)
    // Keep a private slot when replacing an unshared file in place. Never
    // change the original of another block (or the project's cover).
    if (
      (old && (old.uses !== 1 || old.is_cover || original !== name || old.name !== name)) ||
      keep.has(key) ||
      claimed.has(key)
    ) {
      const dot = name.lastIndexOf('.'),
        stem = name.slice(0, dot),
        ext = name.slice(dot)
      for (let n = 2; used.has(fold(name)); n++) name = stem + '-' + n + ext
    }
    claimed.add(fold(name))
    used.add(fold(name))
    assets.set(name, file)
    return name
  })
  return { files, assets }
}
