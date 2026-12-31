import { keyed } from 'lit-html/directives/keyed.js'
import { repeat } from 'lit-html/directives/repeat.js'
import { html, t, btn, ib, hint, options, nothing } from './ui.mjs'
import { blockLabel, language } from './i18n.mjs'
import { types, single } from './contracts.mjs'
import { defaultColor } from './post.mjs'
import { textField } from './text-field.mjs'
import { chartField } from './chart-field.mjs'
import { mediaField } from './media-field.mjs'
import { allocateMedia, embedURL, identifiers } from './form-values.mjs'
import { quoteNames } from './compare-fields.mjs'
import { printBlock } from './typesetter.mjs'

const field = (label, name, value, limit, required = false, placeholder = '') => html`<label class="field">
  <span>${label}</span>
  <input name=${name} maxlength=${limit} .value=${value ?? ''} ?required=${required} placeholder=${placeholder} autocomplete="off">
</label>`
const notes = (label, name, value, limit, required = false) => html`<label class="field">
  <span>${label}</span><textarea rows="3" name=${name} maxlength=${limit} .value=${value ?? ''} ?required=${required}></textarea>
</label>`
const color = (type, b) => html`<label class="field block-color">
  <span>${type === 'heading' ? t('Фон заголовка', 'Heading background') : t('Фон блока', 'Block background')}</span>
  <input name="color" type="color" .value=${b.color || defaultColor(type)}>
</label>`
const caption = (b) => notes(t('Подпись', 'Caption'), 'caption', b.caption, 200)
const title = (b) => field(t('Заголовок, по желанию', 'Title, optional'), 'text', b.text, 200)
const url = (b) => field(t('Ссылка', 'Link'), 'url', b.url, 2048, true, 'https://')
const embed = (b) => html`<div class="field">
  ${notes(t('Ссылка или код вставки', 'Link or embed code'), 'url', b.url, 8192, true)}
  <small>${t('Из кода iframe сохранится только адрес проигрывателя.', 'Only the player URL will be saved from an iframe.')}</small>
</div>`

function quoteSettings(b) {
  const marks = b.marks || 'type3'
  // Render the same component as the page. Draft links are not clickable.
  const data = (values) => ({
    doc: {
      blocks: [
        printBlock({
          type: 'quote',
          color: values.color || defaultColor('quote'),
          text: values.text || t('Введите текст цитаты…', 'Enter a quote…'),
          author: values.author || t('Автор', 'Author'),
          source: values.source || '',
          marks: values.marks || marks,
        }),
      ],
    },
    compact: true,
    language: language(),
    images: new Map(),
  })
  const update = (event) => {
    const host = event.currentTarget.querySelector('pereplet-preview')
    host.data = data(Object.fromEntries(new FormData(event.target.form)))
  }
  return html`<div class="quote-settings" @input=${update}>
    <pereplet-preview .data=${data(b)}></pereplet-preview>
    <div class="quote-body">
      <label class="field"><span>${t('Текст цитаты', 'Quote')}</span>
        <textarea name="text" rows="3" minlength="10" maxlength="800" required placeholder=${t('От 10 до 800 знаков', '10 to 800 characters')} autofocus .value=${b.text || ''}></textarea>
      </label>
      ${color('quote', b)}
    </div>
    <div class="quote-grid">
      ${field(t('Имя автора цитаты', 'Author'), 'author', b.author, 59, true)}
      <fieldset class="field">
        <legend>${t('Стиль кавычек', 'Quotation marks')}</legend>
        <div class="row wrap">
          ${Object.entries(quoteNames()).map(
            ([key, label]) => html`<label class="type-choice">
            <input type="radio" name="marks" value=${key} .checked=${marks === key}>${label}
          </label>`,
          )}
        </div>
      </fieldset>
      ${field(t('Подпись или источник, по желанию', 'Source, optional'), 'source', b.source, 90)}
      ${field(t('Ссылка на источник, по желанию', 'Source link, optional'), 'url', b.url, 1000, false, 'https://')}
    </div>
  </div>`
}

