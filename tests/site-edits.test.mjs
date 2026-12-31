// Same serialized editor adapter as the extension, with an in-memory native
// client. No network, real project, account, or externally supplied code.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture, id, lgid } from './fixture.mjs'
import { hash, nativeBlock } from '../extension/merge.mjs'
import {
  planTransfer,
  execute,
  inspectResume,
  needsRemovalConsent,
  plannedUploads,
} from '../extension/transfer.mjs'

const samples = JSON.parse(readFileSync(new URL('./blocks.json', import.meta.url))).blocks
const read = (name) => readFileSync(new URL('../examples/' + name, import.meta.url))
const assets = await Promise.all(
  ['field.png', 'print.png'].map(async (name) => ({ name, copy: await hash(read(name)) })),
)
const basic = [0, 1, 2, 3, 4, 5, 6, 9, 13]
async function setup(options = {}) {
  const local = {
    library_id: 'library',
    project_id: 'project',
    head: 'a'.repeat(40),
    revision: 'b'.repeat(64),
    changed: [],
    meta: { title: 'Тест' },
    validation: { valid: true, assets: structuredClone(assets) },
    blocks: (options.blocks || basic).map((n) => ({ id: 'b' + n, ...structuredClone(samples[n]) })),
  }
  const ops = [],
    events = []
  const renumber = () => f.rows.forEach((r, i) => (r.position = i))
  const methods = {
    updateLongReadPost(image, post, done, fail) {
      assert.equal(image, '')
      assert.equal(post.longreadId, lgid)
      assert.equal(post.userId, 'author-demo')
      assert.equal(f.rows[post.position].postId, post.postId)
      ops.push(['replace', post.postId])
      if (options.rejected) return fail(Error('private'))
      Object.assign(f.rows[post.position], structuredClone(post))
      options.onUpdated?.(f.rows[post.position])
      done({ postId: post.postId })
    },
    async incrementLongReadPosition(postId, delta) {
      const from = f.rows.findIndex((r) => r.postId === postId)
      assert.ok(from >= 0 && from + delta >= 0 && from + delta < f.rows.length)
      ops.push(['move', postId, delta])
      f.rows.splice(from + delta, 0, ...f.rows.splice(from, 1))
      renumber()
      return { ok: true }
    },
    deleteLongReadPost(postId, done, fail) {
      const from = f.rows.findIndex((r) => r.postId === postId)
      assert.ok(from >= 0 && f.rows.length > 1)
      ops.push(['remove', postId])
      f.rows.splice(from, 1)
      renumber()
      done({})
    },
    ...options.methods,
  }
  const f = fixture({
    changes: true,
    methods,
    project: { tags: ['private-tag'], longreadSign: 'private-sign' },
    ...options.fixture,
  })
  let lost = options.lost
  const editor = {
    id,
    model: false,
    async send(job) {
      const result = await f.send(job)
      if (!result.ok) throw Error(result.error)
      if (lost && lost === job.op) {
        lost = null
        throw Error('offline')
      }
      return result
    },
  }
  const io = {
    editor,
    local: async () => structuredClone(local),
    asset: async (job, name) => ({ name, mime: 'image/png', base64: read(name).toString('base64') }),
    record: async (job, event, state, common) => {
      events.push(structuredClone({ job, event, state, common }))
      return { version: job.version + 1 }
    },
  }
  const start = await planTransfer({ kind: 'push', editor, local })
  assert.equal(start.ready, true, start.reason)
  const original = await execute(start.job, io)
  const plan = (common = original, choices = {}) =>
    planTransfer({ kind: 'sync', local, editor, common, choices })
  return { f, local, original, plan, ops, events, editor, io }
}

