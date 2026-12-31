import { html, t, ib, icon, options, nothing, thumbnail } from './ui.mjs'
import { bytes, explain } from './i18n.mjs'
import { imageFile } from './contracts.mjs'
import { mediaRules, validatePick } from './form-values.mjs'
import { repeat } from 'lit-html/directives/repeat.js'

// Work with local selections until the author confirms the version. A
// replacement belongs to its original file even after the list is reordered.
export function mediaField(type, original, images, poster = false) {
  const { accept, min, max } = mediaRules(type, poster)
  const rows = original.map((name) => ({ name, original: name }))
  let problem = ''
  const dispose = (row) => {
    if (row?.preview) URL.revokeObjectURL(row.preview)
  }
  const clear = () => rows.forEach(dispose)
  function read() {
    if (problem) throw Error(problem)
    if (rows.length < min) throw Error(rows.length ? 'fileCount' : 'chooseFiles')
    return rows
  }
  function view(draw) {
    const pick = (event, row) => {
      const input = event.currentTarget
      const files = Array.from(input.files)
      if (!files.length) return
      input.value = ''
      try {
        validatePick(type, files, poster)
        if (row ? files.length !== 1 : rows.length + files.length > max) throw Error('fileCount')
        for (const file of files) {
          const name = file.name.normalize('NFC')
          const preview =
            imageFile(name) && /^(image\/(png|jpeg|gif)|)$/.test(file.type) ? URL.createObjectURL(file) : null
          const next = { file, name, preview, original: row?.original }
          if (row) {
            dispose(row)
            rows.splice(rows.indexOf(row), 1, next)
          } else rows.push(next)
        }
        problem = ''
      } catch (error) {
        problem = error.message
      }
      draw()
    }
    const remove = (row) => {
      dispose(row)
      rows.splice(rows.indexOf(row), 1)
      problem = ''
      draw()
    }
    const move = (row, to) => {
      rows.splice(rows.indexOf(row), 1)
      rows.splice(to, 0, row)
      draw()
    }
    const label = poster
      ? t('Превью модели, по желанию', 'Model preview, optional')
      : type === 'model'
        ? t('Файл модели', 'Model file')
        : type === 'audio'
          ? t('Записи', 'Tracks')
          : type === 'dual_greeting'
            ? t('Изображение, по желанию', 'Image, optional')
            : t('Изображения', 'Images')
    const hint = poster
      ? html`<abbr title=".jpg, .jpeg">JPEG</abbr> ${t('или', 'or')} <abbr title=".png">PNG</abbr>
          ${t('до 10 МиБ', 'up to 10 MiB')}`
      : {
          audio: t(
            'От 1 до 30 файлов MP3 или WAV, каждый до 30 минут и 128 МиБ.',
            '1 to 30 MP3 or WAV tracks, each up to 30 minutes and 128 MiB.',
          ),
          model: html`<abbr title=${t('Двоичный формат glTF', 'Binary glTF')}>GLB</abbr>
            ${t('или', 'or')} <abbr title="Filmbox">FBX</abbr> ${t('до 128 МиБ', 'up to 128 MiB')}`,
          pair: t(
            'Два изображения PNG, JPEG или GIF, каждое до 16 МиБ.',
            'Two PNG, JPEG or GIF images, up to 16 MiB each.',
          ),
          slider: t(
            'От 2 до 15 изображений PNG, JPEG или GIF, каждое до 16 МиБ.',
            '2 to 15 PNG, JPEG or GIF images, up to 16 MiB each.',
          ),
        }[type] || t('PNG, JPEG или GIF до 16 МиБ', 'PNG, JPEG or GIF up to 16 MiB')
    const shape = poster ? 'image' : type === 'model' ? 'box' : type === 'audio' ? 'audio-lines' : 'image'
    return html`<div class="stack media-field" role="group" aria-label=${label}>
      <div class="field"><span>${label}</span><small>${hint}</small></div>
      ${repeat(
        rows,
        (row) => row,
        (row, i) => {
          const thumb =
            row.file && row.preview
              ? html`<img src=${row.preview} alt="">`
              : !row.file && imageFile(row.name)
                ? thumbnail(images, row.name, '', icon(shape))
                : icon(shape)
          return html`<div class="row file-row">
          ${
            rows.length > 1
              ? options(
                  rows.map((_, n) => [String(n + 1), String(n + 1)]),
                  String(i + 1),
                  (v) => move(row, Number(v) - 1),
                  t('Позиция файла ', 'Position of ') + row.name,
                )
              : nothing
          }
          <label class="image-input">
            ${thumb}
            <span>${row.name}${row.file ? html`<small>${bytes(row.file.size)}</small>` : nothing}</span>
            ${icon(row.file ? 'check' : 'replace')}
            <input type="file" aria-label=${t('Заменить ', 'Replace ') + row.name} accept=${accept} @change=${(e) => pick(e, row)}>
          </label>
          ${min !== max ? ib('x', t('Убрать ', 'Remove ') + row.name, () => remove(row)) : nothing}
        </div>`
        },
      )}
      ${
        rows.length < max
          ? html`<label class="image-input pick-more">
        ${icon('plus')}<span>${rows.length ? t('Добавить ещё', 'Add more') : label}</span>
        <input type="file" aria-label=${label} accept=${accept} ?multiple=${max - rows.length > 1} @change=${(e) => pick(e)}>
      </label>`
          : nothing
      }
      ${
        problem
          ? html`<div role="alert" class="row warning">
          <span>${explain(problem)}</span>${ib(
            'x',
            t('Оставить прежние файлы', 'Keep previous files'),
            () => {
              problem = ''
              draw()
            },
          )}
        </div>`
          : nothing
      }
    </div>`
  }
  return { view, read, clear }
}