function socialField(b) {
  const networks = [
    ['telegram', 'Telegram'],
    ['vk', t('ВКонтакте', 'VK')],
    ['max', 'MAX'],
    ['youtube', 'YouTube'],
    ['tiktok', 'TikTok'],
    ['pinterest', 'Pinterest'],
    ['other', t('Другая ссылка', 'Other link')],
  ]
  const links = b.links?.map((item) => ({ ...item })) || [{ network: 'telegram' }]
  function view(draw) {
    return html`<div class="stack">
      ${title(b)}
      ${repeat(
        links,
        (x) => x,
        (link, i) => html`<div class="social-row">
        <div class="row">
          ${options(
            networks,
            link.network,
            (v) => {
              link.network = v
            },
            t('Соцсеть ', 'Network ') + (i + 1),
            'wide',
          )}
          ${ib(
            'x',
            t('Убрать ссылку ', 'Remove link ') + (i + 1),
            () => {
              links.splice(i, 1)
              draw()
            },
            '',
            links.length === 1,
          )}
        </div>
        ${field(t('Адрес', 'URL'), 'linkUrl', link.url, 2048, true, 'https://')}
        ${field(t('Подпись, по желанию', 'Label, optional'), 'linkText', link.text, 120)}
      </div>`,
      )}
      ${btn(
        'plus',
        t('Добавить ссылку', 'Add link'),
        () => {
          links.push({ network: 'other' })
          draw()
        },
        'flat',
        links.length >= 30,
      )}
    </div>`
  }
  function read(data) {
    const labels = data.getAll('linkText'),
      urls = data.getAll('linkUrl')
    return links.map(({ network }, i) => ({
      network,
      url: urls[i].trim(),
      ...(labels[i] ? { text: labels[i] } : {}),
    }))
  }
  return { view, read }
}

