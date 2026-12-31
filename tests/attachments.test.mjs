// Use the serialized extension adapter and the offline editor fixture only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fixture, id } from './fixture.mjs'
import { hash } from '../extension/bytes.mjs'
import { execute, inspectResume, planTransfer, plannedUploads } from '../extension/transfer.mjs'

const image = { type: 'image', files: ['field.png'], caption: 'Подпись' }
const intro = { type: 'medium', text: 'Введение' }
const files = ['field.png', 'print.png']
const read = (name) => readFileSync(new URL('../examples/' + name, import.meta.url))
const assets = await Promise.all(files.map(async (name) => ({ name, copy: await hash(read(name)) })))
const origin = 'https://files.mediiia.ru/'
const orderError = /Не удалось сверить порядок вложений/

function variants(row) {
  for (const a of row.attachments) {
    const n = a.fileContainerId.slice(4)
    a.fileContainerId = n.padStart(32, '0')
    a.file = null
    const sizes = ['w400', 'original', ...Array.from({ length: 10 }, (_, i) => 'w' + (i + 5) * 100)]
    a.files = sizes.map((size) => {
      const fileId = 'saved-' + n + '-' + size
      return {
        size,
        type: 'postimages',
        fileId,
        containerId: a.fileContainerId,
        url: 'postimages/1/' + a.fileContainerId + '/' + fileId + '.png',
      }
    })
  }
}

async function setup({ blocks = [intro, image], mutate, response, old = false, storage } = {}) {
  const requests = [],
    previews = [],
    calls = []
  const f = fixture({
    storage,
    mutate(row) {
      variants(row)
      if (row.attachments.length) mutate?.(row)
    },
    async fetch(url, opts) {
      const width = Number(/-w(\d+)\.png$/.exec(url)?.[1])
      if (width) {
        previews.push({ url, width, opts })
        return new Response(String(width), { headers: { 'Content-Type': 'image/png' } })
      }
      requests.push({ url, opts })
      if (response) return response(url, f)
      const index = Number(/saved-(\d+)-original\.png$/.exec(url)?.[1]) - 1
      return new Response(read(f.uploads[index]), { headers: { 'Content-Type': 'image/png' } })
    },
    async createImageBitmap(blob) {
      return { width: Number(await blob.text()), height: 300, close() {} }
    },
  })
  const local = {
    library_id: 'library',
    project_id: 'project',
    head: 'a'.repeat(40),
    revision: 'b'.repeat(64),
    meta: { title: 'Тест' },
    changed: [],
    validation: { valid: true, assets },
    blocks: blocks.map((b, i) => ({ ...b, id: 'b' + i })),
  }
  const editor = {
    id,
    model: false,
    async send(job) {
      calls.push(job.op)
      const message = structuredClone(job)
      // 0.1.1 didn't send an image digest. Keep that exact unfinished journal.
      if (old && job.op === 'append') delete message.block.digests
      const result = await f.send(message)
      if (!result.ok) throw Error(result.error)
      return result
    },
  }
  const io = {
    editor,
    local: async () => structuredClone(local),
    asset: async (_, name) => ({ name, mime: 'image/png', base64: read(name).toString('base64') }),
    record: async (job) => ({ version: job.version + 1 }),
  }
  const { job } = await planTransfer({ editor, kind: 'push', local })
  return { f, local, io, job, requests, previews, calls }
}

test('После первого блока сверяет байты оригинала с новым ID и сохраняет связь для синхронизации', async () => {
  const { f, io, job, requests, previews, local } = await setup()
  const common = await execute(job, io)
  assert.equal(f.rows.length, 2)
  assert.deepEqual(f.uploads, ['field.png'])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, origin + f.rows[1].attachments[0].files[1].url)
  assert.equal(requests[0].opts.credentials, 'omit')
  assert.equal(requests[0].opts.referrerPolicy, 'no-referrer')
  assert.equal(requests[0].opts.redirect, 'error')
  assert.equal(requests[0].opts.cache, 'no-store')
  assert.deepEqual(
    previews.map((item) => item.width),
    [1400],
  )
  const snapshot = await f.send({ op: 'snapshot' })
  const [key] = snapshot.blocks[1].attachments
  assert.notEqual(key, 'file1')
  assert.equal(common.files[key].hash, assets[0].copy)
  assert.doesNotMatch(JSON.stringify({ job, common, snapshot }), /postimages|files\.mediiia|w400|author-demo/)
  const plan = await planTransfer({ editor: io.editor, kind: 'sync', local, common })
  assert.equal(plan.reason, 'same')
  assert.equal(requests.length, 1)
  assert.equal(previews.length, 1)
})

