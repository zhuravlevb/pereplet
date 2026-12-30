// The sync review must distinguish posts with identical text but different
// quote marks, links, media, table cells or references.
import { t, blockLabel } from './i18n.mjs'
import { chartNames, detailsOf } from './post.mjs'
import { imageFile } from './contracts.mjs'

export function quoteNames() {
  return {
    type1: t('Лапки “ ”', 'Curly “ ”'),
    type2: t('Ёлочки « »', 'Guillemets « »'),
    type3: t('Без кавычек', 'None'),
  }
}
export function chartLabels() {
  const en = { line: 'Line', bar: 'Bar', pie: 'Pie', donut: 'Doughnut', scatter: 'Scatter' }
  return Object.fromEntries(Object.entries(chartNames).map(([key, title]) => [key, t(title, en[key])]))
}
function chartDifferences(a, b) {
  const settings = detailsOf(a)
  const position = {
    top: t('сверху', 'top'),
    bottom: t('снизу', 'bottom'),
    left: t('слева', 'left'),
    right: t('справа', 'right'),
  }
  return [
    chartLabels()[a.chart_type],
    t('Легенда ', 'Legend ') + position[settings.legend],
    settings.colors.join(' '),
    a.columns.join(' · '),
    ...a.rows.flatMap((row, i) =>
      JSON.stringify(row) === JSON.stringify(b?.rows?.[i]) ? [] : [i + 1 + '. ' + row.join(' · ')],
    ),
  ]
}
export function describeBlock(value, peer) {
  const { type, marks } = value
  return [
    blockLabel(type),
    value.anchor,
    value.text,
    value.author,
    type === 'quote' && quoteNames()[marks || 'type3'],
    value.source,
    value.caption,
    value.url,
    value.color,
    type === 'dual_greeting' &&
      (value.layout === 'compact' ? t('Компактное', 'Compact') : t('На всю ширину', 'Full width')),
    value.project_ids?.join(', '),
    value.questionnaire_id,
    value.card_ids?.join(', '),
    ...(value.links || []).map((link) => [link.network, link.text, link.url].filter(Boolean).join(' · ')),
    ...(value.files || []).map((name, index) => {
      const hash = value.media?.[index]
      return !imageFile(name) && hash && hash !== peer?.media?.[index]
        ? name + ' · ' + hash.slice(0, 12)
        : name
    }),
    ...(type === 'infographic' ? chartDifferences(value, peer) : []),
  ]
    .filter(Boolean)
    .join('\n')
}
