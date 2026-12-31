// Leave the source visible so a paste or a hand edit has the same meaning as
// an edit made with the toolbar. Insert only fixed, validated markup.
import { html, t, ib, btn, nothing } from './ui.mjs'
import { blockLabel } from './i18n.mjs'
import { safeLink } from './model.mjs'
import { highlightEdit } from './form-values.mjs'

const field = (event) => event.currentTarget.form.elements.text
const tooLong = () =>
  t(
    'Вместе с разметкой текст должен занимать до 2400 знаков.',
    'Keep the text and markup within 2,400 characters.',
  )
function report(input, message) {
  input.setCustomValidity(message)
  input.reportValidity()
  input.setCustomValidity('')
}
function wrap(input, startTag, endTag, label = '') {
  const { selectionStart: from, selectionEnd: to, value } = input
  const inside = value.slice(from, to) || label
  const remove =
    from >= startTag.length &&
    value.slice(from - startTag.length, from) === startTag &&
    value.slice(to, to + endTag.length) === endTag &&
    from !== to
  if (remove) {
    input.setRangeText(inside, from - startTag.length, to + endTag.length, 'select')
  } else {
    const replacement = startTag + inside + endTag
    if (value.length + from - to + replacement.length > input.maxLength) {
      report(input, tooLong())
      return false
    }
    input.setRangeText(replacement, from, to)
    const start = from + startTag.length
    input.setSelectionRange(start, start + inside.length)
  }
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.focus()
  return true
}
function highlight(e) {
  const input = field(e)
  const hex = input.form.querySelector('.highlight-hex')
  const color = '#' + hex.value.trim().replace(/^#/, '').toUpperCase()
  let edit
  try {
    edit = highlightEdit(input.value, input.selectionStart, input.selectionEnd, color)
  } catch (error) {
    if (error.message === 'color')
      return report(hex, t('Введите цвет в формате #RRGGBB.', 'Enter a color as #RRGGBB.'))
    return report(
      input,
      error.message === 'length'
        ? tooLong()
        : t('Выделите фразу, не захватывая теги разметки.', 'Select a phrase without including markup tags.'),
    )
  }
  hex.value = color
  input.setRangeText(edit.replacement, edit.from, edit.to)
  input.setSelectionRange(edit.anchor, edit.focus)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.focus()
}
function highlighter() {
  const label = t('Цвет выделения', 'Highlight color')
  return html`<div class="row highlighter">
    ${ib('highlighter', t('Выделить цветом', 'Highlight'), highlight)}
    <input type="color" value="#eadf00" aria-label=${label} title=${label} @input=${(e) => {
      e.target.form.querySelector('.highlight-hex').value = e.target.value.toUpperCase()
    }}>
    <input class="highlight-hex" type="text" aria-label=${label + ' (HEX)'} value="#EADF00" maxlength="7" spellcheck="false"
      autocomplete="off" @input=${(e) => {
        const hex = e.target.value.trim()
        if (/^#?[a-f\d]{6}$/i.test(hex))
          e.target.form.querySelector('.highlighter [type=color]').value = '#' + hex.replace(/^#/, '')
      }}
      @keydown=${(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          highlight(e)
        }
      }}>
  </div>`
}
function showLink(e) {
  const box = e.currentTarget.form.querySelector('.inline-link')
  box.hidden = !box.hidden
  const url = box.querySelector('input')
  url.disabled = box.hidden
  if (box.hidden) field(e).focus()
  else url.focus()
}
function putLink(e) {
  const url = e.currentTarget.form.querySelector('.inline-link input')
  const href = url.value.trim()
  if (!safeLink(href)) {
    url.setCustomValidity(
      t('Введите ссылку HTTPS без логина и пароля.', 'Enter an HTTPS link without a username or password.'),
    )
    url.reportValidity()
    return
  }
  if (
    wrap(
      field(e),
      `<a href="${href}" target="_blank" rel="noopener noreferrer">`,
      '</a>',
      t('Ссылка', 'Link'),
    )
  ) {
    url.value = ''
    showLink(e)
  }
}
function controls() {
  const action = (name, label, open, close) => ib(name, label, (e) => wrap(field(e), open, close))
  return html`<div class="row text-tools" role="group" aria-label=${t('Формат текста', 'Text formatting')}>
    ${action('bold', t('Жирный', 'Bold'), '<span style="font-weight: 800">', '</span>')}
    ${action('italic', t('Курсив', 'Italic'), '<em>', '</em>')}
    ${highlighter()}
    ${action('heading-3', t('Подзаголовок', 'Subheading'), '<h3>', '</h3>')}
    ${ib('link-2', t('Добавить ссылку', 'Add link'), showLink)}
  </div>
  <div class="row inline-link" hidden>
    <input type="url" disabled required aria-label=${t('Адрес ссылки', 'Link address')} placeholder="https://"
      @input=${(e) => e.target.setCustomValidity('')}
      @keydown=${(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          putLink(e)
        }
      }}>
    ${btn(null, t('Вставить', 'Insert'), putLink, 'small')}
  </div>`
}
export function textField(type, text = '') {
  const rich = type === 'text'
  return html`<div class="field text-entry">
    <label for="block-text">${blockLabel(type)}</label>
    ${rich ? controls() : nothing}
    <textarea id="block-text" name="text" maxlength=${rich ? 2400 : 800} .value=${text} required autofocus
      @keydown=${(e) => {
        if (!rich || (!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey) return
        const action = { KeyB: 0, KeyI: 1, KeyK: 4 }[e.code]
        if (action !== undefined) {
          e.preventDefault()
          e.target.form.querySelectorAll('.text-tools button')[action].click()
        }
      }}></textarea>
    ${rich ? html`<small>${t('Выделите фразу и выберите формат. Можно вставить текст с HTML.', 'Select text to format it, or paste text with HTML.')}</small>` : nothing}
  </div>`
}