test('Журнал 0.1.1 подтверждает второй блок без повторной загрузки или добавления', async () => {
  const { f, io, job, requests, calls } = await setup({
    old: true,
    blocks: [intro, image, { type: 'text', text: 'Финал' }],
  })
  await assert.rejects(execute(job, io), orderError)
  assert.equal(job.body.confirmed, 1)
  assert.equal(job.state, 'unknown')
  assert.equal(f.rows.length, 2)
  const interrupted = structuredClone(job)
  const { observed } = await inspectResume(job, io)
  assert.deepEqual(job, interrupted)
  assert.equal(observed.body.pending, null)
  assert.equal(observed.body.confirmed, 2)
  assert.deepEqual(plannedUploads(observed.body), [])
  assert.equal(requests.length, 1)
  assert.equal(f.rows.length, 2)
  await execute(job, io)
  assert.equal(job.state, 'done')
  assert.equal(requests.length, 2)
  assert.equal(calls.filter((op) => op === 'append').length, 3)
  assert.deepEqual(
    f.rows.map((row) => row.style),
    ['medium', 'image', 'normal'],
  )
  assert.deepEqual(f.uploads, ['field.png'])
})

test('Пара, слайдер и карточка ссылки сохраняют порядок оригиналов', async () => {
  const blocks = [
    { type: 'pair', files },
    { type: 'slider', files: [...files].reverse() },
    { ...image, type: 'dual_greeting', text: 'Ссылка', url: 'https://example.org/' },
  ]
  const { f, job, io, requests } = await setup({ blocks })
  const common = await execute(job, io)
  assert.equal(job.body.confirmed, 3)
  assert.deepEqual(f.uploads, ['field.png', 'print.png', 'print.png', 'field.png', 'field.png'])
  assert.deepEqual(
    requests.map(({ url }) => url),
    f.rows.flatMap((row) => row.attachments.map((a) => origin + a.files[1].url)),
  )
  assert.deepEqual(
    Object.values(common.files).map((file) => file.name),
    f.uploads,
  )
})

test('При прежнем ID обращение к файлу не нужно', async () => {
  const { job, io, requests } = await setup({
    mutate(row) {
      row.attachments = [{ fileContainerId: 'file1', files: [{ url: origin + 'local/field.png' }] }]
    },
  })
  const common = await execute(job, io)
  assert.equal(common.files.file1.hash, assets[0].copy)
  assert.deepEqual(job.body.previews, { checked: 0, restored: 0, skipped: 1 })
  assert.equal(requests.length, 0)
})

test('Пока создаётся оригинал, повторяется только чтение блока', async () => {
  let reads = 0
  const { f, job, io, requests } = await setup({
    mutate({ attachments: [a] }) {
      Object.defineProperty(a.files[1], 'inProgress', {
        enumerable: true,
        get: () => ++reads === 1,
      })
    },
  })
  await execute(job, io)
  assert.ok(reads > 1)
  assert.equal(requests.length, 1)
  assert.deepEqual(f.uploads, ['field.png'])
  assert.equal(f.log.filter((entry) => entry === 'add').length, 2)
})

test('Локальный прогон адаптера проверяет оригинал, даже когда его адрес абсолютный', async () => {
  const { f, requests } = await setup({
    mutate({ attachments: [a] }) {
      a.files[1].url = origin + a.files[1].url
    },
  })
  assert.equal(await f.run({ version: 1, title: 'Тест', blocks: [image] }), 1)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, f.rows[0].attachments[0].files[1].url)
})

test('Перестановка, повтор и чужой ID в паре не подтверждаются', async () => {
  for (const change of [
    (list) => list.reverse(),
    (list) => {
      list[1] = structuredClone(list[0])
    },
    (list) => {
      list[0] = { fileContainerId: 'file2' }
    },
  ]) {
    const { f, job, io } = await setup({
      blocks: [{ type: 'pair', files }],
      mutate: (row) => change(row.attachments),
    })
    await assert.rejects(execute(job, io), orderError)
    await assert.rejects(inspectResume(job, io), /uncertain|порядок вложений/)
    assert.equal(job.body.confirmed, 0)
    assert.deepEqual(Object.keys(job.body.files), ['file1', 'file2'])
    assert.equal(f.rows.length, 1)
  }
})

test('Одинаковые название и размер не скрывают подмену оригинала', async () => {
  const bytes = read('field.png')
  bytes[bytes.length - 1] ^= 1
  const { f, job, io } = await setup({
    response: () => new Response(bytes, { headers: { 'Content-Type': 'image/png' } }),
  })
  await assert.rejects(execute(job, io), orderError)
  await assert.rejects(inspectResume(job, io), orderError)
  await assert.rejects(execute(job, io), orderError)
  assert.equal(job.state, 'unknown')
  assert.equal(job.body.confirmed, 1)
  assert.equal(job.body.pending.op.action, 'append')
  assert.equal(f.rows.length, 2)
  assert.deepEqual(f.uploads, ['field.png'])
})

test('Миниатюры, неоднозначные оригиналы и посторонние адреса отклоняются до чтения файла', async () => {
  for (const change of [
    (a) => a.files.splice(1, 1),
    (a, file) => a.files.push({ ...file }),
    (a, file) => {
      file.isDeleted = true
    },
    (a, file) => {
      file.type = 'projectimages'
    },
    (a, file) => {
      file.containerId = 'another'
    },
    (a, file) => {
      file.fileId = 'another'
    },
    (a, file) => {
      file.url = 'https://files.mediiia.ru.example.org/' + file.url
    },
    (a, file) => {
      file.url += '?key=private'
    },
    (a, file) => {
      file.url = '../' + file.url
    },
    (a, file) => {
      file.url = a.files[0].url
    },
  ]) {
    const { job, io, requests } = await setup({ mutate: ({ attachments: [a] }) => change(a, a.files[1]) })
    await assert.rejects(execute(job, io), orderError)
    await assert.rejects(inspectResume(job, io), /uncertain/)
    assert.equal(requests.length, 0)
  }
})

