// An editorial projection. It never mutates the selected commit or alters HTML
// attributes. The transfer journal pins the exact result for review and resume.
import Typograf from 'typograf'
import { bindWords } from './typography.mjs'
import { richParts } from './model.mjs'

const rules = [
  'common/punctuation/quote',
  'common/punctuation/apostrophe',
  'ru/dash/main',
  'en-US/dash/main',
  'ru/dash/directSpeech',
  'ru/nbsp/initials',
  'ru/nbsp/dayMonth',
  'ru/nbsp/abbr',
  'ru/nbsp/afterNumberSign',
  'ru/nbsp/year',
  'ru/nbsp/page',
  'ru/nbsp/mln',
  'common/nbsp/dpi',
  'ru/nbsp/m',
  'common/nbsp/afterSectionMark',
  'ru/nbsp/beforeParticle',
]
const engine = (locale) => new Typograf({ locale, disableRule: '*', enableRule: rules })
const ru = engine('ru'),
  en = engine('en-US')
const sensitive =
  /`+[^`\n]+`+|https?:\/\/[^\s"'<>]+|(?:^|(?<=\s))[\w.+-]+@[\w.-]+\.[\w.-]+|&(?:#(?:x[\da-f]+|\d+)|[a-z]\w*);|(?<!\d)[+-]?\d+(?:[.,]\d+)? +[-+×*/] +\d+(?:[.,]\d+)?(?= *=)|\+?\d[ ()-]{1,3}\d{3}[ ()-]{1,3}\d{3}(?:[- ]?\d{2}){2}/giu
const interval =
  /(?<![\p{L}\d._:/–-])(\d{1,4}(?::\d\d)?)[ \u00a0]*(?:--?|[–—])[ \u00a0]*(\d{1,4}(?::\d\d)?)(?![\p{L}\d_:/–-]|\.[\p{L}\d])/gu
const unit =
  /(\d) (?=(?:тыс\.|млрд|млн|лет|год(?:а|у|ов)?|дн(?:я|ей)|мин|час(?:а|ов)?|руб\.?|кг|мг|г|км|мм|см|м[²³]?|л|мл|сек|с|ч|пт|пикселей|шт\.?|[гкмт]?и?б|[kmgt]?i?b|kg|mm|cm|km|px|pt|dpi|ms|°[cfс]|°|₽|€|%)(?![\p{L}\d]))/giu
function bind(value) {
  return bindWords(value)
    .replace(unit, '$1\u00a0')
    .replace(/(?<=\d) (?=\d{3}(?:\D|$))/gu, '\u00a0')
    .replace(/[ \u00a0]—(?=[ \u00a0])/gu, '\u00a0—')
}

// Binding a space is length-preserving. Map it across tag boundaries without
// moving the emphasis or gluing separate headings, lines or paragraphs.
function bindRich(parts) {
  const visual = parts.map((p, i) => (i % 2 ? (['<h3>', '</h3>', '<br>'].includes(p) ? '\n' : '') : p))
  const result = bind(visual.join(''))
  let index = 0
  return parts
    .map((p, i) => {
      const start = index
      index += visual[i].length
      return i % 2 ? p : result.slice(start, index)
    })
    .join('')
}
export function typesetText(value, html = false) {
  if (typeof value !== 'string' || !value || /[\uE000-\uF8FF]/u.test(value)) return value
  const parts = html ? richParts(value).parts : [value]
  const words = parts.filter((p, i) => !(i % 2)).join('')
  const tool = /\p{Script=Cyrillic}/u.test(words) || !/\p{L}/u.test(words) ? ru : en
  const saved = []
  const hide = (match) => '\uE220' + (saved.push(match) - 1) + '\uE221'
  // Protect verbatim snippets in plain text, URLs, numeric expressions and
  // explicit line endings. Language follows the content, not the UI.
  const source = parts
    .map((p, i) => (i % 2 ? p : p.replace(sensitive, hide).replace(interval, '$1–$2')))
    .join('')
  let result = tool.execute(source)
  if (value.includes('\r\n')) result = result.replaceAll('\n', '\r\n')
  if (html) {
    if (result.length > 2400) return value
    const checked = richParts(result)
    if (checked.parts.length !== parts.length || parts.some((p, i) => i % 2 && p !== checked.parts[i]))
      return value
    result = bindRich(checked.parts)
  } else result = bind(result)
  return result.replace(/\uE220(\d+)\uE221/g, (_, idx) => saved[Number(idx)])
}

export function printBlock(block) {
  const next = { ...block }
  for (const name of ['text', 'anchor', 'caption', 'author', 'source', 'title']) {
    if (typeof block[name] === 'string')
      next[name] = typesetText(block[name], name === 'text' && block.format === 'html')
  }
  if (block.type === 'infographic') {
    next.columns = block.columns.map((s) => typesetText(s))
    next.rows = block.rows.map(([label, ...values]) => [typesetText(label), ...values])
  }
  if (block.type === 'socials')
    next.links = block.links.map((link) => (link.text ? { ...link, text: typesetText(link.text) } : link))
  return next
}

export function printDoc(doc) {
  return { ...doc, title: typesetText(doc.title), blocks: doc.blocks.map(printBlock) }
}
const unchanged = (a, b) => a === b || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b))

// Only fields that differ from the author file need a second representation.
// For an untouched block retain the last verified remote spelling. A sync must
// never impose local typography on unrelated changes made in the editor.
export function planTypography(body, enabled, common, targetTitle) {
  const prev = new Map((common?.doc?.blocks || []).map((b) => [b.id, b]))
  const old = new Map((common?.print?.blocks || []).map((b) => [b.id, b]))
  const writes = new Set(
    body.remoteOps.filter((op) => ['append', 'replace'].includes(op.action)).map((op) => op.id),
  )
  const printed = { blocks: [] }
  for (const b of body.desired.blocks) {
    const delta = { id: b.id }
    const fields = writes.has(b.id) ? (enabled ? printBlock(b) : {}) : old.get(b.id) || {}
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'id' || unchanged(b[key], value)) continue
      if (writes.has(b.id) || unchanged(prev.get(b.id)?.[key], b[key])) delta[key] = value
    }
    if (Object.keys(delta).length > 1) printed.blocks.push(delta)
  }
  const title = body.desired.title
  const titleOp = body.remoteOps.find((op) => op.action === 'title')
  const displayTitle =
    targetTitle ??
    (titleOp || body.create
      ? enabled
        ? typesetText(title)
        : title
      : title === common?.doc.title
        ? common?.print?.title
        : null)
  if (displayTitle && displayTitle !== title) printed.title = displayTitle
  if (titleOp) titleOp.title = displayTitle || title
  if (printed.blocks.length || printed.title) body.print = printed
}
export function printVersion(body) {
  const doc = body.desired
  if (!body.print) return doc
  const edits = new Map(body.print.blocks.map((b) => [b.id, b]))
  return {
    ...doc,
    title: body.print.title ?? doc.title,
    blocks: doc.blocks.map((b) => ({ ...b, ...edits.get(b.id) })),
  }
}

export function restoreSpelling(doc, common) {
  if (!common?.print) return doc
  const exact = new Map(common.doc.blocks.map((b) => [b.id, b]))
  const sent = new Map(common.print.blocks.map((b) => [b.id, b]))
  const matches = (a, b) =>
    a === b ||
    (typeof a === 'string' &&
      typeof b === 'string' &&
      a.replaceAll('\u00a0', ' ') === b.replaceAll('\u00a0', ' '))
  return {
    ...doc,
    title: matches(doc.title, common.print.title) ? common.doc.title : doc.title,
    blocks: doc.blocks.map((b) => {
      const text = sent.get(b.id),
        raw = exact.get(b.id)
      if (!text || !raw || b.type !== raw.type) return b
      const next = { ...b }
      for (const [key, value] of Object.entries(text)) {
        if (key === 'id') continue
        if (matches(b[key], value)) next[key] = raw[key]
        // A remote edit to a data point or URL should not rewrite all labels.
        if (!Array.isArray(b[key]) || !Array.isArray(value) || !Array.isArray(raw[key])) continue
        if (key === 'columns')
          next.columns = b.columns.map((s, i) => (matches(s, value[i]) ? raw.columns[i] : s))
        if (key === 'rows')
          next.rows = b.rows.map(([s, ...numbers], i) => [
            matches(s, value[i]?.[0]) ? raw.rows[i][0] : s,
            ...numbers,
          ])
        if (key === 'links')
          next.links = b.links.map((link, i) =>
            link.text && raw.links[i]?.text && matches(link.text, value[i]?.text)
              ? { ...link, text: raw.links[i].text }
              : link,
          )
      }
      return next
    }),
  }
}
