import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture, id } from './fixture.mjs'
import { hash } from '../extension/bytes.mjs'
import { planTransfer, execute, inspectResume, verifyDraft } from '../extension/transfer.mjs'
import { explain, setLanguage } from '../extension/i18n.mjs'

const origin = 'https://files.mediiia.ru/'
const names = ['field.png', 'print.png']
const raw = (name) => readFileSync(new URL('../examples/' + name, import.meta.url))
const assets = await Promise.all(names.map(async (name) => ({ name, copy: await hash(raw(name)) })))
const pair = { type: 'pair', files: names }
const image = { type: 'image', files: [names[0]] }
const png = (data) => new Response(data, { headers: { 'Content-Type': 'image/png' } })
const reply = (width) => png(String(width))
const missing = () => new Response(null, { status: 404 })

async function setup({ blocks = [image], response, change, images = [], decode, storage, onWait } = {}) {
  const previews = [],
    originals = [],
    waits = [],
    reads = [],
    log = []
  const local = {
    head: 'a'.repeat(40),
    library_id: 'works',
    project_id: 'example',
    revision: 'b'.repeat(64),
    changed: [],
    validation: { valid: true, assets },
    meta: { title: 'Тест' },
    blocks: blocks.map((b, i) => ({ ...b, id: 'b' + i })),
  }
  const f = fixture({
    images,
    storage,
    setTimeout(call, ms) {
      if (![500, 1300, 3000].includes(ms)) return setTimeout(call, ms)
      waits.push(ms)
      onWait?.(f, ms)
      return setTimeout(call, 0)
    },
    mutate(row) {
      for (const a of row.attachments) {
        const index = Number(a.fileContainerId.slice(4))
        const containerId = String(index).padStart(32, '0')
        a.fileContainerId = containerId
        a.files = [450, 1800, 0, 900, 2304].map((w) => {
          const width = w || 3000,
            height = width / 2
          const fileId = 'image' + index + '_' + (w ? width + 'x' + height : 'orig')
          return {
            width,
            height,
            type: 'postimages',
            containerId,
            fileId,
            size: w ? 'w' + width : 'original',
            url: 'postimages/2/' + containerId + '/' + fileId + '.png',
          }
        })
        change?.(a, index)
      }
    },
    fetch(url, options) {
      reads.push(url)
      const [, index, variant] = /image(\d+)_(orig|\d+x\d+)\.(?:png|gif)$/.exec(url)
      if (url.endsWith('.gif')) return new Response('3000', { headers: { 'Content-Type': 'image/gif' } })
      if (variant === 'orig') {
        originals.push(url)
        return png(raw(f.uploads[Number(index) - 1]))
      }
      previews.push({ index: Number(index), width: parseInt(variant), url, options })
      return response ? response(previews.at(-1), f, previews) : reply(parseInt(variant))
    },
    async createImageBitmap(blob) {
      if (decode) return decode(blob)
      const width = Number(await blob.text())
      if (!width) throw Error('not decodable')
      return { width, height: width / 2, close() {} }
    },
  })
  const editor = {
    id,
    model: false,
    async send(job) {
      const result = await f.send(job)
      if (!result.ok) throw Error(result.error)
      return result
    },
  }
  const io = {
    editor,
    local: async () => structuredClone(local),
    asset: async (_, name) => ({ name, mime: 'image/png', base64: raw(name).toString('base64') }),
    record: async (job, event, state, common) => {
      log.push({ event, state, common })
      return { version: job.version + 1 }
    },
  }
  const { job } = await planTransfer({ editor, local, kind: 'push' })
  const verify = async () => {
    const before = await editor.send({ op: 'snapshot' })
    return editor.send({ op: 'verify', stamp: before.stamp, count: before.count, previews: true })
  }
  return { f, job, io, verify, previews, originals, log, waits, reads }
}

test('Доступные оригиналы и две временные 404 у изображения и в паре. Повторяются только чтения копий', async () => {
  const failed = new Set()
  const x = await setup({
    blocks: [{ type: 'text', text: 'Введение' }, image, { type: 'text', text: 'Текст' }, pair],
    response({ index, width }) {
      if (index !== 2 && !failed.has(index)) {
        failed.add(index)
        return missing()
      }
      return reply(width)
    },
  })
  await execute(x.job, x.io)
  assert.deepEqual(
    x.previews.map((r) => [r.index, r.width]),
    [
      [1, 1800],
      [2, 900],
      [3, 900],
      [1, 1800],
      [3, 900],
    ],
  )
  assert.equal(x.originals.length, 3)
  assert.deepEqual(x.f.uploads, ['field.png', 'field.png', 'print.png'])
  assert.equal(x.f.rows.length, 4)
  assert.equal(x.job.state, 'done')
  assert.equal(x.job.body.previews.checked, 3)
  for (const { options } of x.previews) {
    assert.equal(options.cache, 'reload')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
  }
  assert.doesNotMatch(JSON.stringify([x.job, x.log]), /files\.mediiia|postimages|image1_1800x/)
})

