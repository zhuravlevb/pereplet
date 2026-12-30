// Cover and page color belong to project.json. They never occupy a block.
import { api } from './api.mjs'
import { bytes, explain, language } from './i18n.mjs'
import { btn, dialog, download, html, ib, icon, input, l, nothing, t, toast } from './ui.mjs'

const color = /^#[a-f\d]{6}$/i
const white = '#ffffff'
const validColor = (value) => (color.test(value) ? value : white)

export function swatch(value) {
  // The ink is a sample from the presentation, independent of the UI theme.
  return html`<svg class="swatch" aria-hidden="true" viewBox="0 0 16 16">
    <rect width="16" height="16" fill=${validColor(value)}></rect>
  </svg>`
}

function freeName(doc, name) {
  const taken = new Set(doc.validation.assets.map((a) => a.name.normalize('NFC').toLowerCase()))
  name = name.normalize('NFC')
  const stem = name.slice(0, name.lastIndexOf('.')).slice(0, 130)
  let result = name
  for (let n = 2; taken.has(result.toLowerCase()); n++) result = stem + '-' + n + '.jpg'
  return result
}

async function checkCover(file) {
  if (file.size > 128 * 1024 * 1024) throw Error('size')
  const magic = new Uint8Array(await file.slice(0, 3).arrayBuffer())
  if (!/\.jpe?g$/i.test(file.name) || magic[0] !== 255 || magic[1] !== 216 || magic[2] !== 255)
    throw Error('cover_format')
  // Only present a decoded image. The service verifies the raw dimensions,
  // format and EXIF before writing anything, even for an untrusted client.
  const frame = await createImageBitmap(file).catch(() => null)
  if (!frame) throw Error('cover_format')
  const good = frame.width === 1140 && frame.height === 1600
  frame.close()
  if (!good) throw Error('cover_size')
}

export async function downloadCover(doc, original = false) {
  const cover = doc.validation.cover
  if (!cover?.valid) throw Error('missing_cover')
  const blob = await api.media(doc, cover.name, !original)
  if (blob.type !== 'image/jpeg' || blob.size !== (original ? cover.original_bytes : cover.bytes))
    throw Error('stale')
  download(blob, cover.name)
}

export function editAppearance(doc, images, reopen) {
  const current = doc.meta.cover || ''
  const modal = document.getElementById('modal')
  let background = doc.meta.background || white
  let name = current,
    file,
    url,
    warning = '',
    request = 0,
    checking = false
  function discard() {
    request++
    checking = false
    if (url) URL.revokeObjectURL(url)
    file = url = undefined
    warning = ''
  }
  modal.addEventListener('close', discard, { once: true })
  async function choose(e, draw) {
    const picked = e.target.files[0]
    if (!picked) return
    e.target.value = ''
    modal.querySelector('#modal-error').textContent = ''
    const task = ++request
    checking = true
    warning = ''
    draw()
    try {
      await checkCover(picked)
      if (request !== task) return
      if (url) URL.revokeObjectURL(url)
      name = freeName(doc, picked.name)
      file = picked
      url = URL.createObjectURL(picked)
    } catch (error) {
      if (request === task) warning = error.message
    } finally {
      if (request === task) {
        checking = false
        draw()
      }
    }
  }
  dialog(
    l('appearance'),
    (draw) => {
      const shown = { title: doc.meta.title, cover: name, background: validColor(background), blocks: [] }
      const set = (value) => {
        modal.querySelector('#modal-error').textContent = ''
        background = value
        draw()
      }
      return html`<div class="paper-sample">
        <pereplet-preview .data=${{ doc: shown, language: language(), images: url ? new Map([[name, url]]) : images }}></pereplet-preview>
      </div>
      <div class="field">
        <div class="row cover-label"><span>${l('cover')}</span><small>JPEG 1140 × 1600</small></div>
        <div class="row cover-picker">
          <label class="image-input">
            ${icon(name ? 'replace' : 'image-up')}
            <span>${checking ? t('Проверяем файл…', 'Checking file…') : name || t('Выбрать обложку', 'Choose cover')}</span>
            <input type="file" accept=".jpeg,.jpg,image/jpeg" aria-label=${name ? t('Заменить обложку', 'Replace cover') : t('Выбрать обложку', 'Choose cover')} @change=${(e) => choose(e, draw)}>
          </label>
          ${
            name
              ? ib('x', t('Убрать обложку', 'Remove cover'), () => {
                  discard()
                  name = ''
                  draw()
                })
              : nothing
          }
        </div>
        ${warning ? html`<span class="warning" role="alert">${explain(warning)}</span>` : nothing}
        ${file ? html`<small>${bytes(file.size)}</small>` : nothing}
        ${
          current && current === name && doc.validation.cover?.valid
            ? html`<div>${btn(
                'download',
                t('Скачать оригинал', 'Download original'),
                async () => {
                  try {
                    await downloadCover(doc, true)
                  } catch (e) {
                    warning = e.message
                    draw()
                  }
                },
                'small',
              )}</div>`
            : nothing
        }
        ${current && name !== current ? html`<small>${t('Прежняя обложка останется в папке оригиналов.', 'The previous cover will stay in the originals folder.')}</small>` : nothing}
      </div>
      <div class="field">
        <label for="paper-hex">${l('background')}</label>
        <div class="row color-row">
          <input type="color" .value=${validColor(background)} aria-label=${t('Выбрать цвет', 'Choose color')} @input=${(e) => set(e.target.value)}>
          <input name="background" id="paper-hex" .value=${background} maxlength="7" spellcheck="false" @input=${(e) => set(e.target.value)} aria-invalid=${!color.test(background)}>
          ${btn('rotate-ccw', t('Белый', 'White'), () => set(white), 'small')}
        </div>
        <small>${t('На компьютере виден выбранный цвет. На телефоне страница всегда белая.', 'Desktop readers see your chosen color. The page is always white on phones.')}</small>
      </div>
      ${input(t('Название версии', 'Version name'), 'message', t('Оформление презентации', 'Presentation appearance'), 180)}`
    },
    l('save'),
    async (data) => {
      if (checking) throw Error('checking_cover')
      if (warning) return false
      if (!color.test(background)) throw Error('background')
      const change = { message: data.get('message') }
      if (name !== current) Object.assign(change, { cover: name, replace_cover: !!current })
      const next = background.toLowerCase()
      if (next !== (doc.meta.background || white).toLowerCase())
        change.background = next === white ? '' : next
      if (change.cover === undefined && change.background === undefined) {
        toast(explain('same'))
        return
      }
      await api.edit(doc, change, file ? new Map([[name, file]]) : undefined)
      await reopen(doc)
      toast(l('saved'))
    },
  )
}

export function appearanceDiff(diff, oldImages, newImages, leftLabel, rightLabel) {
  if (!diff.appearance) return nothing
  const { before, after } = diff.appearance
  return html`<article class="change paper-diff">
    <div class="row"><span class="flag">${l('appearance')}</span></div>
    <div class="split">${[
      [before, oldImages, leftLabel],
      [after, newImages, rightLabel],
    ].map(
      ([info, images, label]) => html`<div>
      <small class="narrow-only">${label}</small>
      <div class="paper-sample" style=${'background-color:' + validColor(info.background)}>
        ${images.has(info.cover) ? html`<img src=${images.get(info.cover)} alt=${l('cover')}>` : nothing}
      </div>
      <small>${info.cover || t('Без обложки', 'No cover')}</small>
      <span class="row">${swatch(info.background)} ${l('background')} ${validColor(info.background).toUpperCase()}</span>
    </div>`,
    )}</div>
  </article>`
}