test('Недоступный, слишком большой или неверно помеченный ответ не подтверждает блок', async () => {
  for (const opts of [
    { status: 503 },
    { headers: { 'Content-Type': 'image/jpeg' } },
    { headers: { 'Content-Type': 'image/png', 'Content-Length': 16 * 1024 * 1024 + 1 } },
  ]) {
    const { f, job, io } = await setup({ response: () => new Response(read('field.png'), opts) })
    await assert.rejects(execute(job, io), /получить файл/)
    await assert.rejects(inspectResume(job, io), /получить файл/)
    assert.equal(job.body.confirmed, 1)
    assert.equal(f.rows.length, 2)
    assert.equal(f.uploads.length, 1)
  }
})

test('После прерывания проверяет владельца, публикацию, курс и соавторов до чтения файла', async () => {
  const { job, io, f, requests } = await setup({ old: true })
  await assert.rejects(execute(job, io), orderError)
  const original = structuredClone(f.project)
  for (const [changes, reason] of [
    [{ authorId: 'another' }, 'draftOwner'],
    [{ status: 1 }, 'draftPublished'],
    [{ status: 10 }, 'draftLink'],
    [{ coAuthorIds: ['another'] }, 'draftShared'],
    [{ contexts: ['LMSProject'] }, 'draftCourse'],
  ]) {
    Object.assign(f.project, original, changes)
    await assert.rejects(inspectResume(job, io), { message: reason })
    await assert.rejects(execute(structuredClone(job), io), { message: reason })
  }
  assert.equal(requests.length, 0)
  assert.equal(f.rows.length, 2)
  assert.equal(f.uploads.length, 1)
})

test('Изменения блока, подписи или предыдущего текста не принимаются за успешный перенос', async () => {
  for (const change of [
    (rows) => {
      rows[0].text = 'Правка'
    },
    (rows) => {
      rows[1].caption = 'Новая подпись'
    },
    (rows) => {
      rows[1].anchorText = 'Якорь'
    },
  ]) {
    const { f, job, io, requests } = await setup({ old: true })
    await assert.rejects(execute(job, io), orderError)
    const ids = structuredClone(job.body.ids)
    change(f.rows)
    await assert.rejects(execute(job, io), /stale|uncertain/)
    assert.deepEqual(job.body.ids, ids)
    assert.equal(job.body.confirmed, 1)
    assert.equal(requests.length, 0)
  }
})

test('Смена профиля, публикация или правка во время чтения прерывает проверку', async () => {
  for (const reason of ['draftOwner', 'draftPublished', 'draftShared', 'stale']) {
    let active = 'author-demo'
    const { job, io, f } = await setup({
      old: true,
      storage: { getItem: () => active },
      response(url, fixture) {
        if (reason === 'draftOwner') active = 'another'
        else if (reason === 'draftPublished') fixture.project.status = 1
        else if (reason === 'draftShared') fixture.project.coAuthorIds = ['another']
        else fixture.rows[0].text = 'Изменено во время проверки'
        return new Response(read('field.png'), { headers: { 'Content-Type': 'image/png' } })
      },
    })
    await assert.rejects(execute(job, io), orderError)
    await assert.rejects(execute(job, io), { message: reason })
    assert.equal(job.body.confirmed, 1)
    assert.deepEqual(f.uploads, ['field.png'])
  }
})

test('Изменение миниатюр сохраняет снимок, замена оригинала делает его устаревшим', async () => {
  const { f, job, io } = await setup()
  await execute(job, io)
  const snapshot = () => f.send({ op: 'snapshot' })
  const initial = await snapshot()
  const [a] = f.rows[1].attachments
  a.files[0].url = 'new-thumbnail.png'
  a.files.reverse()
  assert.deepEqual(await snapshot(), initial)
  const original = a.files.find((file) => file.size === 'original')
  original.fileId = 'new-original'
  original.url = original.url.replace('saved-1-original', 'new-original')
  const changed = await snapshot()
  assert.notEqual(changed.stamp, initial.stamp)
  assert.deepEqual(changed.blocks[1].attachments, ['new-original'])
})

test('Если ответ записи не соответствует снимку, связь не сохраняется', async () => {
  for (const bad of [{ images: ['another'] }, { stamp: 'another' }, { count: 9 }]) {
    const { job, io } = await setup()
    const send = io.editor.send
    io.editor.send = async (message) => {
      const result = await send(message)
      return result.images ? { ...result, ...bad } : result
    }
    await assert.rejects(execute(job, io), /uncertain/)
    assert.equal(job.body.confirmed, 1)
    assert.deepEqual(Object.keys(job.body.files), ['file1'])
    assert.equal(job.body.ids.b1, undefined)
  }
})
