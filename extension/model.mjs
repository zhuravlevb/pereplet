// Shared HSE Design interchange contract. Bundled offline with the extension.
import {layouts, single, blockSpec, checkSpec, checkChart, imageFile, measureBinary} from './contracts.mjs'
export {layouts} from './contracts.mjs'
export const maxBytes = 16 * 1024 * 1024 // Conservative transport limit per file in this extension.
export const maxJson = 1024 * 1024
export const uniqueNames = doc => [...new Set(doc.blocks.flatMap(b => b.files || []))]
export function check(ok, msg) { if (!ok) throw new Error(msg) }
function keys(obj, allowed, where) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), where + ' — нужен объект JSON')
  for (const k of Object.keys(obj)) check(allowed.includes(k), where + ' — неизвестное поле «' + k + '»')
}
function plain(value, limit, where) {
  check(typeof value === 'string' && value.trim(), where + ' — нужен непустой текст')
  check(value.length <= limit, where + ' — ' + value.length + ' зн. при лимите ' + limit)
  check(!/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value), where + ' — разрешён только обычный текст без < и >')
  return value.trim()
}
// This recogniser also runs in the isolated editor bridge and in JSON Schema.
// The conformance corpus checks all three. No browser HTML parser is involved.
export function richParts(text, where='Текст') {
  const reason=where+' — проверьте парные теги, стиль span и адрес HTTPS в ссылке'
  check(typeof text==='string' && text.length>0 && text.length<=2400,where+' — нужно 1–2400 знаков с учётом разметки')
  const parts=text.split(/(<\/?(?:h3|b|strong|em|i)>|<br>|<\/(?:a|span)>|<span style=" *(?:font-weight *: *[1-9]00|background(?:-color)? *: *#[a-fA-F0-9]{6}) *;? *">|<a href="https:\/\/[^\s\x00-\x1f\x7f<>"'\\]+?"(?: target="_blank" rel="(?:noopener noreferrer|noreferrer noopener)")?>)/g)
  let visible='', stack=[]
  for (const [i,p] of parts.entries()) {
    if (!(i%2)) {
      check(!/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]|&(?:#|[A-Za-z][A-Za-z0-9]*;)/.test(p),reason)
      visible+=p
    } else if(p==='<br>') {
      visible+='\n'
    } else if(p.startsWith('</')) {
      const last=stack.pop()
      check(last && last.tag===p.slice(2,-1) && visible.slice(last.start).trim(),reason)
      if(last.tag==='h3')visible+='\n'
    } else {
      const tag=p.slice(1,-1).split(' ')[0]
      if(tag==='a') check(safeLink(p.split('"')[1]),reason)
      check((tag!=='h3'||!stack.length) && !stack.some(a=>a.tag===tag),reason)
      stack.push({tag,start:visible.length})
    }
  }
  check(!stack.length && visible.trim(),reason)
  return {parts,plain:visible.trim()}
}
export function safeLink(href) {
  if(typeof href!=='string' || !/^https:\/\/[^/?#@\s]+(?:[/?#]|$)/u.test(href) ||
    /[\s\x00-\x1f\x7f<>"'\\]|&(?:#|[A-Za-z][A-Za-z0-9]*;)/u.test(href)) return false
  try {
    const url=new URL(href)
    return url.protocol==='https:' && !!url.hostname && !url.username && !url.password
  } catch {return false}
}
export function normalize(doc) {
  keys(doc, ['version','title','blocks'], 'Проект')
  check(doc.version === 1, 'Нужна версия формата 1')
  const title = plain(doc.title, 150, 'Название')
  check(Array.isArray(doc.blocks) && doc.blocks.length > 0 && doc.blocks.length <= 100, 'Допустимо от 1 до 100 блоков за импорт')
  const anchors = new Set(), singles = new Set()
  const blocks = doc.blocks.map((input, i) => {
    const where = 'Блок ' + (i + 1)
    const type = input?.type
    check(typeof type === 'string' && Object.hasOwn(layouts, type), where + ' — неизвестный тип блока')
    // Keep the original importer’s stable ordering, including anchor before text.
    const b={type,...(Object.hasOwn(input,'anchor')?{anchor:input.anchor}:{}),...input}
    if (Array.isArray(b.files)) b.files=b.files.map(n=>typeof n==='string'?n.normalize('NFC'):n)
    // Tell the author how to fix unsupported HTML before the schema's pattern check.
    if (type==='text' && b.format==='html') richParts(b.text,where)
    checkSpec(blockSpec(b),b,where,safeLink)
    if (single.includes(type)) {
      check(!singles.has(type),where+' — блок можно добавить только один раз')
      singles.add(type)
    }
    if (b.anchor) {
      const a = b.anchor.trim().toLowerCase().replace(/\s+/gu,' ')
      check(!anchors.has(a), where + ' — пункт меню повторяется')
      anchors.add(a)
    }
    if (type==='heading' && !b.color) b.color='#151515'
    if (type==='infographic') checkChart(b,where)
    return b
  })
  return {version: 1, title, blocks}
}
export function parse(text) {
  check(new TextEncoder().encode(text).length <= maxJson, 'JSON должен быть меньше 1 МиБ')
  let obj
  try { obj = JSON.parse(text.replace(/^\uFEFF/,'')) }
  catch { throw Error('Ошибка JSON. Проверьте кавычки, запятые и скобки. Вставляйте без разметки Markdown.') }
  return normalize(obj)
}
export function measure(name, data) {
  if (!imageFile(name)) return measureBinary(name,data)
  const size = data.byteLength
  check(size > 15 && size <= maxBytes, name + ' — повреждённый файл или размер более 16 МиБ')
  const buf = new DataView(data.buffer, data.byteOffset, size)
  let width, height, mime
  if (/\.png$/i.test(name) && size >= 33 && buf.getUint32(0) === 0x89504e47 && buf.getUint32(4) === 0x0d0a1a0a && buf.getUint32(12) === 0x49484452) {
    mime = 'image/png'; width = buf.getUint32(16); height = buf.getUint32(20)
  } else if (/\.gif$/i.test(name) && /^GIF8[79]a$/.test(String.fromCharCode(...data.slice(0,6)))) {
    mime = 'image/gif'; width = buf.getUint16(6,true); height = buf.getUint16(8,true)
  } else if (/\.jpe?g$/i.test(name) && buf.getUint16(0) === 0xffd8) {
    mime = 'image/jpeg'
    let pos = 2
    while (pos + 8 < size && data[pos] === 255) {
      while (data[pos] === 255) pos++
      const marker = data[pos++]
      if (pos + 7 >= size || marker === 218 || marker === 217) break
      const len = buf.getUint16(pos)
      if (len < 2 || pos + len > size) break
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
        height = buf.getUint16(pos+3); width = buf.getUint16(pos+5); break
      }
      pos += len
    }
  }
  check(mime && width && height, name + ' — формат файла не совпадает с расширением или заголовок повреждён')
  check(Math.max(width,height) <= 5262 && Math.min(width,height) <= 3720, name + ' — слишком большое разрешение')
  check(width / height >= 0.6, name + ' — отношение ширины к высоте меньше 0,6')
  return {width, height, size, mime}
}
export function summary(doc) {
  const count = doc.blocks.length, files = uniqueNames(doc).length
  const images = doc.blocks.reduce((n,b) => n + (b.files?.length || 0), 0)
  return {count, files, images, anchors: doc.blocks.filter(b=>b.anchor).length}
}
export function foreground(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(s => parseInt(s,16)/255).map(v => v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
  return r*.2126 + g*.7152 + b*.0722 > .179 ? '#121212' : '#fff'
}