test('Девять видов правок на месте, включая HTML, кавычки и подписи без повторной загрузки', async () => {
  const { f, local, original, plan, io, ops, events } = await setup()
  const b = local.blocks
  b[0].text = 'Ещё один <em>путь</em>.'
  b[1].color = '#32402a'
  b[2].text = 'Ярмарка книг'
  b[3].marks = 'type1'
  b[3].author = 'Автор'
  b[4].caption = 'Подпись к фото'
  b[5].caption = 'Две версии'
  b[6].caption = 'Листайте'
  b[7].project_ids.reverse()
  b[8].url = 'https://example.org/new'
  f.rows[4].attachments[0].files = [{ url: 'https://files.mediiia.ru/photo.jpg?token=private-image' }]
  const before = structuredClone(f.rows[4].attachments)
  const review = await plan()
  assert.equal(review.ready, true, review.reason)
  assert.deepEqual(plannedUploads(review.job.body), [])
  const common = await execute(review.job, io)
  assert.equal(ops.length, 9)
  assert.deepEqual(common.ids, original.ids)
  assert.equal(f.uploads.length, 5)
  assert.equal(f.rows[4].attachments[0].description, b[4].caption)
  assert.deepEqual(f.rows[4].attachments[0].files, before[0].files)
  assert.equal(JSON.parse(f.rows[3].additionalInfo.find((a) => a.name === 'quoteData').value).marks, 'type1')
  assert.doesNotMatch(JSON.stringify(events), /private-|author-demo|https:\/\/files\.mediiia/)
  assert.equal((await plan(common)).reason, 'same')
  b[3].marks = 'type3'
  const after = await execute((await plan(common)).job, io)
  assert.equal(after.doc.blocks[3].marks, 'type3')
  assert.equal(ops.length, 10)
})

test('Порядок и вставка в середину используют ID и смещение, а не порядковый номер', async () => {
  const { f, local, plan, ops, io } = await setup({ blocks: [0, 1, 2] })
  local.blocks.unshift(local.blocks.pop())
  local.blocks.splice(1, 0, { id: 'added', type: 'text', text: 'Новый абзац' })
  const result = await plan()
  assert.equal(result.ready, true, result.reason)
  const common = await execute(result.job, io)
  assert.deepEqual(ops, [
    ['move', 'p2', -2],
    ['move', 'p3', -2],
  ])
  assert.deepEqual(
    f.rows.map((r) => r.postId),
    ['p2', 'p3', 'p0', 'p1'],
  )
  assert.equal((await plan(common)).reason, 'same')
  const s = await f.send({ op: 'snapshot' })
  assert.equal((await f.send({ op: 'move', remoteId: 'p2', to: 3, stamp: s.stamp, count: 4 })).ok, true)
  assert.deepEqual(ops.at(-1), ['move', 'p2', 3])
})

test('Без отдельного согласия удаление не позволяет начать даже сопутствующие правки', async () => {
  const { f, local, plan, ops, io } = await setup({ blocks: [0, 1, 2] })
  local.blocks.shift()
  local.blocks[0].text = 'Второй абзац'
  const { job, ready } = await plan()
  assert.equal(ready, true)
  assert.ok(needsRemovalConsent(job))
  await assert.rejects(execute(job, io), /confirmRemove/)
  assert.deepEqual(ops, [])
  const s = await f.send({ op: 'snapshot' })
  assert.equal((await f.send({ op: 'remove', stamp: s.stamp, count: 3, remoteId: 'p0' })).ok, false)
  const result = await execute(job, { ...io, confirmRemove: true })
  assert.deepEqual(ops, [
    ['replace', 'p1'],
    ['remove', 'p0'],
  ])
  assert.deepEqual(
    f.rows.map((r) => r.postId),
    ['p1', 'p2'],
  )
  assert.equal((await plan(result)).reason, 'same')
})

for (const action of ['replace', 'move', 'remove'])
  test('Пропавший ответ после ' + action + ' не дублирует запись', async () => {
    const { f, local, plan, ops, io } = await setup({ blocks: [0, 1, 2], lost: action })
    if (action === 'replace') local.blocks[1].text = 'Правка'
    if (action === 'move') local.blocks.unshift(local.blocks.pop())
    if (action === 'remove') local.blocks.splice(1, 1)
    const { job } = await plan()
    await assert.rejects(execute(job, { ...io, confirmRemove: true }), /offline/)
    assert.equal(job.state, 'unknown')
    const { observed } = await inspectResume(job, io)
    assert.equal(needsRemovalConsent(observed), false)
    const result = await execute(job, io)
    assert.equal((await plan(result)).reason, 'same')
    assert.equal(f.rows.length, local.blocks.length)
    assert.equal(ops.length, 1)
  })

