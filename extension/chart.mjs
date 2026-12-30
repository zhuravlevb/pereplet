// Static SVG keeps the browser check and interactive preview on the same
// layout. The table retains exact decimal strings even when labels are short.
import { chartColors } from './post.mjs'

const html = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (cls) el.className = cls
  return el
}
const svg = (tag, attrs, text) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
  if (text !== undefined) el.textContent = text
  return el
}
function table(b, en) {
  const fold = html('details')
  fold.append(html('summary', en ? 'Show data' : 'Данные диаграммы'))
  const container = html('div', undefined, 'chart-data')
  container.tabIndex = 0
  const grid = html('table')
  grid.setAttribute('aria-label', b.text || (en ? 'Chart data' : 'Данные диаграммы'))
  const tr = grid.createTHead().insertRow()
  for (const name of b.columns) tr.append(Object.assign(html('th', name), { scope: 'col' }))
  const body = grid.createTBody()
  for (const [label, ...values] of b.rows) {
    const row = body.insertRow()
    row.append(Object.assign(html('th', label), { scope: 'row' }))
    for (const text of values) row.insertCell().textContent = text
  }
  container.append(grid)
  fold.append(container)
  return fold
}
function series(b, values, colors, en) {
  const width = 800,
    height = 398
  const plot = svg('svg', {
    viewBox: '0 0 ' + width + ' ' + height,
    role: 'img',
    'aria-label': b.text || (en ? 'Chart' : 'Диаграмма'),
    class: 'plot',
  })
  const num = new Intl.NumberFormat(en ? 'en' : 'ru', { maximumSignificantDigits: 4 })
  const floor = Math.min(0, ...values.flat()),
    ceil = Math.max(0, ...values.flat()) || (floor === 0 ? 1 : 0)
  const ticks = Array.from({ length: 5 }, (_, i) => floor + ((ceil - floor) * i) / 4)
  const tickLabel = (n) =>
    num.format(Math.abs(n) > 1e6 || (n !== 0 && Math.abs(n) < 0.001) ? n.toExponential(1) : n)
  const labels = ticks.map((n) =>
    Math.abs(n) > 1e6 || (n !== 0 && Math.abs(n) < 0.001) ? n.toExponential(1) : tickLabel(n),
  )
  const left = 18 + Math.max(...labels.map((s) => s.length)) * 13,
    right = width - 24
  const top = 25,
    bottom = height - 60,
    slot = (right - left) / b.rows.length
  const x = (i) => left + slot * (i + 0.5)
  const y = (v) => bottom - ((v - floor) / (ceil - floor)) * (bottom - top)
  for (const [i, t] of ticks.entries()) {
    plot.append(
      svg('line', { x1: left, x2: right, y1: y(t), y2: y(t), stroke: 'currentColor', opacity: 0.14 }),
      svg('text', { x: left - 12, y: y(t) + 7, 'text-anchor': 'end', fill: 'currentColor' }, labels[i]),
    )
  }
  plot.append(svg('line', { x1: left, x2: right, y1: y(0), y2: y(0), stroke: 'currentColor', opacity: 0.65 }))
  const interval = Math.max(1, Math.ceil(135 / slot))
  for (let i = 0; i < b.rows.length; i += interval) {
    const max = Math.min(16, Math.max(4, Math.floor((slot * interval) / 13)))
    const title = Array.from(b.rows[i][0])
    const short = title.length > max ? title.slice(0, max - 1).join('') + '…' : title.join('')
    const anchor = Math.min(right - 6 * short.length, Math.max(x(i), left + 6 * short.length))
    plot.append(
      svg('text', { x: anchor, y: bottom + 38, 'text-anchor': 'middle', fill: 'currentColor' }, short),
    )
  }
  values.forEach((nums, j) => {
    const color = colors[j % colors.length]
    if (b.chart_type === 'line') {
      const d = nums.map((n, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(n)).join(' ')
      plot.append(
        svg('path', { d, fill: 'none', stroke: color, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
      )
    }
    const size = (0.72 * slot) / values.length
    nums.forEach((n, i) => {
      if (b.chart_type === 'line' && nums.length > 120) return
      const mark =
        b.chart_type === 'bar'
          ? svg('rect', {
              x: x(i) - 0.36 * slot + size * j,
              y: Math.min(y(n), y(0)),
              width: size * 0.95,
              height: Math.abs(y(n) - y(0)),
              fill: color,
            })
          : svg('circle', { cx: x(i), cy: y(n), r: Math.max(2, Math.min(7, slot / 4)), fill: color })
      mark.append(svg('title', {}, [b.rows[i][0], b.columns[j + 1], b.rows[i][j + 1]].join(' · ')))
      plot.append(mark)
    })
  })
  return plot
}
function radial(b, nums, colors, en) {
  const plot = svg('svg', {
    viewBox: '0 0 400 400',
    class: 'plot ring',
    role: 'img',
    'aria-label': b.text || (en ? 'Distribution' : 'Распределение'),
  })
  const total = nums.reduce((n, x) => n + x, 0)
  const ring = b.chart_type === 'donut',
    radius = ring ? 147 : 96,
    stroke = ring ? 90 : 192,
    full = 2 * Math.PI * radius
  let offset = 0
  nums.forEach((n, i) => {
    const length = (n / total) * full
    const arc = svg('circle', {
      cx: 200,
      cy: 200,
      r: radius,
      fill: 'none',
      stroke: colors[i % colors.length],
      'stroke-width': stroke,
      'stroke-dasharray': length + ' ' + full,
      'stroke-dashoffset': -offset,
      transform: 'rotate(-90 200 200)',
    })
    arc.append(svg('title', {}, b.rows[i].join(' · ')))
    if (n) plot.append(arc)
    offset += length
  })
  return plot
}
export function chart(b, en) {
  const section = html('figure', undefined, 'diagram')
  if (b.text) section.append(html('h3', b.text))
  const canvas = html('div', undefined, 'diagram-content ' + (b.legend || 'bottom'))
  const legend = html('ul', undefined, 'legend')
  const colors = b.colors || chartColors
  if (!colors.length || !colors.every((c) => /^#[\da-f]{6}$/i.test(c))) throw Error('chart')
  const round = ['pie', 'donut'].includes(b.chart_type)
  const values = b.columns.slice(1).map((_, i) => b.rows.map((row) => Number(row[i + 1].replace(',', '.'))))
  if (values.flat().some((n) => !Number.isFinite(n))) throw Error('chart')
  const labels = round ? b.rows.map((row) => row[0]) : b.columns.slice(1)
  labels.forEach((label, i) => {
    const item = html('li')
    const dot = html('i')
    dot.style.backgroundColor = colors[i % colors.length]
    item.append(dot, html('span', label))
    if (round) item.append(html('b', b.rows[i][1]))
    legend.append(item)
  })
  canvas.append(round ? radial(b, values[0], colors, en) : series(b, values, colors, en), legend)
  section.append(canvas, table(b, en))
  return section
}
