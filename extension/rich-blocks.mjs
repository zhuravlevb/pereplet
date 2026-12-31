import { safeLink } from './model.mjs'
import { icon } from './icons.mjs'
import { quotationMark } from './quotation.mjs'
import { chart } from './chart.mjs'
import { typesetText } from './typesetter.mjs'

const node = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (cls) el.className = cls
  return el
}
function link(address, cls) {
  if (!safeLink(address)) throw Error('url')
  return Object.assign(node('a', undefined, cls), {
    href: address,
    target: '_blank',
    referrerPolicy: 'no-referrer',
    rel: 'noopener noreferrer',
  })
}
// Colored posts use the editor's brightness threshold. It differs from
// the WCAG comparison the library uses for its controls.
export function panelInk(color) {
  const [r, g, b] = color
    .slice(1)
    .match(/../g)
    .map((hex) => Number.parseInt(hex, 16))
  return 0.299 * r + 0.587 * g + 0.114 * b > 186 ? '#151514' : '#fff'
}
function paint(el, b) {
  const color = /^#[\da-f]{6}$/i.test(b.color) ? b.color : '#000000'
  el.style.backgroundColor = color
  el.style.color = panelInk(color)
  return el
}
function track(name, images, en) {
  const box = node('div', undefined, 'track')
  box.append(icon('audio-lines'), node('span', name))
  const audio = node('audio')
  audio.controls = true
  audio.preload = 'metadata'
  audio.setAttribute('aria-label', name)
  const load = (url) => {
    box.removeAttribute('aria-busy')
    if (!url?.startsWith('blob:')) {
      if (globalThis.chrome?.runtime?.id)
        box.append(node('small', en ? 'Missing file' : 'Нет файла', 'missing'))
      return
    }
    audio.src = url
    audio.onplay = () => {
      for (const other of audio.getRootNode().querySelectorAll('audio')) if (other !== audio) other.pause()
    }
    audio.onerror = () =>
      audio.replaceWith(node('small', en ? 'Cannot play track' : 'Не удалось воспроизвести', 'missing'))
    box.append(audio)
  }
  const pending = images.pending?.get(name)
  if (pending) {
    box.setAttribute('aria-busy', 'true')
    pending.ready.then((url) => {
      if (box.isConnected) load(url)
    })
  } else load(images.get(name))
  return box
}
function remoteMedia(b, en) {
  const uri = new URL(b.url)
  const target = link(b.url, 'player-link')
  const label = b.type === 'audio' ? (en ? 'Listen' : 'Слушать') : en ? 'Watch video' : 'Смотреть видео'
  const service =
    {
      'youtu.be': 'YouTube',
      'youtube.com': 'YouTube',
      'vimeo.com': 'Vimeo',
      'player.vimeo.com': 'Vimeo',
      'kinescope.io': 'Kinescope',
      'w.soundcloud.com': 'SoundCloud',
      'rutube.ru': 'Rutube',
      'vk.com': 'VK Видео',
      'vkvideo.ru': 'VK Видео',
    }[uri.hostname.replace(/^www\./, '')] || uri.hostname
  const body = node('span')
  body.append(node('strong', label), node('small', service))
  target.append(icon(b.type === 'audio' ? 'headphones' : 'circle-play'), body, icon('arrow-up-right'))
  return target
}
function referenceList(b, en) {
  const ids = b.project_ids || b.card_ids || [b.questionnaire_id]
  const [label, shape] = {
    projects: [en ? 'Project' : 'Проект', 'panels-top-left'],
    products: [en ? 'Product' : 'Товар', 'shopping-bag'],
    card: [en ? 'Card' : 'Карточка', 'rectangle-vertical'],
    questionnaire: [en ? 'Survey' : 'Опрос', 'list-checks'],
  }[b.type]
  const list = node('div', undefined, 'references ' + b.type)
  for (const id of ids) {
    const ref =
      b.type === 'projects'
        ? link('https://hsedesign.ru/project/' + id, 'reference')
        : node('div', undefined, 'reference')
    const body = node('span')
    body.append(node('strong', label), node('small', id))
    ref.append(icon(shape), body)
    if (ref.tagName === 'A') ref.append(icon('arrow-up-right'))
    list.append(ref)
  }
  return list
}
function socials(b, en) {
  const block = node('div', undefined, 'socials')
  if (b.text) block.append(node('h3', b.text))
  const list = node('div')
  const known = {
    telegram: 'Telegram',
    vk: en ? 'VK' : 'ВКонтакте',
    max: 'MAX',
    youtube: 'YouTube',
    tiktok: 'TikTok',
    pinterest: 'Pinterest',
  }
  for (const item of b.links) {
    const external = link(item.url)
    const text = item.text || known[item.network] || new URL(item.url).hostname
    external.title = text
    external.setAttribute('aria-label', text)
    if (item.network === 'other') external.append(node('span', text))
    else {
      external.className = 'network'
      const shape = { telegram: 'send', max: 'message-circle', youtube: 'play', tiktok: 'music-2' }[
        item.network
      ]
      external.append(shape ? icon(shape) : node('span', item.network === 'vk' ? 'VK' : 'P'))
    }
    list.append(external)
  }
  block.append(list)
  return block
}
function mesh(b, en, pic, images, lifetime) {
  const [name, poster] = b.files
  const box = node('div', undefined, 'mesh-box')
  const preview = poster ? pic(poster) : node('div', undefined, 'no-poster')
  if (!poster) preview.append(icon('box'))
  const status = node('span', name)
  status.role = 'status'
  const controls = node('div', undefined, 'mesh-tools')
  const btn = node('button')
  btn.type = 'button'
  btn.append(icon('rotate-3d'), node('span', en ? 'View in 3D' : 'Открыть в 3D'))
  const stage = node('div', undefined, 'mesh-stage')
  const supported = !!globalThis.chrome?.runtime?.id
  controls.append(status)
  const load = (source) => {
    if (!supported || lifetime.aborted) return
    status.removeAttribute('aria-busy')
    if (source?.startsWith('blob:')) controls.prepend(btn)
    else status.className = 'missing'
  }
  const pending = images.pending?.get(name)
  if (pending) {
    status.setAttribute('aria-busy', 'true')
    pending.ready.then(load)
  } else load(images.get(name))
  box.append(preview, controls)
  let playing = null
  const stop = () => {
    if (!playing) return
    playing.abort()
    playing = null
    stage.replaceWith(preview)
    box.classList.remove('playing')
    btn.replaceChildren(icon('rotate-3d'), node('span', en ? 'View in 3D' : 'Открыть в 3D'))
    status.textContent = name
  }
  lifetime.addEventListener('abort', stop, { once: true })
  btn.onclick = async () => {
    if (playing) {
      stop()
      return
    }
    const request = new AbortController()
    playing = request
    status.textContent = en ? 'Opening model…' : 'Открываю модель…'
    box.classList.add('playing')
    preview.replaceWith(stage)
    btn.replaceChildren(icon('x'), node('span', en ? 'Close 3D' : 'Закрыть 3D'))
    try {
      const { viewMesh } = await import(chrome.runtime.getURL('mesh.js'))
      if (request.signal.aborted) return
      await viewMesh(stage, images.get(name), name, request.signal)
      if (!request.signal.aborted)
        status.textContent = typesetText(
          en
            ? 'Drag or use arrow keys to rotate. + and − zoom.'
            : 'Поворачивайте мышью или стрелками. Масштаб меняют + и −.',
        )
    } catch {
      if (!request.signal.aborted) {
        stop()
        status.textContent = typesetText(
          en
            ? 'Could not open this model. Check the file and WebGL support.'
            : 'Модель не открылась. Проверьте файл и поддержку WebGL.',
        )
      }
    }
  }
  return box
}

