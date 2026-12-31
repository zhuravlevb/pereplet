import { html, t, s, nothing, l, dialog, btn } from './ui.mjs'
import { printDoc } from './typesetter.mjs'
import { api } from './api.mjs'
import { richParts } from './model.mjs'

export const typographyLabel = () => t('Типограф', 'Typesetter')
export function typographyChoice(value, toggle) {
  return html`<label class="type-choice">
    <input type="checkbox" .checked=${value} @change=${(e) => toggle(e.target.checked)}>
    <span>${t('Расставить кавычки, тире и неразрывные пробелы', 'Format quotation marks, dashes and nonbreaking spaces')}</span>
  </label>`
}
const ink = (value) => value.split('\u00a0').map((part, i) => html`${i ? html`<u> </u>` : nothing}${part}`)
const fieldName = (key) =>
  ({
    text: t('текст', 'text'),
    anchor: t('пункт меню', 'menu label'),
    caption: t('подпись', 'caption'),
    author: t('автор', 'author'),
    source: t('источник', 'source'),
    columns: t('столбец', 'column'),
    rows: t('строка', 'row'),
    links: t('ссылка', 'link'),
  })[key] || l('title')
function changes(doc, printed) {
  const output = []
  function add(label, before, after) {
    if (typeof after !== 'string' || after === before) return
    output.push(html`<li>
      <small>${label}</small>
      <div class="muted" data-verbatim>${ink(before)}</div>
      <div data-verbatim>${ink(after)}</div>
    </li>`)
  }
  add(l('title'), doc.title, printed.title)
  doc.blocks.forEach((b, i) => {
    for (const key of Object.keys(b)) {
      const label = i + 1 + '. ' + fieldName(key)
      if (['rows', 'columns', 'links'].includes(key)) {
        const words = (item) => (key === 'rows' ? item[0] : key === 'links' ? item.text : item)
        b[key].forEach((item, j) => add(label + ' ' + (j + 1), words(item), words(printed.blocks[i][key][j])))
        continue
      }
      const visible = (text) => (key === 'text' && b.format === 'html' ? richParts(text).plain : text)
      add(label, visible(b[key]), visible(printed.blocks[i][key]))
    }
  })
  return output
}
export function typographyDiff(before, after, fold = false) {
  const items = changes(before, after)
  if (!items.length) return nothing
  const body = html`<small>${t('Исходная строка сверху. Неразрывные пробелы подчёркнуты.', 'Original text on top. Nonbreaking spaces are underlined.')}</small>
    <ul class="type-changes">${items}</ul>`
  return fold
    ? html`<details><summary>${typographyLabel()} (${items.length})</summary>${body}</details>`
    : body
}

export function reviewTypography(open, save) {
  const doc = s.doc
  if (doc.changed.length) return save(doc)
  const raw = { title: doc.meta.title, blocks: doc.blocks }
  const typed = printDoc(raw)
  const diff = typographyDiff(raw, typed)
  dialog(
    typographyLabel(),
    (draw, close) => html`
      <p>${t('В превью и при переносе правки уже видны. Чтобы они попали в файлы и ZIP, сохраните версию.', 'The preview and transfer use formatted text. Save a version to include these changes in the files and ZIP.')}</p>
      ${diff === nothing ? html`<p>${t('Текст уже набран правильно.', 'No formatting changes needed.')}</p>` : diff}
      ${diff === nothing ? btn(null, l('ok'), close, 'primary') : nothing}
    `,
    diff !== nothing ? l('save') : null,
    async () => {
      const saved = await api.edit(doc, {
        ...typed,
        message: t('Кавычки, тире и неразрывные пробелы', 'Quotation marks, dashes and nonbreaking spaces'),
      })
      await open(doc, 0, saved)
    },
  )
}