test('Сверка сообщает о смене владельца до любых попыток записи', async () => {
  const { f, local, plan, io, ops } = await setup({ blocks: [0, 4] })
  f.project.authorId = 'someone-else'
  local.blocks[0].text = 'Изменено'
  const result = await plan()
  assert.equal(result.ready, false)
  assert.equal(result.reason, 'draftOwner')
  await assert.rejects(execute(result.job, io), /draftOwner/)
  assert.deepEqual(ops, [])
  assert.equal(f.uploads.length, 1)
})

test('Нельзя очистить черновик, изменить карточку, заменить файл или тип, затереть неизвестные настройки', async () => {
  for (const edit of [
    ({ local }) => (local.blocks = [{ id: 'new', type: 'text', text: 'Вместо всей работы' }]),
    ({ local }) => (local.meta.title = 'Другая работа'),
    ({ local }) => (local.validation.assets[0].copy = 'f'.repeat(64)),
    ({ local }) => (local.blocks[0] = { id: 'b0', type: 'heading', text: 'Заголовок' }),
    ({ f, local }) => {
      f.rows[0].additionalInfo.push({ name: 'foreign', value: 'secret' })
      local.blocks.shift()
    },
    ({ f, local }) => {
      f.rows[0].useRating = true
      local.blocks[0].text = 'Изменено'
    },
  ]) {
    const scene = await setup({ blocks: [0, 4] })
    edit(scene)
    const result = await scene.plan()
    assert.equal(result.reason, 'manualEdit', String(edit))
    assert.equal(result.ready, false)
    await assert.rejects(execute(result.job, scene.io), /manualEdit/)
    assert.deepEqual(scene.ops, [])
    assert.equal(scene.f.uploads.length, 1)
  }
})
test('Лишняя настройка, чужой ID вложения и новая редакция блокируют запись в самой вкладке', async () => {
  const { local, f, ops, plan, io } = await setup({ blocks: [0, 4] })
  local.blocks[1].caption = 'Другая подпись'
  const { job } = await plan()
  const { stamp, count } = job.body.expected
  const forged = nativeBlock(local.blocks[1], ['foreign'])
  assert.equal((await f.send({ op: 'replace', stamp, count, block: forged, remoteId: 'p1' })).ok, false)
  f.rows[0].titlePosition = 'custom'
  await assert.rejects(execute(job, io), /stale/)
  assert.deepEqual(ops, [])
})
test('При незнакомом клиенте, открытой форме или неизвестной сигнатуре редактор доступен для чтения', async () => {
  for (const options of [
    { fixture: { changes: false } },
    { methods: { updateLongReadPost() {} } },
    { fixture: { activeElement: { matches: () => true } } },
    { fixture: { inputs: [{ files: [{ type: 'image/png' }] }] } },
  ]) {
    const { local, plan, ops } = await setup({ ...options, blocks: [0, 1] })
    local.blocks[0].text = 'Изменено'
    assert.equal((await plan()).reason, 'manualEdit')
    assert.deepEqual(ops, [])
  }
})
test('После отклонения сервером или расхождения перечитанного блока продолжение не повторяет запрос', async () => {
  for (const options of [{ rejected: true }, { onUpdated: (r) => (r.text = 'Другая версия') }]) {
    const { local, ops, plan, io } = await setup({ ...options, blocks: [0, 1] })
    local.blocks[0].text = 'Новая версия'
    const { job } = await plan()
    await assert.rejects(execute(job, io), /правку|uncertain/)
    assert.equal(job.state, 'unknown')
    await assert.rejects(inspectResume(job, io), /uncertain/)
    assert.equal(ops.length, 1)
  }
})