test('Постоянная 404 оставляет перенос на паузе. После восстановления копии проверка не добавляет блок повторно', async () => {
  let offline = true
  const x = await setup({
    blocks: [pair],
    response: ({ index, width }) => (index === 2 && offline ? missing() : reply(width)),
  })
  await assert.rejects(execute(x.job, x.io), { message: 'previewPending:1:2' })
  assert.equal(x.job.state, 'paused')
  assert.equal(x.job.body.confirmed, 1)
  assert.equal(x.job.body.pending, null)
  assert.deepEqual(x.waits, [500, 1300, 3000])
  assert.ok(x.log.every((x) => !x.common))
  assert.equal(x.previews.filter((r) => r.index === 1).length, 1)
  assert.ok(x.previews.filter((r) => r.index === 2).length >= 2)
  offline = false
  const inspected = await inspectResume(x.job, x.io)
  assert.equal(inspected.observed.body.cursor, 1)
  await execute(x.job, x.io)
  assert.equal(x.job.state, 'done')
  assert.equal(x.f.log.filter((x) => x === 'add').length, 1)
  assert.deepEqual(x.f.uploads, names)
  assert.equal(x.originals.length, 2)
})

test('200 с повреждёнными байтами или неверными размерами не считается готовой картинкой', async () => {
  let calls = 0
  const x = await setup({
    response: ({ width }) => (++calls === 1 ? png('broken') : calls === 2 ? reply(220) : reply(width)),
  })
  await execute(x.job, x.io)
  assert.equal(calls, 3)
  assert.equal(x.job.state, 'done')
})

test('Приоритет у фактического адреса из редактора. Обновляется только сломанный элемент этого вложения', async () => {
  const images = []
  let writes = 0
  const x = await setup({
    images,
    change(a) {
      const file = a.files.find((f) => f.size === 'w450')
      const src = origin + file.url
      const broken = {
        src,
        currentSrc: src,
        srcset: '',
        naturalWidth: 0,
        naturalHeight: 0,
        complete: true,
        isConnected: true,
        getAttribute: (key) => (key === 'src' ? src : null),
        setAttribute(key, value) {
          assert.equal(key, 'src')
          assert.equal(value, src)
          writes++
          this.naturalWidth = 450
          this.naturalHeight = 225
        },
        decode: async () => {},
      }
      images.push(
        broken,
        { ...broken, naturalWidth: 450, naturalHeight: 225 },
        { ...broken, currentSrc: 'https://example.org/pixel.png' },
      )
    },
  })
  await execute(x.job, x.io)
  assert.equal(x.previews.length, 1)
  assert.equal(x.previews[0].width, 450)
  assert.equal(writes, 1)
  assert.equal(x.job.body.previews.restored, 1)
  const before = JSON.stringify(x.f.rows)
  const result = await x.verify()
  assert.equal(result.previews.restored, 0)
  assert.equal(writes, 1)
  assert.equal(JSON.stringify(x.f.rows), before)
})

test('Ожидание генерации сверяет тот же блок, профиль и контейнер перед повтором', async () => {
  const pending = (a) => {
    a.files.find((f) => f.size === 'w1800').inProgress = true
  }
  const x = await setup({
    change: pending,
    onWait(f) {
      f.rows[0].attachments[0].files.find((f) => f.size === 'w1800').inProgress = false
    },
  })
  await execute(x.job, x.io)
  assert.deepEqual(x.waits, [500])
  assert.equal(x.previews.length, 1)
  const y = await setup({
    change: pending,
    onWait(f) {
      f.rows[0].caption = 'Изменена вручную'
    },
  })
  await assert.rejects(execute(y.job, y.io), /Проект изменился/)
  assert.equal(y.previews.length, 0)
  assert.equal(y.job.state, 'paused')
  let actor = 'author-demo'
  const z = await setup({
    change: pending,
    storage: { getItem: () => actor },
    onWait() {
      actor = 'other'
    },
  })
  await assert.rejects(execute(z.job, z.io), { message: 'draftOwner' })
  assert.equal(z.previews.length, 0)
})

test('Для отдельной проверки достаточно интерфейса чтения, без модуля записи блоков', async () => {
  const { f, job, io } = await setup()
  await execute(job, io)
  const view = fixture({
    unknown: true,
    fetch: () => reply(1800),
    createImageBitmap: async () => ({ width: 1800, height: 900, close() {} }),
  })
  view.rows.push(...structuredClone(f.rows))
  const { stamp, count } = await view.send({ op: 'snapshot' })
  const checked = await view.send({ op: 'verify', stamp, count, previews: true })
  assert.deepEqual(checked.previews, { checked: 1, skipped: 0, restored: 0 })
  assert.deepEqual(view.log, ['project', 'read', 'project', 'read'])
  assert.deepEqual(view.uploads, [])
})

