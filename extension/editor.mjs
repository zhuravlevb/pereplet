// Serialized with chrome.scripting.executeScript. Keep this function self-contained.
// Restrict operations to the active editor's own native API. Never return private
// request headers, account identifiers, signed URLs or raw site errors. Only snapshot
// and media return content, for an explicit reverse transfer from the bound tab.
export function inEditor(job, realm = globalThis) {
  class Stop extends Error {}
  function must(ok, msg) {
    if (!ok) throw new Stop(msg)
  }
  const changed = (code) =>
    'Не удалось распознать редактор [HSE-' +
    code +
    ']. Обновите страницу черновика и откройте расширение заново.'
  const conflict = 'Проект изменился. Перенос остановлен. Сравните версии перед продолжением.'
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  async function deadline(p, ms) {
    let timer
    try {
      return await Promise.race([
        p,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Stop('Сайт не ответил вовремя. Проверьте, что сохранилось в черновике.')),
            ms,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  // This is the entire translation boundary. Only explicitly named post fields
  // cross it. In particular, never forward a raw additionalInfo object.
  const problem = 'Проверьте поля и вложения блока.'
  const fileId = (v) =>
    typeof v === 'string' &&
    /^[A-Za-z0-9_-]{1,160}$/.test(v) &&
    !['string', 'loading', 'new', 'updating', '__proto__', 'constructor', 'prototype'].includes(v)
  const plain = (s, limit, empty = false) =>
    typeof s === 'string' &&
    s.length <= limit &&
    (empty || s.trim()) &&
    !/[<>\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)
  const colorStyles = ['colored', 'medium', 'quote', 'link']
  const charts = {
    line: 'Линейная',
    bar: 'Столбчатая',
    pie: 'Круговая',
    donut: 'Кольцевая',
    scatter: 'Точечная',
  }
  const networks = ['telegram', 'vk', 'max', 'youtube', 'tiktok', 'pinterest', 'other']
  const url = (v) => {
    if (
      typeof v !== 'string' ||
      v.length > 2048 ||
      !/^https:\/\/[^/?#@\s]+(?:[/?#]|$)/u.test(v) ||
      /[\s\x00-\x1f\x7f<>"'\\]|&(?:#|[A-Za-z][A-Za-z0-9]*;)/u.test(v)
    )
      return false
    try {
      const u = new URL(v)
      return u.hostname && !u.username && !u.password
    } catch {
      return false
    }
  }
  function player(link, style) {
    must(url(link), problem)
    const audio =
      /^https:\/\/(?:w\.soundcloud\.com\/player\/?\?|(?:[a-zA-Z0-9-]+\.)?bandcamp\.com\/EmbeddedPlayer\/|(?:[a-zA-Z0-9-]+\.)?mubert\.com\/)/.test(
        link,
      )
    const embed =
      /^https:\/\/(?:(?:www\.)?(?:rutube\.ru\/play\/embed\/|vk(?:video)?\.(?:ru|com)\/video_ext\.php\?)|player\.youku\.com\/embed\/|player\.bilibili\.com\/player\.html\?)/.test(
        link,
      )
    const direct =
      /^https:\/\/(?:(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/|kinescope\.io\/|bilibili\.com\/video\/)|(?:www\.|player\.)?vimeo\.com\/|v\.youku\.com\/v_show\/id_)/.test(
        link,
      )
    must(style === 'podcast' ? audio : embed || direct, problem)
    if (direct) return link
    return (
      '<iframe width="100%" height="' +
      (audio ? '166' : '480') +
      '" src="' +
      link.replaceAll('&', '&amp;') +
      '" allowfullscreen></iframe>'
    )
  }
  function playerURL(text, style) {
    // Read a supported iframe's src as data only. Do not copy event handlers,
    // scripts, sandbox policy or arbitrary markup into the local document.
    let link = text
    if (/^<iframe\b/i.test(text)) {
      const match = /^<iframe\s+([^<>]*)>\s*<\/iframe>$/i.exec(text)
      must(match && !/\b(?:on[a-z]+|srcdoc)\s*=/i.test(match[1]), problem)
      const src = [...match[1].matchAll(/(?:^|\s)src\s*=\s*(["'])(.*?)\1/gi)]
      must(src.length === 1, problem)
      link = src[0][2].replaceAll('&amp;', '&')
    }
    player(link, style)
    return link
  }
  function info(obj) {
    const data = obj?.additionalInfo
    if (!Array.isArray(data)) return data && typeof data === 'object' ? data : {}
    return Object.fromEntries(data.filter((v) => typeof v?.name === 'string').map((v) => [v.name, v.value]))
  }
  function parseField(s) {
    return typeof s === 'string' ? JSON.parse(s) : s
  }
  function checkChart(x) {
    const { columns, rows, colors, legend, chart_type } = x
    must(
      Object.hasOwn(charts, chart_type) &&
        Array.isArray(columns) &&
        columns.length >= 2 &&
        columns.length <= 24 &&
        columns.every((s) => plain(s, 100)) &&
        Array.isArray(rows) &&
        rows.length >= 2 &&
        rows.length <= 1000 &&
        rows.every(
          (row) =>
            Array.isArray(row) &&
            row.length === columns.length &&
            plain(row[0], 120) &&
            row
              .slice(1)
              .every(
                (v) => typeof v === 'string' && v.length <= 32 && /^[+-]?[0-9]+(?:[.,][0-9]+)?$/.test(v),
              ),
        ) &&
        Array.isArray(colors) &&
        colors.length >= 1 &&
        colors.length <= 30 &&
        colors.every((c) => /^#[\da-f]{6}$/i.test(c)) &&
        ['top', 'bottom', 'left', 'right'].includes(legend),
      problem,
    )
  }
  function chartData(x, text) {
    checkChart(x)
    const columns = x.columns.map((title, i) => ({ id: 'c' + i, title }))
    const rows = x.rows.map((row, i) => ({
      id: 'r' + i,
      cells: Object.fromEntries(columns.map(({ id }, j) => [id, row[j]])),
    }))
    return JSON.stringify({
      columns,
      rows,
      chartType: charts[x.chart_type],
      chartTitle: text,
      chartSettings: { colorScheme: x.colors, legendPosition: x.legend },
    })
  }
  function validateExtras(style, x) {
    const fields = {
      quote: ['author', 'source', 'url', 'marks'],
      podcast: ['url'],
      video: ['url'],
      projects: ['project_ids'],
      infographic: ['chart_type', 'columns', 'rows', 'colors', 'legend'],
      card: ['card_ids'],
      products: ['card_ids'],
      link: ['url'],
      dual_greeting: ['url', 'layout'],
      questionnaire: ['questionnaire_id'],
      socials: ['links'],
    }
    must(
      Object.keys(x).every((k) => (fields[style] || []).includes(k)),
      problem,
    )
    if ('url' in x) must(url(x.url), problem)
    if (style === 'quote')
      must(
        plain(x.author, 59) &&
          (!x.source || plain(x.source, 90)) &&
          (!x.url || x.url.length <= 1000) &&
          ['type1', 'type2', 'type3'].includes(x.marks),
        problem,
      )
    if (style === 'video' || style === 'link' || style === 'dual_greeting') must(url(x.url), problem)
    if (style === 'dual_greeting') must(['wide', 'compact'].includes(x.layout), problem)
    if (style === 'projects')
      must(
        Array.isArray(x.project_ids) &&
          x.project_ids.length &&
          x.project_ids.length <= 100 &&
          x.project_ids.every((v) => /^[a-f\d]{32}$/i.test(v)),
        problem,
      )
    if (style === 'infographic') checkChart(x)
    if (style === 'card' || style === 'products')
      must(
        Array.isArray(x.card_ids) &&
          x.card_ids.length &&
          x.card_ids.length <= (style === 'card' ? 1 : 100) &&
          x.card_ids.every(fileId),
        problem,
      )
    if (style === 'questionnaire') must(fileId(x.questionnaire_id), problem)
    if (style === 'socials')
      must(
        Array.isArray(x.links) &&
          x.links.length >= 1 &&
          x.links.length <= 30 &&
          x.links.every(
            (v) =>
              networks.includes(v.network) &&
              url(v.url) &&
              (!v.text || plain(v.text, 120)) &&
              Object.keys(v).every((k) => ['network', 'url', 'text'].includes(k)),
          ),
        problem,
      )
  }
  function encode(b, projectId, titleText = b.text) {
    const { style, ids, anchor, color, caption, details: x = {}, names = [] } = b
    let { text } = b
    validateExtras(style, x)
    const additionalInfo = [{ name: 'projectId', value: projectId }]
    const add = (name, value) => additionalInfo.push({ name, value })
    const post = {
      style,
      color,
      anchorText: anchor,
      imgCaption: caption,
      caption,
      titlePosition: caption ? 'caption-bottom' : 'inside',
      projectIds: [],
      buttons: [],
      additionalInfo,
      imageid: '',
      attachmentsData: '',
    }
    switch (style) {
      case 'quote':
        add(
          'quoteData',
          JSON.stringify({
            author: x.author,
            sourceText: x.source || '',
            sourceLink: x.url || '',
            marks: x.marks,
          }),
        )
        break
      case 'video':
      case 'podcast':
        if (style === 'podcast') {
          add('isOstbay', 'false')
          add('ostbayTheme', 'white')
          add('audioDownloadAllowedFor', JSON.stringify({ onlyRegisteredUsers: false }))
          if (ids.length)
            post.attachmentsData = ids.map((id, i) => ({
              id,
              name: names[i],
              type: /\.mp3$/i.test(names[i]) ? 'audio/mpeg' : 'audio/wav',
              size: b.sizes?.[i] || 'string',
            }))
        }
        titleText = ''
        text = x.url ? player(x.url, style) : ''
        break
      case 'projects':
        post.projectIds = x.project_ids.slice()
        break
      case 'infographic':
        add('infographicData', chartData(x, text))
        text = titleText = ''
        break
      case 'products':
      case 'card':
        add('cardsInfo', JSON.stringify(x.card_ids.map((cardId) => ({ cardId, isPay: false }))))
        if (style === 'products') post.cardIds = x.card_ids.slice()
        break
      case 'link':
        post.linkText = x.url
        break
      case 'dual_greeting':
        add('dual_greeting_linkText', text)
        add('dual_greeting_description', caption)
        add('dual_greeting_extracted', '1')
        add('dual_greeting_imageType', x.layout)
        if (ids.length) {
          post.imageid = ids[0]
          add('dual_greeting_imageFileId', ids[0])
          add('dual_greeting_uploadedFileId', ids[0])
        }
        post.caption = post.imgCaption = ''
        post.titlePosition = 'inside'
        titleText = text = x.url
        break
      case 'questionnaire':
        add('managerTestItemId', x.questionnaire_id)
        break
      case 'socials':
        add('socialsTitle', text)
        add(
          'socialsLinks',
          JSON.stringify(
            x.links.map(({ network, url, text }, i) => ({
              id: 'socials-' + (i + 1),
              network,
              url,
              text: text || '',
            })),
          ),
        )
        text = titleText = ''
        break
      case 'image':
        post.imageid = ids[0]
        break
    }
    return { ...post, title: titleText, text }
  }
  function decode(row) {
    const style = String(row.style || '')
    const a = info(row),
      details = {}
    let text = String(row.text ?? ''),
      caption = String(row.caption ?? '')
    switch (style) {
      case 'quote': {
        const q = parseField(a.quoteData)
        details.author = q.author
        if (q.sourceText) details.source = q.sourceText
        if (q.sourceLink) details.url = q.sourceLink
        details.marks = q.marks || 'type3'
        break
      }
      case 'video':
      case 'podcast':
        if (text) details.url = playerURL(text, style)
        if (style === 'podcast')
          must(
            String(a.isOstbay) !== 'true' &&
              (!a.podcastTimeCodes || !parseField(a.podcastTimeCodes)?.length) &&
              (!a.audioDownloadAllowedFor || !parseField(a.audioDownloadAllowedFor)?.onlyRegisteredUsers),
            problem,
          )
        text = ''
        break
      case 'projects':
        details.project_ids = row.projectIds
        break
      case 'infographic': {
        const c = parseField(a.infographicData)
        details.chart_type = Object.keys(charts).find((k) => charts[k] === c.chartType)
        must(
          Array.isArray(c.columns) &&
            c.columns.length <= 24 &&
            Array.isArray(c.rows) &&
            c.rows.length <= 1000 &&
            c.columns.every((col) => fileId(col.id)) &&
            new Set(c.columns.map((col) => col.id)).size === c.columns.length,
          problem,
        )
        details.columns = c.columns.map((col) => col.title)
        details.rows = c.rows.map((row) => c.columns.map(({ id }) => String(row.cells[id] ?? '')))
        details.colors = c.chartSettings?.colorScheme || ['#1B3D9C', '#666666', '#909090']
        details.legend = c.chartSettings?.legendPosition || 'bottom'
        text = c.chartTitle || ''
        break
      }
      case 'card':
      case 'products': {
        const cards = parseField(a.cardsInfo || '[]')
        must(
          Array.isArray(cards) &&
            cards.every((c) => !c.isPay && (fileId(c.cardId) || Number.isSafeInteger(c.cardId))),
          problem,
        )
        details.card_ids = cards.length ? cards.map((c) => String(c.cardId)) : row.cardIds?.map(String)
        if (row.cardIds?.length)
          must(JSON.stringify(details.card_ids) === JSON.stringify(row.cardIds.map(String)), problem)
        break
      }
      case 'link':
        details.url = row.linkText
        break
      case 'dual_greeting':
        details.url = text
        text = a.dual_greeting_linkText
        caption = a.dual_greeting_description || ''
        details.layout = a.dual_greeting_imageType || 'wide'
        must(
          row.attachments?.length ||
            !(a.dual_greeting_imageFileId || a.dual_greeting_uploadedFileId || a.dual_greeting_imageUrl),
          problem,
        )
        break
      case 'questionnaire':
        details.questionnaire_id = String(a.managerTestItemId ?? '')
        break
      case 'socials':
        text = a.socialsTitle || ''
        details.links = parseField(a.socialsLinks).map(({ network, url, text }) => ({
          network,
          url,
          ...(text ? { text } : {}),
        }))
        break
    }
    validateExtras(style, details)
    must(typeof text === 'string' && typeof caption === 'string', problem)
    const addresses = [text, details.url, ...(details.links || []).map((l) => l.url)]
    must(
      !addresses.some(
        (s) =>
          s &&
          /[?&](?:access_token|token|key|auth|signature|x-amz-signature|x-goog-signature|longreadSign|authorization)=/i.test(
            s,
          ),
      ),
      problem,
    )
    return { text, caption, ...(Object.keys(details).length ? { details } : {}) }
  }

  // GetMany can replace an uploaded image with a container of renditions.
  // Only the single original bound to this attachment can prove its contents.
  const imageStyles = ['image', 'two_pictures', 'slider', 'dual_greeting']
  function rendition(f, type) {
    const valid = (id) => fileId(id) && !['null', 'undefined', '0'].includes(id)
    if (
      f?.type !== type ||
      f.isDeleted ||
      f.inProgress ||
      !valid(f.containerId) ||
      !valid(f.fileId) ||
      typeof f.url !== 'string'
    )
      return
    const base = 'https://files.mediiia.ru/'
    const path = f.url.startsWith(base) ? f.url.slice(base.length) : f.url
    const match = /^(postimages|projectimages)\/\d{1,8}\/([\w-]+)\/([\w-]+)\.(png|jpe?g|gif)$/i.exec(path)
    if (!match || match[1] !== type || match[2] !== f.containerId || match[3] !== f.fileId) return
    return { fileId: f.fileId, containerId: f.containerId, url: base + path }
  }
  function originalRendition(files, type) {
    if (!Array.isArray(files)) return
    const originals = files.filter((f) => f?.size === 'original')
    if (originals.length !== 1) return
    const f = originals[0]
    const original = rendition(f, type)
    if (!original) return
    if (
      type === 'projectimages' &&
      (!/\.jpe?g$/i.test(original.url) ||
        f.width !== 1140 ||
        f.height !== 1600 ||
        !files.every((img) => img?.type === type && img.containerId === f.containerId))
    )
      return
    return original
  }
  function originalImage(a) {
    if (a.isDeleted) return
    const original = originalRendition(a.files, 'postimages')
    if (original && original.containerId === a.fileContainerId) return original
  }

  // Bind a model file and poster independently. A public rendition is never
  // guessed from an ID. Some versions expose a preview URL without a file ID.
  function sources(row) {
    const items = []
    for (const a of row.attachments || []) {
      const meta = info(a)
      const model =
        row.style === 'model' &&
        (meta.source === 'models3d' ||
          /\.(?:fbx|glb)$/i.test(meta.fileName || a.text || '') ||
          a.text?.includes('/model3dpackages/'))
      const variants =
        imageStyles.includes(row.style) &&
        Array.isArray(a.files) &&
        a.files.some((f) => f?.type === 'postimages' || f?.size === 'original')
      if (variants) {
        const original = originalImage(a)
        // An ambiguous or unfinished set of variants cannot fall back to a
        // thumbnail, a container ID or an unrelated field on the attachment.
        items.push({
          key: original?.fileId ?? null,
          refs: original ? [original.url] : [],
          original,
          waiting: !original && a.files.some((f) => f?.size === 'original' && f.inProgress),
        })
        continue
      }
      const refs = Array.isArray(a.files)
        ? a.files.flatMap((f) => (typeof f === 'string' ? [f] : Object.values(f || {})))
        : []
      if (model) refs.unshift(meta.downloadURL, a.text)
      if (row.style === 'podcast') refs.unshift(a.file?.url, a.url, a.src)
      const key =
        (model && (meta.fileId || meta.packageFileId)) ||
        a.file?.fileId ||
        a.fileContainerId ||
        a.postAttachmentId
      items.push({ key: fileId(key) ? key : null, refs })
      if (model && (meta.previewUrl || fileId(meta.previewFileId))) {
        const name = fileId(meta.previewFileId) ? meta.previewFileId : 'preview-' + row.postId
        items.push({ key: name, refs: [meta.previewUrl] })
      }
    }
    return items
  }
  const allowedTypes = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    glb: 'model/gltf-binary',
    fbx: 'model/fbx',
  }
  const extOf = (name) => String(name).split('.').at(-1).toLowerCase()
  function validFile(name, mime) {
    return (
      typeof name === 'string' &&
      name.length <= 175 &&
      !/^[.]|[\\\/:*?"<>|\x00-\x1f]/.test(name) &&
      Object.hasOwn(allowedTypes, extOf(name)) &&
      allowedTypes[extOf(name)] === mime
    )
  }
  function expectedType(ref) {
    if (
      typeof ref !== 'string' ||
      !/^https:\/\/files\.mediiia\.ru\/[^\s?#\\]+\.(?:png|gif|jpe?g|mp3|wav|glb|fbx)$/i.test(ref)
    )
      return null
    return allowedTypes[extOf(ref)]
  }
  const badDownload = 'Не удалось получить файл с площадки.'
  async function downloaded(item, preview = false) {
    const src = item?.refs?.find(expectedType)
    const type = expectedType(src)
    must(type, badDownload)
    const cap = (type.startsWith('image/') ? 16 : 128) * 1024 * 1024
    const timeout = preview ? 6000 : 90000
    const res = await deadline(
      fetch(src, {
        // A freshly generated copy can replace a cached error for the same URL.
        cache: preview ? 'reload' : 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      }),
      timeout + 1000,
    )
    must(res.ok && Number(res.headers.get('content-length') || 0) <= cap, badDownload)
    const received = res.headers.get('content-type')?.split(';')[0]?.toLowerCase()
    must(
      received === type ||
        (!type.startsWith('image/') &&
          (received === 'application/octet-stream' ||
            (type === 'audio/wav' && ['audio/x-wav', 'audio/wave'].includes(received)) ||
            (type === 'audio/mpeg' && received === 'audio/mp3'))),
      badDownload,
    )
    const reader = res.body.getReader()
    const buffers = []
    let total = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        total += part.value.byteLength
        must(total <= cap, badDownload)
        buffers.push(part.value)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    const bytes = new Uint8Array(total)
    let pos = 0
    for (const part of buffers) {
      bytes.set(part, pos)
      pos += part.length
    }
    return { bytes, mime: type }
  }
  // A correct original does not guarantee that the smaller file requested by
  // the editor exists yet. Choose from this attachment's declared URLs only.
  function screenCopies(row, attachment, mounted) {
    const { files, fileContainerId } = attachment
    if (!Array.isArray(files) || !files.some((f) => f?.type === 'postimages' || f?.size === 'original'))
      return []
    const original = originalImage(attachment)
    if (!original) return null
    const sizes = new Map()
    const visible = []
    let full
    for (const f of files) {
      const first = f?.size === 'original'
      const width = first ? f.width : Number(/^w([1-9]\d{0,4})$/.exec(f?.size)?.[1])
      if (!first && !width) continue
      if (f.containerId !== fileContainerId || f.type !== 'postimages') return null
      const valid = rendition(f, 'postimages')
      const dimensions =
        (f.width == null || (Number.isInteger(width) && width > 0 && f.width === width)) &&
        (f.height == null || (Number.isInteger(f.height) && f.height > 0))
      const item = valid && dimensions ? { url: valid.url, width, height: f.height } : null
      if (first) full = item
      else {
        if (sizes.has(width)) return null
        sizes.set(width, item)
      }
      if (item && mounted.has(item.url)) visible.push(item)
      else if (
        !item &&
        typeof f.url === 'string' &&
        (mounted.has(f.url) || mounted.has('https://files.mediiia.ru/' + f.url))
      )
        return null
    }
    // Before the tab re-renders new posts there may be no <img> to inspect.
    // Approximate the editor's 1152/888 layout, including its two-column gap.
    if (visible.length) return visible
    if (extOf(original.url) === 'gif' || (!sizes.size && full?.width <= 450)) return full ? [full] : null
    if (!sizes.size) return full?.width ? null : []
    const width =
      realm.innerWidth > 1440 && realm.innerHeight > 920 ? 1152 : Math.min(888, realm.innerWidth - 20)
    const column = row.style === 'two_pictures' && realm.innerWidth > 743 ? (width - 24) / 2 : width
    const widths = [...sizes.keys()].sort((a, b) => a - b)
    const closest = widths.find((n) => n >= column * (realm.devicePixelRatio || 1)) ?? widths.at(-1)
    const chosen = sizes.get(closest)
    return chosen ? [chosen] : null
  }
  async function decodable(item) {
    const { bytes, mime } = await downloaded({ refs: [item.url] }, true)
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }))
    try {
      return (
        bitmap.width > 0 &&
        bitmap.height > 0 &&
        (item.width == null || item.width === bitmap.width) &&
        (item.height == null || item.height === bitmap.height)
      )
    } finally {
      bitmap.close()
    }
  }

  function selected(row) {
    const attachments = sources(row).map((a) => a.key)
    const base = {
      remoteId: row.postId,
      style: String(row.style || ''),
      anchor: String(row.anchorText || ''),
      color: String(row.color || ''),
      attachments,
    }
    try {
      const fields = decode(row)
      must(
        [base.style, fields.text, fields.caption, base.anchor, base.color].every((s) => s.length <= 10000),
        problem,
      )
      must(!row.buttons?.length && !(row.style === 'model' && !attachments.length), problem)
      if (row.style === 'podcast' && attachments.length) must(!fields.details?.url, problem)
      return { ...base, ...fields }
    } catch {
      return { ...base, unsupported: true, caption: '', text: '' }
    }
  }

  // The simulator uses this serializer to exercise replacement of a post.
  // Browser calls always supply the job only and cannot enable this branch.
  if (job === null && realm === null) return { encode, decode }
  return submit()
  async function submit() {
    const { location, document } = realm
    const previews = job.op === 'verify' && job.previews === true && !job.images && !job.coverDigest
    const reading = job.op === 'snapshot' || job.op === 'media' || job.op === 'title'
    const readOnly = reading || previews
    const article = (reading || job.op === 'take' || job.op === 'discard') && job.article === true
    const id = job.project
    function guard() {
      must(
        location.origin === 'https://hsedesign.ru' &&
          /^[a-f0-9]{32}$/i.test(id) &&
          (article
            ? /^\/project\/(?:[^/]+-)?([0-9a-f]{32})\/?$/i.exec(location.pathname)?.[1] === id
            : location.pathname.replace(/\/$/, '') === '/edit/' + id),
        'Вкладка открыла другую страницу. Вернитесь к черновику и нажмите значок Pereplet.',
      )
      if (!article)
        must(
          document.querySelector('#root .project-edit-longread'),
          'Откройте редактируемый лонгрид и дождитесь его загрузки.',
        )
    }
    // Only the local bytes selected for this tab cross this bridge. A buffer
    // lives in the current document, is consumed once and expires on idle.
    // No API key, account details, handles to the uploader or URLs enter it.
    const partSize = 3 * 1024 * 1024
    const slot = Symbol.for('pereplet.media.parts.v1')
    const validToken = (value) =>
      typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)
    function remove(token) {
      const pool = realm[slot]
      if (!pool?.has(token)) return
      clearTimeout(pool.get(token).timer)
      pool.delete(token)
      if (!pool.size) delete realm[slot]
    }
    function refresh(token, item) {
      clearTimeout(item.timer)
      item.timer = setTimeout(() => remove(token), 120000)
      item.timer.unref?.()
    }
    function begin(token, mode, bytes) {
      must(validToken(token), problem)
      const pool = (realm[slot] ??= new Map())
      must(!pool.has(token) && pool.size < 2, problem)
      const item = { id, article, mode, bytes, offset: 0 }
      pool.set(token, item)
      refresh(token, item)
      return item
    }
    function getBuffer(token, mode, offset) {
      const item = validToken(token) && realm[slot]?.get(token)
      must(
        item && item.id === id && item.article === article && item.mode === mode && item.offset === offset,
        conflict,
      )
      return item
    }
    async function digestOf(bytes) {
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
    }
    function encodeSlice(bytes) {
      if (bytes.toBase64) return bytes.toBase64()
      const out = []
      const length = 3 * 8192
      for (let i = 0; i < bytes.length; i += length)
        out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + length))))
      return out.join('')
    }
    function decodeSlice(value) {
      if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value)
      const bin = atob(value),
        bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      return bytes
    }
    function fragment() {
      const { op, token, offset, size, base64 } = job
      must(validToken(token), problem)
      if (op === 'discard') {
        remove(token)
        return { ok: true }
      }
      must(Number.isInteger(offset) && offset >= 0 && offset % partSize === 0, problem)
      if (op === 'take') {
        const item = getBuffer(token, 'read', offset)
        const bytes = item.bytes.subarray(offset, offset + partSize)
        must(bytes.length, problem)
        item.offset += bytes.length
        if (item.offset === item.bytes.length) remove(token)
        else refresh(token, item)
        return { ok: true, offset, base64: encodeSlice(bytes) }
      }
      must(
        !article &&
          Number.isInteger(size) &&
          size > partSize &&
          size <= 128 * 1024 * 1024 &&
          typeof base64 === 'string' &&
          base64.length <= (4 * partSize) / 3,
        problem,
      )
      const bytes = decodeSlice(base64)
      must(bytes.length === Math.min(size - offset, partSize), problem)
      const item = offset ? getBuffer(token, 'write', offset) : begin(token, 'write', new Uint8Array(size))
      must(item.bytes.length === size, problem)
      item.bytes.set(bytes, offset)
      item.offset += bytes.length
      refresh(token, item)
      return { ok: true, offset: item.offset }
    }
    async function uploadBytes(file) {
      const { name, mime, base64, token, size, digest } = file
      const cap = (mime?.startsWith('image/') ? 16 : 128) * 1024 * 1024
      must(validFile(name, mime), 'Проверьте размер и формат файла.')
      if (token) {
        const item = getBuffer(token, 'write', size)
        remove(token)
        must(
          !base64 &&
            item.bytes.length === size &&
            size <= cap &&
            /^[a-f\d]{64}$/.test(digest) &&
            (await digestOf(item.bytes)) === digest,
          conflict,
        )
        return item.bytes
      }
      must(typeof base64 === 'string' && base64.length <= 4 * Math.ceil(cap / 3), problem)
      const bytes = decodeSlice(base64)
      must(bytes.length > 0 && bytes.length <= cap, problem)
      return bytes
    }
    try {
      guard()
      if (['stage', 'take', 'discard'].includes(job.op)) return fragment()
      must(
        reading ||
          [
            'inspect',
            'upload',
            'append',
            'verify',
            'cover',
            'background',
            'replace',
            'move',
            'remove',
          ].includes(job.op),
        'Такой операции нет.',
      )
      // Use the site's loaded modules. Check stable code markers before calling
      // them. No persistent hook, patched fetch, eval, or arbitrary request method.
      let load
      const chunks = realm.webpackChunkburgundy_geography_desktop
      must(Array.isArray(chunks), changed('RUNTIME'))
      const request = [
        ['hse-draft-' + crypto.randomUUID()],
        {},
        (r) => {
          load = r
        },
      ]
      chunks.push(request)
      if (chunks.at(-1) === request) chunks.pop()
      must(typeof load === 'function' && load.m, changed('RUNTIME'))
      // Rspack renumbers factories when the site is rebuilt. Match the three
      // roles in one pass, without executing candidates or guessing on ties.
      const signatures = [
        ['API', ['.ProjectAPI=', '.Endpoints=', '/api/project/Get', '/longreads', '/geograffee']],
        ['BLOCKS', ['api/post/AddMany', 'api/post/GetMany', 'addLongReadPost', 'addManyLongReadPost']],
        ['UPLOADER', ['.BRGUploader=', '/upload/', 'uploadURL']],
      ]
      const blockMarkers = signatures[1][1]
      const candidates = []
      if (readOnly) signatures.length = 1
      const found = new Map()
      for (const [key, factory] of Object.entries(load.m)) {
        if (typeof factory !== 'function') continue
        const source = Function.prototype.toString.call(factory)
        if (
          job.op !== 'media' &&
          job.op !== 'title' &&
          !previews &&
          blockMarkers.every((marker) => source.includes(marker))
        ) {
          candidates.push({ key, source })
        }
        for (const [role, markers] of signatures) {
          if (!markers.every((marker) => source.includes(marker))) continue
          must(!found.has(role), changed(role + '-AMBIGUOUS'))
          found.set(role, key)
        }
      }
      for (const [role] of signatures) must(found.has(role), changed(role))
      must(new Set(found.values()).size === signatures.length, changed('LAYOUT'))
      function published(role, select) {
        try {
          return select(load(found.get(role)))
        } catch {
          throw new Stop(changed(role + '-EXPORT'))
        }
      }
      const { API, Endpoints, ProjectAPI, UploadFileAPI, ProjectUtils } = published('API', (m) => m || {})
      must(typeof API?.request === 'function' && typeof ProjectAPI?.Get === 'function', changed('API-EXPORT'))
      must(
        Endpoints?.longread === 'https://api.mediiia.ru/longreads' &&
          Endpoints.geograffee === 'https://api.mediiia.ru/geograffee' &&
          Endpoints.uploader === 'https://uploader.mediiia.ru',
        changed('ENDPOINTS'),
      )
      const native = !readOnly && published('BLOCKS', (m) => m.A())
      must(
        readOnly ||
          (typeof native?.addLongReadPost === 'function' &&
            native.addLongReadPost.length === 3 &&
            typeof native.addManyLongReadPost === 'function' &&
            native.addManyLongReadPost.length === 19),
        changed('BLOCKS-SIGNATURE'),
      )
      const BRGUploader = !readOnly && published('UPLOADER', (m) => m.BRGUploader)
      must(readOnly || typeof BRGUploader?.create === 'function', changed('UPLOADER-EXPORT'))
      // Optional edit methods are tied to the same module as Add. A changed
      // bundle can still be read even when no write signature is familiar.
      function editSupport() {
        if (candidates.length !== 1 || article) return {}
        const { key, source } = candidates[0]
        if (key === found.get('API') || !source.includes('api/post/Update')) return {}
        try {
          const methods = reading ? load(key).A() : native
          const matches = (fn, argc, path) =>
            source.includes(fn) &&
            (source.includes("'" + path + "'") || source.includes('"' + path + '"')) &&
            typeof methods[fn] === 'function' &&
            methods[fn].length === argc
          return {
            replace: matches('updateLongReadPost', 4, 'api/post/Update'),
            move: matches('incrementLongReadPosition', 2, '/api/post/IncrementPosition'),
            remove: matches('deleteLongReadPost', 3, 'api/post/Delete'),
          }
        } catch {
          return {}
        }
      }
      async function read(responsePromise) {
        const res = await responsePromise
        must(res.ok, 'Редактор отклонил чтение. HTTP ' + res.status + '. Проверьте вход в аккаунт.')
        return res.json()
      }
      const project = await deadline(
        read(ProjectAPI.Get({ idProject: id })),
        job.op === 'title' ? 3500 : 20000,
      )
      must(
        project?.projectId === id && /^[a-f0-9]{32}$/i.test(project.longreadId),
        'Не удалось прочитать обычный одноязычный проект.',
      )
      must((article ? [1, 10] : [0, 1, 10]).includes(project.status), 'draftStatus')
      must(!project.isPaidContent && !project.isProtected, 'draftRestricted')
      must(!project.isBilingual, 'draftBilingual')
      must(!project.isBook, 'draftBook')
      const regularViews = ['container', 'fluid', 'shadow']
      const lgid = project.longreadId
      // A missing Russian label does not mean that the draft is untitled.
      function projectTitle(card) {
        const titles = card.title === null ? [] : card.title
        must(
          Array.isArray(titles) &&
            titles.every((entry) => entry && (entry.name === null || typeof entry.name === 'string')),
          'draftMetadata',
        )
        const named = titles.filter((entry) => entry.name?.trim())
        const preferred = named.find((entry) => /^ru$/i.test(entry.lang))
        const value = preferred?.name ?? named[0]?.name ?? ''
        must(value.length <= 150, 'draftMetadata')
        return value
      }
      const title = projectTitle(project)
      if (job.op === 'title') {
        guard()
        return { ok: true, title }
      }
      // In the project-card bundle, the settings component renders into this
      // portal and owns onColorChange. Never synthesize ProjectAPI.Update: that
      // payload includes authors, tags, publication settings and other edits.
      const hex = (v) => {
        if (typeof v !== 'string') return null
        if (/^#[\da-f]{6}$/i.test(v)) return v.toLowerCase()
        if (/^#[\da-f]{3}$/i.test(v)) return '#' + [...v.slice(1).toLowerCase()].map((c) => c + c).join('')
        return null
      }
      function controls() {
        if (article) return
        const portal = document.querySelector('#lg-presentation-portal')
        if (!portal?.children?.length) return
        const found = new Map()
        // Only the mounted project settings component, never other color
        // controls (text, individual blocks, LMS). Do not traverse app state.
        for (const el of Array.from(portal.children).slice(0, 12)) {
          const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
          let node = key && el[key]
          for (let depth = 0; node && depth < 24; depth++, node = node.return) {
            const p = node.memoizedProps
            if (
              p?.project?.projectId !== id ||
              p.project.longreadId !== lgid ||
              p.project.status !== 0 ||
              p.isBilingual ||
              !regularViews.includes(p.vTYPE) ||
              !hex(p.currentColor) ||
              typeof p.hasCover !== 'boolean' ||
              typeof p.onColorChange !== 'function' ||
              typeof p.onSetProjectTags !== 'function' ||
              typeof p.toggleHideTitle !== 'function'
            )
              continue
            found.set(p.onColorChange, {
              set: p.onColorChange,
              view: p.vTYPE,
              current: hex(p.currentColor),
              hasCover: p.hasCover,
            })
          }
        }
        if (found.size === 1) return found.values().next().value
      }
      // The longread provider around this portal derives profileId from useProfile().
      // Only accept the mounted editor for this exact project AND longread. Never
      // infer the active user from an author field or export identifiers to the UI.
      function boundContext() {
        let context
        for (const el of document.querySelectorAll?.('#anchor-navigation-portal') || []) {
          const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
          let node = key && el[key]
          for (let depth = 0; node && depth < 16; depth++, node = node.return) {
            const v = node.memoizedProps?.value
            if (
              v?.projectId !== id ||
              v.longreadId !== lgid ||
              !Array.isArray(v.anchors) ||
              !Object.hasOwn(v, 'profileId') ||
              typeof v.isEditable !== 'boolean'
            )
              continue
            if (context) return { ambiguous: true }
            context = {
              profile: v.profileId,
              editable: v.isEditable && !v.disableNewPosts,
              course: v.isLMSMain || v.isLMS || v.isLMSExamEdit,
              regular: v.isLMSMain === false || v.isLMS === false,
              firstAsCover: !!v.coverContent?.firstAsCover,
            }
            break
          }
        }
        return context
      }
      // A team may also be used by a course. On HSE Design the team flag alone
      // does not identify a course. Require positive evidence of a regular editor.
      function draftAccess(p, identify = true) {
        if (article) return { reason: 'draftArticle' }
        if (p.status === 10) return { reason: 'draftLink' }
        if (p.status === 1) return { reason: 'draftPublished' }
        if (p.status !== 0) return { reason: 'draftStatus' }
        if (![p.contexts, p.teams, p.coAuthorIds, p.coAuthors].every((v) => v == null || Array.isArray(v)))
          return { reason: 'draftMetadata' }
        const view = p.projectType || p.longread?.viewType || 'container'
        const live = boundContext()
        if (live?.ambiguous) return { reason: 'draftMetadata' }
        if (live?.course || p.contexts?.some((c) => /^(?:lmsproject|lmshseproject)$/i.test(c)))
          return { reason: 'draftCourse' }
        if (
          live?.firstAsCover ||
          ['t-shape', 'fixed-ratio-large', 'fixed-ratio-small', 'animated'].includes(view)
        )
          return { reason: 'draftSlides' }
        if (!regularViews.includes(view)) return { reason: 'draftView' }
        if (live && !live.editable) return { reason: 'draftLocked' }
        if (p.coAuthorIds?.length || p.coAuthors?.length) return { reason: 'draftShared' }
        if (p.teams?.some((t) => t?.moderationType === 3) && !live?.regular && !controls())
          return { reason: 'draftTeam' }
        if (!identify) return {}
        let stored
        try {
          stored = realm.localStorage?.getItem('userId')
        } catch {
          return { reason: 'draftStorage' }
        }
        const valid = (value) => fileId(value) && !['null', 'undefined', '0'].includes(value)
        if (live && !valid(live.profile)) return { reason: 'draftProfile' }
        if (live && valid(stored) && stored !== live.profile) return { reason: 'draftAccount' }
        const userId = live?.profile || stored
        if (!valid(userId)) return { reason: 'draftProfile' }
        const owner = p.authorId || p.author?.accountId || p.creatorId
        if (owner && owner !== userId) return { reason: 'draftOwner' }
        if (!valid(stored) && !owner) return { reason: 'draftProfile' }
        return { userId }
      }
      if (!reading) {
        const { reason } = draftAccess(project, false)
        must(!reason, reason)
      }
      // Current cards group all sizes in titleImages, with a relative URL
      // and a different ID for each file. Never fall back to a thumbnail.
      function coverFiles(p) {
        const entries = Array.isArray(p.titleImages) ? p.titleImages : []
        if (entries.some((img) => img?.type === 'projectimages' || img?.size === 'original')) {
          const original = !p.titleImages_en?.length && originalRendition(entries, 'projectimages')
          return { original, variants: true, urls: original ? [original.url] : [] }
        }
        const urls = entries.map((img) => img?.url).filter((v) => expectedType(v) === 'image/jpeg')
        return { urls: [...new Set(urls)].slice(0, 6) }
      }
      async function cardState(p) {
        const panel = controls()
        const entries = p.titleImages
        const known =
          Array.isArray(entries) ||
          (Object.hasOwn(p, 'titleImages') && entries === null) ||
          (entries === undefined && panel?.hasCover === false)
        const hasPhoto = !!(entries?.length || p.titleImages_en?.length)
        // hasCover also includes a not-yet-saved local preview in the card.
        let busy = !!(panel?.hasCover && !hasPhoto)
        if (!article) {
          const selected = Array.from(document.querySelectorAll?.('input[type=file]') || []).some(
            (input) => !input.multiple && input.files?.length && input.files[0]?.type === 'image/jpeg',
          )
          busy ||= selected
        }
        if (!hasPhoto && typeof ProjectUtils?.getTitleImageOrUndefined === 'function') {
          try {
            busy ||= !!ProjectUtils.getTitleImageOrUndefined(p)
          } catch {
            busy = true
          }
        }
        const state = hasPhoto ? 'present' : busy ? 'pending' : known ? 'empty' : 'unknown'
        const raw = p.additionalInfo?.color
        const color = hex(raw)
        const cover = coverFiles(p)
        const identity = cover.original ? [cover.original] : entries
        const refs = Array.isArray(identity)
          ? identity.map((img) => [
              img?.fileId || img?.file?.fileId || null,
              String(img?.url || '').split(/[?#]/)[0],
            ])
          : []
        const fingerprint = cover.variants ? [!!cover.original, refs] : refs
        const mark = await digestOf(new TextEncoder().encode(JSON.stringify(fingerprint)))
        const idRef = cover.variants ? cover.original?.fileId : refs.map((r) => r[0]).find(fileId)
        const editable = !article && p.status === 0 && !p.isAdaptiveCard && !p.isBilingual
        return {
          state,
          mark,
          ref: idRef || null,
          jpegCount: cover.urls.length,
          ...(cover.variants ? { original: !!cover.original } : {}),
          color,
          canCover: editable && state === 'empty' && typeof UploadFileAPI?.Upload === 'function',
          canColor:
            editable &&
            panel?.view === 'container' &&
            (!raw || color === '#ffffff') &&
            panel.current === '#ffffff' &&
            !busy,
        }
      }
      const card = await cardState(project)
      const hasCoverDigest = typeof job.coverDigest === 'string' && /^[a-f0-9]{64}$/.test(job.coverDigest)
      async function checkSetting(done) {
        for (const wait of [0, 400, 900, 1700, 2900, 5000]) {
          if (wait) await delay(wait)
          guard()
          const fresh = await deadline(read(ProjectAPI.Get({ idProject: id })), 20000)
          must(
            fresh?.projectId === id &&
              !fresh.isBook &&
              !fresh.isProtected &&
              !fresh.isPaidContent &&
              !fresh.isBilingual,
            conflict,
          )
          confirmActor(fresh)
          must(fresh.longreadId === lgid && projectTitle(fresh) === title, conflict)
          const status = await cardState(fresh)
          if (!done(status)) continue
          if (job.op === 'cover' && status.original && status.ref !== job.fileId)
            return verifyCover(fresh, status.mark)
          return { ok: true, mark: status.mark }
        }
        throw new Stop(job.op === 'cover' ? 'coverUnconfirmed' : 'backgroundUnconfirmed')
      }
      async function verifyCover(p, mark) {
        const { original, urls } = coverFiles(p)
        must(original && hasCoverDigest, conflict)
        guard()
        confirmActor(p)
        const { bytes } = await downloaded({ refs: urls }).catch(() => {
          throw new Stop('coverRead')
        })
        must((await digestOf(bytes)) === job.coverDigest, 'coverMismatch')
        guard()
        confirmActor(p)
        return { ok: true, mark, verifiedCover: true }
      }
      async function changeSetting() {
        if (job.op === 'background') {
          const control = controls()
          must(
            !rows.length &&
              card.canColor &&
              control?.current === '#ffffff' &&
              control.view === 'container' &&
              /^#[\da-f]{6}$/.test(job.background) &&
              (card.color === null || card.color === '#ffffff'),
            conflict,
          )
          must(
            document.activeElement?.matches?.('input:focus,textarea:focus,[contenteditable=true]:focus') !==
              true,
            'Сохраните правки в карточке и завершите ввод.',
          )
          control.set(job.background)
          return checkSetting((next) => next.color === job.background && next.mark === card.mark)
        }
        must(job.op === 'cover' && card.canCover && fileId(job.fileId) && hasCoverDigest, conflict)
        const response = await deadline(
          UploadFileAPI.Upload({
            fileId: job.fileId,
            profileId: id,
            service: 'geography',
            entityType: 'projectimage',
          }),
          45000,
        )
        must(
          response?.ok !== false &&
            !(Number(response?.status) >= 400) &&
            !response?.error &&
            (!response?.errors || !Object.keys(response.errors).length),
          'Сайт не подтвердил загрузку обложки. Проверьте карточку проекта.',
        )
        return checkSetting((next) => {
          if (next.state !== 'present' || next.color !== card.color || next.original === false) return false
          if (next.ref === job.fileId || next.original) return true
          return (
            !next.ref &&
            next.mark !== card.mark &&
            (response?.ok === true ||
              (Number(response?.status) >= 200 && Number(response?.status) < 300) ||
              response?.success === true)
          )
        })
      }

      async function getRows() {
        const req = API.request()
          .endpoint(Endpoints.longread)
          .url('api/post/GetMany')
          .addQuery('idUser', '2')
          .addQuery('idLongread', lgid)
        // The site's own read signature, if supplied, stays in this tab.
        if (project.longreadSign) req.headers({ Sign: project.longreadSign })
        const rows = await deadline(read(req.get().send()), 20000)
        must(
          Array.isArray(rows) && rows.every((r, i) => r.longreadId === lgid && r.postId && r.position === i),
          conflict,
        )
        return rows
      }
      async function fingerprint(rows) {
        // Ignore asynchronously generated image renditions. Keep attachment identity and order.
        const fields = rows.map((r) => [
          r.postId,
          r.position,
          r.userId,
          r.title,
          r.titlePosition,
          r.isFirstLetter,
          r.isProtected,
          r.useRating,
          r.ratings,
          r.isRibbon,
          r.style,
          r.text,
          r.caption,
          r.anchorText,
          r.color,
          r.linkText,
          r.projectIds,
          r.cardIds,
          r.additionalInfo,
          r.buttons,
          r.attachments?.map((a) => [
            a.postAttachmentId,
            a.fileContainerId,
            (imageStyles.includes(r.style) && originalImage(a)?.url) || a.file?.fileId,
            a.description,
            a.additionalInfo,
          ]),
        ])
        const data = JSON.stringify([
          id,
          lgid,
          project.authorId,
          project.creatorId,
          project.projectType,
          project.status,
          card.mark,
          card.color,
          card.state,
          title,
          fields,
        ])
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
        return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
      }
      const rows = await getRows()
      const stamp = await fingerprint(rows)
      // Only a draft's owner can revise existing content. Do not copy raw
      // posts, the account ID or editor controls to the extension journal.
      function editOptions(userId) {
        const none = { replace: [], remove: [], move: false }
        if (
          article ||
          project.status !== 0 ||
          !rows.length ||
          project.isAdaptiveCard ||
          card.state === 'pending' ||
          !project.authorId ||
          userId !== project.authorId ||
          document.activeElement?.matches?.('input,textarea,[contenteditable=true]') ||
          Array.from(document.querySelectorAll?.('input[type=file]') || []).some((el) => el.files?.length) ||
          new Set(rows.map((r) => r.postId)).size !== rows.length ||
          rows.some(
            (r) =>
              !fileId(r.postId) ||
              (r.userId && r.userId !== project.authorId) ||
              r.isProtected ||
              r.isHidden ||
              r.isPaidContent ||
              r.isAnnotation ||
              r.isPinned,
          )
        )
          return none
        const methods = editSupport()
        if (!methods.move && !methods.replace && !methods.remove) return none
        const ordinary = [
          'normal',
          'medium',
          'colored',
          'quote',
          'image',
          'two_pictures',
          'slider',
          'projects',
          'link',
        ]
        const simple = rows
          .filter((r) => {
            if (
              !ordinary.includes(r.style) ||
              r.buttons?.length ||
              r.cardIds?.length ||
              r.useRating ||
              (r.ratings && Object.keys(r.ratings).length) ||
              r.isRibbon ||
              r.isFirstLetter ||
              r.loadAdditionalImage ||
              (r.titlePosition && !['inside', 'caption-bottom'].includes(r.titlePosition)) ||
              (r.title &&
                r.title !== r.text &&
                r.title !==
                  r.text
                    ?.replace?.(/<br>|<\/h3>/g, '\n')
                    .replace(/<[^>]*>/g, '')
                    .trim()) ||
              (r.style !== 'link' && r.linkText) ||
              (r.style !== 'projects' && r.projectIds?.length)
            )
              return false
            const extra = r.additionalInfo || []
            if (
              !Array.isArray(extra) ||
              new Set(extra.map((a) => a?.name)).size !== extra.length ||
              extra.some(
                (a) =>
                  !['projectId', 'quoteData', 'captionPosition', 'tagsCheckboxVisible', 'tagsIDs'].includes(
                    a?.name,
                  ),
              )
            )
              return false
            const a = info(r)
            if (
              (a.projectId && a.projectId !== id) ||
              (a.tagsIDs && a.tagsIDs !== '[]') ||
              (a.tagsCheckboxVisible && a.tagsCheckboxVisible !== 'false')
            )
              return false
            const fields = selected(r)
            if (fields.unsupported || !fields.attachments.every(fileId)) return false
            if (
              r.style === 'quote' &&
              Object.keys(parseField(a.quoteData)).some(
                (k) => !['author', 'sourceText', 'sourceLink', 'marks'].includes(k),
              )
            )
              return false
            return !(r.attachments || []).some((file) => file.description && file.description !== r.caption)
          })
          .map((r) => r.postId)
        return {
          replace: methods.replace ? simple : [],
          remove: methods.remove && rows.length > 1 ? simple : [],
          move:
            !!methods.move &&
            rows.every(
              (r) =>
                ordinary.includes(r.style) ||
                [
                  'video',
                  'podcast',
                  'infographic',
                  'card',
                  'products',
                  'dual_greeting',
                  'questionnaire',
                  'model',
                ].includes(r.style),
            ),
        }
      }
      if (reading) {
        guard()
        if (job.op === 'media') {
          must(job.stamp === stamp, conflict)
          const wantCover = job.cover === true
          must(
            wantCover
              ? Number.isInteger(job.coverIndex) && job.coverIndex >= 0 && job.coverIndex < card.jpegCount
              : fileId(job.fileId),
            conflict,
          )
          const item = wantCover
            ? { refs: [coverFiles(project).urls[job.coverIndex]] }
            : rows.flatMap(sources).find((a) => a.key === job.fileId)
          const { bytes, mime } = await downloaded(item)
          guard()
          if (job.token && bytes.length > partSize) {
            const digest = await digestOf(bytes)
            guard()
            begin(job.token, 'read', bytes)
            return { ok: true, fragmented: true, size: bytes.length, mime, digest }
          }
          return { ok: true, base64: encodeSlice(bytes), mime }
        }
        const { userId, reason } = draftAccess(project)
        must(rows.length <= 1000 && new Set(rows.map((r) => r.postId)).size === rows.length, conflict)
        const blocks = rows.map((r) => {
          must(
            fileId(r.postId) && [r.anchorText, r.color, r.style].every((v) => String(v || '').length <= 1000),
            conflict,
          )
          return selected(r)
        })
        const modelEndpoint = /^https:\/\/api\.mediiia\.ru\/?$/.test(Endpoints.gateway || '')
        return {
          ok: true,
          stamp,
          title,
          count: rows.length,
          writable: !reason,
          status: project.status,
          blocks,
          ...(reason ? { readOnlyReason: reason } : { edits: editOptions(userId) }),
          modelEndpoint,
          card,
        }
      }
      if (job.op === 'inspect') {
        must(
          rows.length === 0,
          'В лонгриде уже есть блоки (' + rows.length + '). Импорт возможен только в пустой черновик.',
        )
        return { ok: true, stamp, title, count: 0 }
      }
      must(job.stamp === stamp && job.count === rows.length, conflict)
      if (job.op === 'verify' && !job.images && !job.coverDigest && !job.previews)
        return { ok: true, count: rows.length, stamp }
      guard()
      const { userId, reason } = draftAccess(project)
      must(!reason, reason)
      // Preparing a large upload or waiting for the first 3D post can span
      // a profile switch. Check the actor again after those asynchronous gaps.
      function confirmActor(p) {
        const access = draftAccess(p)
        must(!access.reason, access.reason)
        must(access.userId === userId, 'draftAccount')
      }
      // Only after the last write. Retrying this step can never add a post
      // or resume an upload. Volatile screen files are not proof of identity.
      async function verifyPreviews() {
        const accepted = new Map()
        const restored = new Set()
        const verifyEditor = () => {
          guard()
          confirmActor(project)
        }
        let current = rows
        let failed
        for (const wait of [0, 500, 1300, 3000]) {
          if (wait) {
            await delay(wait)
            verifyEditor()
            current = await getRows()
            must((await fingerprint(current)) === stamp, conflict)
          }
          verifyEditor()
          const mounted = new Map()
          for (const img of document.querySelectorAll?.('#root .project-edit-longread img') || []) {
            const url = img.currentSrc || img.src
            if (!mounted.has(url)) mounted.set(url, [])
            mounted.get(url).push(img)
          }
          const work = []
          let skipped = 0
          for (const row of current) {
            if (!imageStyles.includes(row.style)) continue
            for (const [index, a] of (row.attachments || []).entries()) {
              const copies = screenCopies(row, a, mounted)
              if (copies?.length === 0) skipped++
              else work.push({ copies, position: row.position + 1, number: index + 1 })
            }
          }
          async function checkCopy(item) {
            verifyEditor()
            const key = item.url
            const identity = JSON.stringify([key, item.width, item.height])
            if (!accepted.has(identity))
              accepted.set(
                identity,
                deadline(decodable(item), 9000).catch(() => false),
              )
            if (!(await accepted.get(identity))) return false
            for (const img of mounted.get(key) || []) {
              verifyEditor()
              if (
                !img.isConnected ||
                (img.currentSrc || img.src) !== key ||
                !img.complete ||
                img.naturalWidth
              )
                continue
              // Retry a failed, exact src in place. Never replace a URL, edit
              // a responsive source, reload the page or touch the post model.
              const src = img.getAttribute('src')
              if (!src || img.srcset || img.src !== key || restored.has(img)) return false
              try {
                img.setAttribute('src', src)
                await deadline(img.decode(), 4000)
              } catch {
                return false
              }
              if (!img.naturalWidth || !img.naturalHeight || (img.currentSrc || img.src) !== key) return false
              restored.add(img)
            }
            return true
          }
          let index = 0
          async function worker() {
            while (index < work.length) {
              const task = work[index++]
              if (!task.copies) continue
              task.ready = true
              for (const item of task.copies) {
                if (!(await checkCopy(item))) task.ready = false
              }
            }
          }
          await Promise.all(Array.from({ length: Math.min(3, work.length) }, worker))
          verifyEditor()
          failed = work.find((task) => !task.ready)
          if (!failed) return { checked: work.length, skipped, restored: restored.size }
          for (const [key, result] of accepted) if (!(await result)) accepted.delete(key)
        }
        throw new Stop('previewPending:' + failed.position + ':' + failed.number)
      }
      if (previews) {
        return { ok: true, count: rows.length, stamp, previews: await verifyPreviews() }
      }
      const orderError = 'Не удалось сверить порядок вложений. Проверьте черновик.'
      // Check each changed ID in its own position. Only a digest of the pinned
      // local file is accepted. Neither thumbnails nor image URLs cross the bridge.
      async function verifyImages(files, uploaded, digests) {
        const keys = files.map((item) => item.key)
        must(
          Array.isArray(uploaded) &&
            uploaded.length === files.length &&
            files.length > 0 &&
            files.length <= 15 &&
            uploaded.every(fileId) &&
            new Set(uploaded).size === uploaded.length &&
            Array.isArray(digests) &&
            digests.length === files.length &&
            keys.every(fileId) &&
            new Set(keys).size === keys.length &&
            files.every(
              (item, i) =>
                item.key === uploaded[i] ||
                (!uploaded.includes(item.key) &&
                  item.original?.fileId === item.key &&
                  /^[a-f0-9]{64}$/.test(digests[i])),
            ),
          orderError,
        )
        for (const [i, item] of files.entries()) {
          if (item.key === uploaded[i]) continue
          guard()
          confirmActor(project)
          const { bytes } = await downloaded(item)
          must((await digestOf(bytes)) === digests[i], orderError)
        }
        guard()
        confirmActor(project)
        return keys
      }
      if (job.op === 'verify' && job.coverDigest) {
        return { ...(await verifyCover(project, card.mark)), count: rows.length, stamp }
      }
      if (job.op === 'verify') {
        const saved = rows.at(-1)
        must(saved && saved.postId === job.images.remoteId && imageStyles.includes(saved.style), conflict)
        const images = await verifyImages(sources(saved), job.images.ids, job.images.digests)
        return { ok: true, count: rows.length, stamp, images }
      }
      // A receipt only tells us when to re-read the actual posts. It never
      // substitutes for checking IDs, content, attachments and order.
      async function changePost(patch) {
        const edits = editOptions(userId)
        const position = rows.findIndex((r) => r.postId === job.remoteId)
        must(position >= 0, conflict)
        guard()
        const response = await deadline(
          new Promise((resolve, reject) => {
            const fail = () => reject(new Stop('Редактор не подтвердил правку. Сверьте блок с черновиком.'))
            const done = (result) => {
              if (result?.error || result?.errors || result?.ok === false || Number(result?.status) >= 400)
                fail()
              else resolve(true)
            }
            if (job.op === 'move') {
              must(
                edits.move &&
                  Number.isSafeInteger(job.to) &&
                  job.to >= 0 &&
                  job.to < rows.length &&
                  job.to !== position,
                conflict,
              )
              // The drag handler sends destination.index - source.index.
              native.incrementLongReadPosition(job.remoteId, job.to - position).then(done, fail)
            } else if (job.op === 'remove') {
              must(job.confirmRemove === true && edits.remove.includes(job.remoteId), conflict)
              native.deleteLongReadPost(job.remoteId, done, fail)
            } else {
              must(job.op === 'replace' && edits.replace.includes(job.remoteId), conflict)
              const old = rows[position]
              const files = sources(old)
              must(
                patch.style === old.style &&
                  files.length === job.block.ids.length &&
                  files.every(({ key }, i) => key === job.block.ids[i]),
                conflict,
              )
              // Preserve the saved file objects in this tab. The extension can
              // supply a new caption, never a URL or an attachment descriptor.
              const attachments = (old.attachments || []).map((a) =>
                old.style === 'image' ? { ...a, description: patch.caption } : a,
              )
              const additionalInfo = (old.additionalInfo || []).map(({ name, value }) => ({
                name,
                value: name === 'quoteData' && old.style === 'quote' ? info(patch).quoteData : value,
              }))
              const post = {
                postId: old.postId,
                longreadId: lgid,
                position,
                style: old.style,
                userId: project.authorId,
                title: old.title ? patch.title : '',
                text: patch.text,
                caption: patch.caption,
                titlePosition:
                  patch.caption === (old.caption || '') && old.titlePosition
                    ? old.titlePosition
                    : patch.titlePosition,
                color: patch.color,
                anchorText: patch.anchorText,
                projectIds: patch.projectIds,
                additionalInfo,
                attachments,
                buttons: [],
                cardIds: [],
                isFirstLetter: false,
                useRating: false,
                ratings: {},
                isRibbon: false,
                ...(old.style === 'link' ? { linkText: patch.linkText } : {}),
              }
              native.updateLongReadPost('', post, done, fail)
            }
          }),
          45000,
        )
        return { ok: response }
      }
      if (job.op === 'move' || job.op === 'remove') return await changePost()
      if (['cover', 'background'].includes(job.op)) return await changeSetting()
      if (job.op === 'upload') {
        const { mime, name } = job.file
        if (job.cover) must(card.canCover && mime === 'image/jpeg', conflict)
        const bytes = await uploadBytes(job.file)
        guard()
        confirmActor(project)
        const file = new File([bytes], name, { type: mime })
        let uploader
        const host = document.createElement('div')
        try {
          const uploaded = await deadline(
            new Promise((resolve, reject) => {
              uploader = BRGUploader.create(() => host, resolve)
              uploader.uppy.on('upload-error', () => reject(new Stop('Сервер отклонил файл.')))
              uploader.uppy.on('error', () => reject(new Stop('Не удалось загрузить файл.')))
              uploader.upload(file)
            }),
            120000,
          )
          must(fileId(uploaded), 'Загрузчик не вернул идентификатор файла.')
          return { ok: true, fileId: uploaded }
        } finally {
          uploader?.uppy?.close?.()
        }
      }
      const { style, text, anchor, caption, color, ids, format = 'plain' } = job.block
      const html = format === 'html' && style === 'normal'
      let titleText = text
      if (html) {
        const stack = []
        must(typeof text === 'string' && text.length <= 2400, 'Проверьте длину HTML.')
        titleText = ''
        for (const [i, t] of text
          .split(
            /(<\/?(?:h3|b|strong|em|i)>|<br>|<\/(?:a|span)>|<span style=" *(?:font-weight *: *[1-9]00|background(?:-color)? *: *#[a-fA-F0-9]{6}) *;? *">|<a href="https:\/\/[^\s\x00-\x1f\x7f<>"'\\]+?"(?: target="_blank" rel="(?:noopener noreferrer|noreferrer noopener)")?>)/g,
          )
          .entries()) {
          if (!(i % 2)) {
            must(
              !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]|&(?:#|[A-Za-z][A-Za-z0-9]*;)/.test(t),
              'Недопустимый HTML.',
            )
            titleText += t
          } else if (t === '<br>') titleText += '\n'
          else if (t.startsWith('</')) {
            const last = stack.pop()
            must(
              last && last.tag === t.slice(2, -1) && titleText.slice(last.start).trim(),
              'Проверьте парные теги HTML.',
            )
            if (t === '</h3>') titleText += '\n'
          } else {
            const tag = t.slice(1, -1).split(' ')[0]
            if (tag === 'a') {
              const href = t.split('"')[1]
              let url
              try {
                url = new URL(href)
              } catch {
                throw new Stop('Проверьте ссылку HTTPS.')
              }
              must(
                /^https:\/\/[^/?#@\s]+(?:[/?#]|$)/u.test(href) &&
                  url.protocol === 'https:' &&
                  url.hostname &&
                  !url.username &&
                  !url.password &&
                  !/&(?:#|[A-Za-z][A-Za-z0-9]*;)/u.test(href),
                'Проверьте ссылку HTTPS.',
              )
            }
            must(
              (tag !== 'h3' || !stack.length) && !stack.some((a) => a.tag === tag),
              'Неверная вложенность тегов.',
            )
            stack.push({ tag, start: titleText.length })
          }
        }
        must(!stack.length && titleText.trim(), 'Пустой или незавершённый HTML.')
        titleText = titleText.trim()
      }
      const x = job.block.details || {},
        names = job.block.names || [],
        sizes = job.block.sizes || []
      const styles = [
        'normal',
        'medium',
        'colored',
        'quote',
        'image',
        'slider',
        'two_pictures',
        'podcast',
        'video',
        'projects',
        'infographic',
        'card',
        'products',
        'link',
        'dual_greeting',
        'questionnaire',
        'socials',
        'model',
      ]
      const multi = style === 'slider' || style === 'two_pictures'
      const textBlock = ['normal', 'medium', 'colored', 'quote', 'link', 'dual_greeting'].includes(style)
      must(
        styles.includes(style) &&
          (format === 'plain' || html) &&
          Array.isArray(ids) &&
          ids.every(fileId) &&
          plain(anchor, 60, true) &&
          plain(caption, 200, true) &&
          plain(titleText, style === 'normal' ? 2400 : 800, true) &&
          (colorStyles.includes(style)
            ? /^#[0-9a-f]{6}$/i.test(color)
            : style === 'dual_greeting'
              ? color === 'black'
              : color === 'white'),
        'Недопустимый формат блока.',
      )
      must(
        textBlock
          ? titleText.trim()
          : ['socials', 'infographic'].includes(style)
            ? text.length <= 200
            : !text,
        problem,
      )
      must(style !== 'quote' || text.length >= 10, problem)
      must(
        !caption || ['image', 'slider', 'two_pictures', 'projects', 'dual_greeting'].includes(style),
        problem,
      )
      must(style !== 'dual_greeting' || text.length <= 240, problem)
      must(
        multi
          ? ids.length >= 2 && ids.length <= (style === 'slider' ? 15 : 2)
          : style === 'image'
            ? ids.length === 1
            : style === 'dual_greeting'
              ? ids.length <= 1
              : style === 'podcast'
                ? x.url
                  ? !ids.length
                  : ids.length >= 1 && ids.length <= 30
                : style === 'model'
                  ? ids.length === 1 || ids.length === 2
                  : !ids.length,
        'Проверьте число вложений.',
      )
      if (style === 'socials' || style === 'model')
        must(!rows.some((r) => r.style === style), 'В проекте уже есть такой блок.')
      if (style === 'model' || style === 'podcast') {
        must(
          Array.isArray(names) &&
            names.length === ids.length &&
            names.every((name) => validFile(name, allowedTypes[extOf(name)])) &&
            Array.isArray(sizes) &&
            (!sizes.length ||
              (sizes.length === ids.length &&
                sizes.every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 134217728))),
          problem,
        )
        if (style === 'podcast')
          must(
            names.every((s) => /\.(mp3|wav)$/i.test(s)),
            problem,
          )
        else {
          must(/^https:\/\/api\.mediiia\.ru\/?$/.test(Endpoints.gateway || ''), changed('MODEL-ENDPOINT'))
          must(
            /\.(glb|fbx)$/i.test(names[0]) &&
              (!names[1] || (/\.(png|jpe?g)$/i.test(names[1]) && (!sizes[1] || sizes[1] <= 10485760))),
            problem,
          )
        }
      }
      const position = rows.length
      const post = encode(job.block, id, titleText)
      if (job.op === 'replace') return await changePost(post)
      const attachments = ids.map((id) => ({ id, text: '', caption: '' }))
      guard()
      const result = await deadline(
        new Promise((resolve, reject) => {
          const fail = () => reject(new Stop('Редактор не подтвердил добавление блока.'))
          const done = (result) => {
            if (result?.error || result?.errors || Number(result?.status) >= 400) fail()
            else resolve(result)
          }
          if (multi) {
            native.addManyLongReadPost(
              attachments,
              userId,
              lgid,
              false,
              '',
              '',
              'white',
              position,
              undefined,
              undefined,
              style,
              caption,
              post.titlePosition,
              anchor,
              false,
              done,
              fail,
              false,
              post.additionalInfo,
            )
          } else {
            native.addLongReadPost(
              {
                id: userId,
                lgid,
                num: position,
                isFL: false,
                useRating: false,
                ratings: {},
                ...post,
              },
              done,
              fail,
            )
          }
        }),
        45000,
      )
      const clean = (s) =>
        String(s ?? '')
          .normalize('NFC')
          .replace(/\s+/gu, ' ')
          .trim()
      const markup = (s) =>
        html
          ? clean(
              String(s ?? '')
                .replace(/<br\s*\/?>/gi, '<br>')
                .replace(/<(\/?)strong>/gi, '<$1b>')
                .replace(/<(\/?)i>/gi, '<$1em>')
                .replace(/&nbsp;/gi, ' '),
            )
          : clean(s)
      const stable = (s) =>
        Array.isArray(s)
          ? s.map(stable)
          : s && typeof s === 'object'
            ? Object.fromEntries(
                Object.keys(s)
                  .sort()
                  .map((k) => [k, stable(s[k])]),
              )
            : s
      const confirmedId =
        result?.postId ||
        result?.data?.postId ||
        result?.data?.data?.postId ||
        result?.id ||
        result?.data?.id ||
        (typeof result === 'string' ? result : '')
      const mismatch =
        'Содержимое блока отличается от плана. Проверьте текст, вложения и настройки в черновике.'
      let verifiedImages
      async function verifyPost(count) {
        for (const wait of [0, 650, 1600, 3200, 5000]) {
          if (wait) await delay(wait)
          guard()
          const next = await getRows()
          must(
            next.length >= position &&
              next.length <= position + 1 &&
              (await fingerprint(next.slice(0, position))) === stamp,
            conflict,
          )
          if (next.length === position) continue
          const saved = next[position]
          must(
            saved.style === style &&
              (!colorStyles.includes(style) || saved.color?.toLowerCase() === color.toLowerCase()),
            conflict,
          )
          if (style === 'model') must(fileId(confirmedId) && saved.postId === confirmedId, conflict)
          const found = sources(saved)
          if (found.length !== count) continue
          const fields = decode(saved)
          must(
            markup(fields.text) === markup(text) &&
              clean(fields.caption) === clean(caption) &&
              clean(saved.anchorText) === clean(anchor) &&
              JSON.stringify(stable(fields.details || {})) === JSON.stringify(stable(x)),
            mismatch,
          )
          if (imageStyles.includes(style)) {
            if (found.some((item) => item.waiting)) continue
            if (found.some((item, i) => item.key !== ids[i]))
              verifiedImages = await verifyImages(found, ids, job.block.digests)
          } else {
            for (let i = 0; i < count; i++) {
              const a = saved.attachments?.[i]
              if (found[i].key === ids[i] || a?.fileContainerId === ids[i] || a?.file?.fileId === ids[i])
                continue
              // The model service may expose package and preview URLs instead of upload IDs.
              must(style === 'model' && /^[a-f0-9]{64}$/.test(job.block.digests?.[i]), orderError)
              const { bytes } = await downloaded(found[i])
              must((await digestOf(bytes)) === job.block.digests[i], orderError)
            }
          }
          return next
        }
        throw new Stop('Блок пока не появился целиком. Проверьте черновик вручную перед повтором.')
      }
      let next = await verifyPost(style === 'model' ? 0 : ids.length)
      if (style === 'model') {
        for (let i = 0; i < ids.length; i++) {
          // Each request may change the remote draft even if the response is lost.
          // Never repeat a POST on timeout. A fresh snapshot reconciles the journal.
          guard()
          confirmActor(project)
          const payload = { projectId: id, fileId: ids[i], fileName: names[i] }
          if (!i) Object.assign(payload, { postId: confirmedId, additionalData: {} })
          const response = await deadline(
            API.request()
              .endpoint(Endpoints.gateway)
              .url(i ? 'metaverse/api/Model/SetPreview' : 'metaverse/api/Model/AddPackage')
              .post()
              .body(payload)
              .send(),
            45000,
          )
          must(response.ok, 'Редактор создал блок 3D. Проверьте привязку файла и превью перед продолжением.')
          next = await verifyPost(i + 1)
        }
      }
      return {
        ok: true,
        count: next.length,
        stamp: await fingerprint(next),
        ...(verifiedImages ? { images: verifiedImages } : {}),
      }
    } catch (e) {
      return {
        ok: false,
        error:
          e instanceof Stop ? e.message : 'Редактор не подтвердил запись. Проверьте черновик и соединение.',
      }
    }
  }
}
