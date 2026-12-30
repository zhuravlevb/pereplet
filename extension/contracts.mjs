// Static subset used by project.schema.json. The extension cannot compile a
// runtime validator with new Function under MV3, even in an offline preview.
import schema from '../skills/pereplet/references/project.schema.json' with { type: 'json' }

const variants = schema.properties.blocks.items.oneOf
const styles = variants.map((s) => [s.properties.type.const, { style: s['x-hse-style'] }])
export const layouts = Object.fromEntries(styles)
export const types = Object.keys(layouts)
export const single = ['model', 'socials']
export const blockSpec = (b) =>
  variants.find(
    (s) =>
      s.properties.type.const === b.type &&
      (b.type !== 'text' || !!s.properties.format === Object.hasOwn(b, 'format')) &&
      (b.type !== 'audio' || !!s.properties.url === Object.hasOwn(b, 'url')),
  )
export const imageFile = (name) => /\.(?:png|jpe?g|gif)$/i.test(name)
export const assetLimit = (name) => (imageFile(name) ? 16 : 128) * 1024 * 1024
export const binaryMimes = { mp3: 'audio/mpeg', wav: 'audio/wav', glb: 'model/gltf-binary', fbx: 'model/fbx' }

function expect(ok, where, reason) {
  if (!ok) throw Error(where + ' — ' + reason)
}
const patterns = new Map()
function matches(spec, s) {
  if (!patterns.has(spec)) patterns.set(spec, new RegExp(spec.pattern, 'u'))
  const match = patterns.get(spec).exec(s)
  return match && (spec.pattern.endsWith('$') ? match[0].length === s.length : true)
}
export function checkSpec(s, value, where, safeLink, field = '') {
  expect(!!s, where, 'лишнее поле')
  if ('const' in s) {
    expect(value === s.const, where, 'неизвестный формат')
    return
  }
  if (s.type === 'object') {
    expect(value && typeof value === 'object' && !Array.isArray(value), where, 'нужен объект JSON')
    for (const k of s.required) expect(Object.hasOwn(value, k), where, 'заполните поле «' + k + '»')
    for (const [k, v] of Object.entries(value)) {
      expect(Object.hasOwn(s.properties, k), where, 'неизвестное поле «' + k + '»')
      checkSpec(s.properties[k], v, where + ', ' + k, safeLink, k)
    }
  } else if (s.type === 'array') {
    const limits = s.minItems === s.maxItems ? s.minItems : s.minItems + '–' + s.maxItems
    expect(
      Array.isArray(value) && value.length >= s.minItems && value.length <= s.maxItems,
      where,
      'допустимое число элементов ' + limits,
    )
    if (s.uniqueItems)
      expect(
        new Set(value.map((x) => (field === 'project_ids' ? String(x).toLowerCase() : x))).size ===
          value.length,
        where,
        'удалите повторяющиеся ID',
      )
    value.forEach((v, i) =>
      checkSpec(s.prefixItems?.[i] ?? s.items, v, where + ' ' + (i + 1), safeLink, field),
    )
  } else {
    expect(s.type === 'string' && typeof value === 'string', where, 'нужен текст')
    if (s.enum) expect(s.enum.includes(value), where, 'выберите вариант из списка')
    if (s.minLength)
      expect(
        value.trim() && Array.from(value).length >= s.minLength,
        where,
        'нужно не меньше ' + s.minLength + ' знаков',
      )
    if (s.maxLength)
      expect(value.length <= s.maxLength, where, value.length + ' зн. при лимите ' + s.maxLength)
    if (field === 'url') expect(safeLink(value), where, 'укажите полный адрес HTTPS без пароля')
    if (field === 'files')
      expect(
        value === value.trim() &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(value) &&
          new TextEncoder().encode(value).length <= 240,
        where,
        'проверьте имя файла',
      )
    if (s.pattern)
      expect(
        matches(s, value),
        where,
        field === 'url'
          ? 'нужна ссылка на поддерживаемый проигрыватель'
          : field === 'files'
            ? 'проверьте формат и имя файла'
            : 'проверьте формат поля',
      )
  }
}
export function checkChart(b, where) {
  expect(
    b.rows.every((row) => row.length === b.columns.length),
    where,
    'заполните все ячейки таблицы',
  )
  if (['pie', 'donut'].includes(b.chart_type)) {
    const values = b.rows.map((r) => Number(r[1].replace(',', '.')))
    expect(
      b.columns.length === 2 && values.every((n) => n >= 0) && values.some((n) => n > 0),
      where,
      'для долей нужен один столбец неотрицательных чисел с суммой больше нуля',
    )
  }
}
export function measureBinary(name, data) {
  const size = data.byteLength
  const ext = name.split('.').at(-1).toLowerCase()
  const mime = binaryMimes[ext]
  const bad = 'проверьте формат и целостность файла'
  expect(size > 15 && size <= assetLimit(name) && Object.hasOwn(binaryMimes, ext), name, bad)
  const view = new DataView(data.buffer, data.byteOffset, size)
  const prefix = String.fromCharCode(...data.slice(0, 128))
  if (ext === 'wav')
    expect(
      prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WAVE' && view.getUint32(4, true) + 8 <= size,
      name,
      bad,
    )
  if (ext === 'mp3') {
    let pos = 0
    while (pos + 10 <= size && data[pos] === 73 && data[pos + 1] === 68 && data[pos + 2] === 51) {
      const tag = data.subarray(pos + 6, pos + 10)
      expect(
        tag.every((n) => n < 128),
        name,
        bad,
      )
      pos += 10 + tag.reduce((v, n) => v * 128 + n, 0) + (data[pos + 3] === 4 && data[pos + 5] & 16 ? 10 : 0)
    }
    expect(data[pos] === 255 && (data[pos + 1] & 0xe6) === 0xe2, name, bad)
  }
  if (ext === 'glb')
    expect(
      size > 20 &&
        prefix.startsWith('glTF') &&
        view.getUint32(4, true) === 2 &&
        view.getUint32(8, true) === size &&
        prefix.slice(16, 20) === 'JSON',
      name,
      bad,
    )
  if (ext === 'fbx')
    expect(
      prefix.startsWith('Kaydara FBX Binary  \0\x1a\0') ||
        new TextDecoder().decode(data.subarray(0, 65536)).includes('FBXHeaderExtension:'),
      name,
      bad,
    )
  return { size, mime }
}