test('Изменение адреса вкладки во время запроса исключает повтор и завершение', async () => {
  const x = await setup({
    response({ width }, f) {
      f.location.pathname = '/edit/' + 'b'.repeat(32)
      return reply(width)
    },
  })
  await assert.rejects(execute(x.job, x.io), /Вкладка открыла другую страницу/)
  assert.equal(x.job.state, 'paused')
  assert.equal(x.previews.length, 1)
  assert.equal(x.f.uploads.length, 1)
})

test('Нельзя читать чужой, подписанный или неоднозначный адрес под видом уменьшенной копии', async () => {
  for (const change of [
    (f) => {
      f.url = 'https://example.org/' + f.url
    },
    (f) => {
      f.url += '?token=private'
    },
    (f) => {
      f.fileId = 'another'
    },
    (f) => {
      f.containerId = 'another'
    },
    (f) => {
      f.isDeleted = true
    },
    (f) => {
      f.width = 1
    },
    (f, a) => a.files.push({ ...f }),
  ]) {
    const x = await setup({
      change: (a) =>
        change(
          a.files.find((f) => f.size === 'w1800'),
          a,
        ),
    })
    await assert.rejects(execute(x.job, x.io), { message: 'previewPending:1:1' })
    assert.deepEqual(x.reads, x.originals)
    assert.equal(x.originals.length, 1)
    assert.equal(x.job.state, 'paused')
  }
})

test('Запросы ограничены тремя одновременно, битые ответы не доходят до декодера', async () => {
  let peak = 0,
    active = 0,
    closed = 0
  const x = await setup({
    blocks: [image, pair, image, pair],
    async response({ index, width }, _, requests) {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 1))
      active--
      if (requests.filter((x) => x.index === index).length === 1) {
        if (index === 1) return new Response('body', { headers: { 'content-type': 'text/html' } })
        if (index === 2)
          return new Response('body', {
            headers: { 'content-type': 'image/png', 'content-length': 17 * 1024 * 1024 },
          })
        if (index === 3) throw Error('private-detail')
      }
      return reply(width)
    },
    async decode(blob) {
      const width = Number(await blob.text())
      return {
        width,
        height: width / 2,
        close() {
          closed++
        },
      }
    },
  })
  const events = []
  await execute(x.job, { ...x.io, progress: (e) => events.push(e.phase) })
  assert.equal(peak, 3)
  assert.equal(x.previews.length, 9)
  assert.equal(closed, 6)
  assert.ok(events.includes('checkingImages'))
  assert.equal(x.job.body.previews.checked, 6)
})

test('Ручная проверка GIF читает объявленный оригинал. После публикации повтор запрещён', async () => {
  const x = await setup()
  await execute(x.job, x.io)
  const a = x.f.rows[0].attachments[0],
    file = a.files.find((f) => f.size === 'original')
  file.url = file.url.replace('.png', '.gif')
  const snapshot = () => x.io.editor.send({ op: 'snapshot' })
  const before = await snapshot()
  assert.deepEqual(await verifyDraft(x.io.editor, before), { checked: 1, restored: 0, skipped: 0 })
  assert.equal(x.reads.at(-1), origin + file.url)
  const n = x.reads.length
  x.f.project.status = 1
  await assert.rejects(verifyDraft(x.io.editor, await snapshot()), { message: 'draftPublished' })
  assert.equal(x.reads.length, n)
})

test('Для завершения нужна квитанция обо всех картинках без адресов и служебных полей', async () => {
  const screen = {
    stamp: 'abc',
    count: 1,
    writable: true,
    blocks: [{ style: 'two_pictures', attachments: ['one', 'two'] }],
  }
  const check = (previews) =>
    verifyDraft({ send: async () => ({ stamp: screen.stamp, count: 1, previews }) }, screen)
  const valid = { checked: 2, restored: 0, skipped: 0 }
  assert.deepEqual(await check({ ...valid, private: 'detail' }), valid)
  for (const invalid of [
    undefined,
    { ...valid, checked: 1 },
    { ...valid, checked: 3, skipped: -1 },
    { ...valid, restored: '1' },
  ]) {
    await assert.rejects(check(invalid), { message: 'uncertain' })
  }
})

test('Ошибка изображения указывает безопасные номера блока и вложения на обоих языках', () => {
  globalThis.document = { documentElement: {} }
  try {
    for (const locale of ['ru', 'en']) {
      setLanguage(locale)
      const message = explain(Error('previewPending:4:2'))
      assert.match(message, locale === 'ru' ? /Блок 4, изображение 2/ : /Block 4, image 2/)
      assert.doesNotMatch(explain(Error('previewPending:4:2:private-detail')), /private-detail/)
    }
  } finally {
    setLanguage('ru')
    delete globalThis.document
  }
})
