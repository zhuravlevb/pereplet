// Public, reversible fields of a post. File IDs and project metadata are separate.
import { check, layouts, normalize } from './model.mjs'

const ink = { heading: '#151515', medium: '#000000', quote: '#000000', link: '#000000' }
export const imagePost = (type) => ['image', 'pair', 'slider', 'dual_greeting'].includes(type)
export const chartColors = ['#1B3D9C', '#666666', '#909090']
export const chartNames = {
  line: 'Линейная',
  bar: 'Столбчатая',
  pie: 'Круговая',
  donut: 'Кольцевая',
  scatter: 'Точечная',
}
export const defaultColor = (type) => ink[type] || (type === 'dual_greeting' ? 'black' : 'white')
export function detailsOf(b) {
  const { id, media, type, text, anchor, caption, color, format, files, ...rest } = b
  if (type === 'quote') rest.marks ??= 'type3'
  if (type === 'dual_greeting') rest.layout ??= 'wide'
  if (type === 'infographic') {
    rest.colors ??= chartColors
    rest.legend ??= 'bottom'
  }
  return rest
}
export function ordered(item) {
  if (Array.isArray(item)) return item.map(ordered)
  if (item && typeof item === 'object')
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((k) => [k, ordered(item[k])]),
    )
  return item
}
export function nativeBlock(b, ids, files = {}) {
  const { id, media, ...input } = b
  normalize({ version: 1, title: 'Pereplet', blocks: [input] })
  check(Array.isArray(ids) && ids.length === (b.files?.length || 0), 'missingMedia')
  const details = detailsOf(b)
  const plan = {
    style: layouts[b.type].style,
    format: b.format || 'plain',
    text: b.text || '',
    anchor: b.anchor || '',
    caption: b.caption || '',
    color: b.color || defaultColor(b.type),
    ids,
    ...(Object.keys(details).length ? { details } : {}),
  }
  if (['audio', 'model'].includes(b.type) && ids.length) {
    plan.names = b.files
    plan.sizes = ids.map((id) => files[id]?.size || 0)
  }
  if ((b.type === 'model' || imagePost(b.type)) && b.media) plan.digests = b.media
  return plan
}
export function readFields(row, id) {
  const type = Object.keys(layouts).find((k) => layouts[k].style === row.style)
  check(type && !row.unsupported, 'unsupported')
  const b = { id, type }
  if (row.anchor) b.anchor = row.anchor
  if (row.text) b.text = row.text
  if (row.caption) b.caption = row.caption
  if (type === 'text' && /[<>]/.test(row.text)) {
    b.format = 'html'
    b.text = b.text.replace(/<br\s*\/?>/gi, '<br>').replace(/&nbsp;/gi, '\u00a0')
  }
  if (ink[type]) b.color = row.color || defaultColor(type)
  for (const [key, value] of Object.entries(row.details || {})) {
    check(
      [
        'author',
        'marks',
        'source',
        'url',
        'project_ids',
        'chart_type',
        'columns',
        'rows',
        'colors',
        'legend',
        'card_ids',
        'layout',
        'questionnaire_id',
        'links',
      ].includes(key),
      'unsupported',
    )
    b[key] = value
  }
  return b
}