export function extended(b, { en, pic, images, lifetime }) {
  if (b.type === 'medium') return paint(node('h3', b.text, 'medium'), b)
  if (b.type === 'quote') {
    const block = paint(node('blockquote'), b)
    const marked = ['type1', 'type2'].includes(b.marks)
    if (b.text.length < 80) block.classList.add('short')
    const copy = node('div', undefined, 'quote-copy')
    const by = node('footer')
    by.append(node('strong', b.author))
    if (b.url && b.source) {
      const source = link(b.url)
      source.textContent = b.source
      by.append(source)
    } else by.append(node('span', b.source || ''))
    copy.append(node('p', b.text), by)
    if (marked) {
      block.classList.add('marked', b.marks)
      block.append(quotationMark(b.marks), copy, quotationMark(b.marks, true))
    } else block.append(copy)
    return block
  }
  if (b.type === 'audio' && b.files?.length) {
    const group = node('div', undefined, 'tracks')
    for (const name of b.files) group.append(track(name, images, en))
    return group
  }
  if (['audio', 'video'].includes(b.type)) return remoteMedia(b, en)
  if (['projects', 'card', 'products', 'questionnaire'].includes(b.type)) return referenceList(b, en)
  if (b.type === 'infographic') return chart(b, en)
  if (b.type === 'link') {
    const ref = paint(link(b.url, 'large-link'), b)
    ref.append(node('span', b.text), icon('arrow-up-right'))
    return ref
  }
  if (b.type === 'dual_greeting') {
    const ref = link(b.url, 'illustrated ' + (b.layout !== 'compact' && b.files?.length ? 'wide' : 'aside'))
    const text = node('div')
    if (b.files?.length) {
      const picture = pic(b.files[0])
      if (ref.classList.contains('wide'))
        picture.addEventListener(
          'load',
          () => {
            if (picture.naturalWidth <= 1200) ref.classList.replace('wide', 'aside')
          },
          { once: true },
        )
      ref.append(picture)
    }
    const label = node('h3', b.text)
    label.append(document.createTextNode('\u00a0'), icon('arrow-up-right'))
    text.append(label)
    if (b.caption) text.append(node('p', b.caption))
    ref.title = new URL(b.url).hostname
    ref.append(text)
    return ref
  }
  if (b.type === 'socials') return socials(b, en)
  if (b.type === 'model') return mesh(b, en, pic, images, lifetime)
  throw Error('unsupported')
}