function fields(type, b, images, existing) {
  // The training editor can change a post's content while keeping the files
  // already attached to it. Only a local project can add originals.
  const fixed = existing === null
  const attached = () => (b.files?.length ? html`<small>${b.files.join(', ')}</small>` : nothing)
  const media =
    !fixed && ['image', 'pair', 'slider', 'audio', 'model', 'dual_greeting'].includes(type)
      ? mediaField(type, type === 'model' ? b.files?.slice(0, 1) || [] : b.files || [], images)
      : null
  const poster = !fixed && type === 'model' ? mediaField(type, b.files?.slice(1) || [], images, true) : null
  const chart = type === 'infographic' ? chartField(b) : null
  const social = type === 'socials' ? socialField(b) : null
  let audioLink = !!b.url,
    layout = b.layout || 'wide'
  function view(draw) {
    switch (type) {
      case 'text':
        return textField(type, b.text)
      case 'heading':
      case 'medium':
        return html`${textField(type, b.text)}${color(type, b)}`
      case 'quote':
        return quoteSettings(b)
      case 'image':
      case 'pair':
      case 'slider':
        return html`${fixed ? attached() : media.view(draw)}${caption(b)}`
      case 'model':
        if (fixed) return attached()
        return html`${media.view(draw)}${poster.view(draw)}`
      case 'audio':
        if (fixed) return audioLink ? embed(b) : attached()
        return html`
        ${options(
          [
            ['files', t('Файлы с компьютера', 'Local files')],
            ['url', t('Ссылка на проигрыватель', 'Player link')],
          ],
          audioLink ? 'url' : 'files',
          (v) => {
            audioLink = v === 'url'
            draw()
          },
          t('Источник аудио', 'Audio source'),
          'wide',
        )}
        ${audioLink ? embed(b) : media.view(draw)}
      `
      case 'video':
        return html`${embed(b)}
        <small>${t('Для VK Видео и RUTUBE скопируйте код плеера из меню «Поделиться».', 'For VK Video and RUTUBE, use the embed code from the Share menu.')}</small>`
      case 'projects':
        return html`
        ${notes(t('Ссылки или ID проектов, по одному в строке', 'Project links or IDs, one per line'), 'project_ids', b.project_ids?.join('\n'), 32768, true)}
        ${caption(b)}
      `
      case 'card':
        return field(t('ID карточки в каталоге', 'Catalog card ID'), 'card_ids', b.card_ids?.[0], 160, true)
      case 'products':
        return notes(
          t('ID товаров, по одному в строке', 'Product IDs, one per line'),
          'card_ids',
          b.card_ids?.join('\n'),
          16100,
          true,
        )
      case 'questionnaire':
        return field(
          t('ID готового опроса', 'Existing poll ID'),
          'questionnaire_id',
          b.questionnaire_id,
          160,
          true,
        )
      case 'infographic':
        return html`${title(b)}${chart.view(draw)}`
      case 'link':
        return html`
        ${notes(t('Текст ссылки', 'Link text'), 'text', b.text, 800, true)}
        ${url(b)}${color(type, b)}`
      case 'dual_greeting':
        return html`
        ${field(t('Текст ссылки', 'Link text'), 'text', b.text, 240, true)}
        ${url(b)}
        ${notes(t('Описание', 'Description'), 'caption', b.caption, 200)}
        ${fixed ? attached() : media.view(draw)}
        <div class="field">
          <span>${t('Размер изображения', 'Image size')}</span>
          ${options(
            [
              ['wide', t('На всю ширину', 'Full width')],
              ['compact', t('Компактное', 'Compact')],
            ],
            layout,
            (v) => {
              layout = v
            },
            t('Размер изображения', 'Image size'),
            'wide',
          )}
          <small>${t('На всю ширину развернутся изображения шире 1200 пикселей.', 'Images wider than 1200 pixels can fill the page.')}</small>
        </div>`
      case 'socials':
        return social.view(draw)
    }
  }
  function read(data) {
    const block = b.id ? { type, id: b.id } : { type }
    for (const key of ['text', 'anchor', 'caption', 'author', 'source', 'marks', 'questionnaire_id']) {
      if (data.get(key)) block[key] = data.get(key)
    }
    if (type === 'text' && (b.format === 'html' || /[<>]/.test(block.text))) block.format = 'html'
    if (data.has('color')) {
      const pick = data.get('color')
      if (b.color?.toLowerCase() === pick) block.color = b.color
      else if (b.color || pick !== defaultColor(type) || !b.id) block.color = pick
    }
    if (data.get('url'))
      block.url = ['audio', 'video'].includes(type) ? embedURL(data.get('url')) : data.get('url').trim()
    if (data.has('project_ids')) block.project_ids = identifiers(data.get('project_ids'), true)
    if (data.has('card_ids')) block.card_ids = identifiers(data.get('card_ids'))
    if (type === 'dual_greeting' && (b.layout || layout !== 'wide' || !b.id)) block.layout = layout
    if (chart) Object.assign(block, chart.read())
    if (social) block.links = social.read(data)
    if (media && !(type === 'audio' && audioLink)) {
      const entries = [...media.read(), ...(poster?.read() || [])]
      const { files, assets } = allocateMedia(entries, existing)
      if (files.length) block.files = files
      return { block, assets }
    }
    if (fixed && b.files) block.files = b.files
    return { block, assets: new Map() }
  }
  return {
    view,
    read,
    clear() {
      media?.clear()
      poster?.clear()
    },
  }
}

export function blockFields(b, doc, images) {
  let type = b.type || 'text'
  const occupied = new Set(doc.blocks.map((row) => row.type))
  const choices = types.map((key) => [key, blockLabel(key), single.includes(key) && occupied.has(key)])
  const current = () => fields(type, b, images, doc.validation?.assets ?? null)
  let active = current()
  const change = (value, draw) => {
    active.clear()
    type = value
    active = current()
    draw()
  }
  const view = (draw, version) => html`
    ${!b.type ? options(choices, type, (value) => change(value, draw), t('Тип блока', 'Block type'), 'wide') : nothing}
    ${keyed(type, active.view(draw))}
    <div class="field block-options">
      ${hint(
        'anchor-hint',
        t('Что такое пункт меню?', 'What is a menu label?'),
        html`<label for="block-anchor">${t('Пункт меню', 'Menu label')}</label>`,
        t(
          'По этому названию читатель перейдёт к блоку из меню презентации. Укажите уникальное название до 60 знаков или оставьте поле пустым.',
          'Readers can jump to this block from the presentation menu. Enter a unique label of up to 60 characters or leave it blank.',
        ),
      )}
      <input id="block-anchor" name="anchor" aria-describedby="anchor-hint" maxlength="60" .value=${b.anchor ?? ''} autocomplete="off">
    </div>
    ${version ? html`<div class="version-field">${version}</div>` : nothing}
  `
  return { view, read: (data) => active.read(data), clear: () => active.clear() }
}
