import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hash, onDisk } from '../extension/merge.mjs'
import { ModelEditor } from '../extension/simulator.mjs'
import { execute, inspectResume, planTransfer, plannedUploads, uid } from '../extension/transfer.mjs'

const read = (n) => readFileSync(new URL('../examples/' + n, import.meta.url))
const example = JSON.parse(read('project.hse.json'))
const plan = {
  meta: { title: example.title },
  blocks: example.blocks.map((b, i) => ({ ...b, id: 'b' + i })),
  changed: [],
  head: '1'.repeat(40),
  revision: '2'.repeat(64),
  library_id: 'one',
  project_id: 'here',
  validation: {
    valid: true,
    assets: await Promise.all(
      [...new Set(example.blocks.flatMap((b) => b.files || []))].map(async (name) => ({
        name,
        copy: await hash(read(name)),
      })),
    ),
  },
}

async function fixture() {
  let data,
    local = structuredClone(plan),
    pending
  const receipts = [],
    written = []
  const store = {
    async transaction(id, fn) {
      if (fn) data = fn(structuredClone(data))
      return structuredClone(data)
    },
  }
  const editor = new ModelEditor(store, uid())
  const io = {
    editor,
    local: async () => structuredClone(local),
    asset: async (j, name) => ({
      name,
      mime: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
      base64: read(name).toString('base64'),
    }),
    record: async (job, event, state, common) => {
      if (pending?.id === job.id) assert.equal(job.version, pending?.version)
      pending = structuredClone({ ...job, version: job.version + 1, state })
      receipts.push({ event, state, common })
      return { version: pending.version }
    },
    saveLocal: async (job, doc, assets) => {
      const validation = job.kind === 'pull' ? { assets: [], valid: true } : local.validation
      for (const [name, blob] of assets) {
        validation.assets.push({ name, copy: await hash(new Uint8Array(await blob.arrayBuffer())) })
      }
      const meta = job.kind === 'pull' ? {} : { ...local.meta }
      if (doc.background !== undefined) meta.background = doc.background || null
      if (doc.cover !== undefined) {
        meta.cover = doc.cover || null
        validation.cover = validation.assets.find((a) => a.name === doc.cover)
      }
      local = {
        ...local,
        meta: { ...meta, title: doc.title },
        blocks: doc.blocks,
        validation,
        changed: [],
        revision: uid() + uid(),
        head: 'f'.repeat(40),
        project_id: job.project,
      }
      written.push(job.project)
      return local
    },
    readBack: async () => local,
  }
  const initial = await planTransfer({ editor, local, kind: 'push' })
  return {
    editor,
    io,
    initial,
    receipts,
    written,
    store,
    get local() {
      return local
    },
    get data() {
      return data
    },
    get pending() {
      return structuredClone(pending)
    },
  }
}
test('Первое создание, повтор, двусторонняя правка и точечное обновление', async () => {
  const f = await fixture()
  const common = await execute(f.initial.job, f.io)
  assert.equal(f.data.rows.length, 6)
  assert.equal(f.data.project.title[0].name, example.title)
  assert.deepEqual(
    f.data.rows.map((r) => r.style),
    ['image', 'normal', 'colored', 'slider', 'normal', 'two_pictures'],
  )
  assert.deepEqual(
    f.data.rows.map((r) => r.text),
    example.blocks.map((b) => b.text || ''),
  )
  const original = f.data.rows.map((r) => r.postId)
  assert.equal(Object.keys(common.files).length, 6)
  assert.equal(f.receipts.at(-1).state, 'done')
  await assert.rejects(execute(f.initial.job, f.io), /target/)
  await assert.rejects(planTransfer({ editor: f.editor, kind: 'push', local: f.local }), /notEmpty/)
  const same = await planTransfer({ editor: f.editor, local: f.local, kind: 'sync', common })
  assert.equal(same.reason, 'same')
  assert.deepEqual(same.job.body.remoteOps, [])
  f.data.project.tags = ['Вручную']
  f.data.project.cover = 'existing'
  f.data.project.description = 'Мой проект'
  f.local.blocks[1].text = 'Моя правка'
  f.data.rows[4].text = 'Правка в редакторе'
  const changed = await planTransfer({ editor: f.editor, local: f.local, kind: 'sync', common })
  assert.deepEqual(changed.job.body.remoteOps, [{ action: 'replace', id: 'b1' }])
  const base = await execute(changed.job, f.io)
  assert.deepEqual(
    f.data.rows.map((r) => r.postId),
    original,
  )
  assert.equal(f.data.rows[1].text, 'Моя правка')
  assert.equal(f.local.blocks[4].text, 'Правка в редакторе')
  assert.deepEqual(f.data.project.tags, ['Вручную'])
  assert.equal(f.data.project.description, 'Мой проект')
  assert.equal(f.data.project.cover, 'existing')
  f.local.blocks[1].text = 'Локально'
  f.data.rows[1].text = 'На сайте'
  const sync = { editor: f.editor, local: f.local, kind: 'sync', common: base }
  const conflict = await planTransfer(sync)
  assert.ok(!conflict.ready)
  const resolved = await planTransfer({ ...sync, choices: { 'block-b1': 'remote' } })
  const merged = await execute(resolved.job, f.io)
  assert.equal(f.local.blocks[1].text, 'На сайте')
  assert.deepEqual(merged.doc, onDisk(f.local))
})
test('Обратный перенос возвращает блоки и доступные медиа в независимую копию', async () => {
  const f = await fixture()
  await execute(f.initial.job, f.io)
  const reverse = await planTransfer({ editor: f.editor, kind: 'pull', library: 'two' })
  const result = await execute(reverse.job, f.io)
  assert.equal(result.doc.blocks.length, 6)
  assert.equal(f.local.validation.assets.length, 4)
  assert.equal(f.written.length, 1)
  assert.notEqual(f.written[0], plan.project_id)
  assert.equal(f.local.blocks[3].caption, plan.blocks[3].caption)
})
test('Потерянный ответ сверяется до продолжения без повторного блока или черновика', async () => {
  for (const action of ['append', 'create']) {
    const f = await fixture()
    const method = action === 'append' ? 'send' : 'create'
    const send = f.editor[method].bind(f.editor)
    let once = true
    f.editor[method] = async (arg) => {
      const result = await send(arg)
      if (once && (action === 'create' || arg.op === 'append')) {
        once = false
        throw Error('offline')
      }
      return result
    }
    await assert.rejects(execute(f.initial.job, f.io), /offline/)
    const interrupted = f.pending
    assert.equal(interrupted.state, 'unknown')
    const receipts = f.receipts.length
    const { observed } = await inspectResume(interrupted, f.io)
    assert.equal(observed.body.pending, null)
    assert.equal(observed.body.cursor, action === 'append' ? 1 : 0)
    assert.equal(interrupted.body.pending.op.action, action)
    assert.equal(f.receipts.length, receipts)
    const result = await execute(interrupted, f.io)
    assert.equal(result.doc.blocks.length, 6)
    assert.equal(f.data.rows.length, 6)
    assert.equal(Object.keys(f.data.files).length, 6)
    assert.ok(f.receipts.some((r) => r.event.phase === 'reconciled'))
  }
})
test('Потерянная загрузка без ID требует ручной проверки, повтор заблокирован', async () => {
  const f = await fixture()
  const send = f.editor.send.bind(f.editor)
  f.editor.send = async (arg) => {
    const result = await send(arg)
    if (arg.op === 'upload') throw Error('offline')
    return result
  }
  await assert.rejects(execute(f.initial.job, f.io), /offline/)
  await assert.rejects(inspectResume(f.pending, f.io), /uncertainUpload/)
  await assert.rejects(execute(f.pending, f.io), /uncertainUpload/)
  assert.equal(Object.keys(f.data.files).length, 1)
  assert.equal(f.data.rows.length, 0)
})
test('Изменение ревизии до отправки и прерывание до записи', async () => {
  const f = await fixture()
  f.local.revision = '9'.repeat(64)
  await assert.rejects(execute(f.initial.job, f.io), /stale/)
  assert.equal(f.data, undefined)
  const g = await fixture()
  g.io.stop = () => g.data?.rows.length === 2
  await assert.rejects(execute(g.initial.job, g.io), /stopped/)
  const job = g.pending
  assert.equal(job.state, 'paused')
  const { doc, observed } = await inspectResume(job, g.io)
  const files = plannedUploads(observed.body)
  assert.equal(files.length, 5)
  assert.ok(
    files.every(({ name, hash }) => doc.validation.assets.some((a) => a.name === name && a.copy === hash)),
  )
  assert.equal(observed.body.remoteOps.slice(observed.body.cursor).length, 4)
  assert.equal(g.data.rows.length, 2)
  await assert.rejects(
    inspectResume(job, { ...g.io, local: async () => ({ ...doc, revision: '9'.repeat(64) }) }),
    /stale/,
  )
  g.io.stop = () => false
  await execute(job, g.io)
  assert.equal(g.data.rows.length, 6)
})

test('Сводка и запись учитывают те же файлы, правка подписи исключает повторную загрузку', async () => {
  const f = await fixture()
  assert.equal(plannedUploads(f.initial.job.body).length, 6)
  const common = await execute(f.initial.job, f.io)
  f.local.blocks[0].caption = 'Новая подпись'
  const edit = await planTransfer({ editor: f.editor, kind: 'sync', common, local: f.local })
  assert.equal(edit.ready, true)
  assert.deepEqual(plannedUploads(edit.job.body), [])
  const before = Object.keys(f.data.files)
  f.io.asset = async () => assert.fail('При правке подписи не запрашиваем файл')
  await execute(edit.job, f.io)
  assert.deepEqual(Object.keys(f.data.files), before)
  assert.equal(f.data.rows[0].caption, 'Новая подпись')
})

test('При конфликте подписи и картинки под прежним именем сохраняются оба файла', async () => {
  const f = await fixture()
  const common = await execute(f.initial.job, f.io)
  const before = structuredClone(common)
  const original = common.doc.blocks[0].media[0]
  const current = f.local.validation.assets.find((row) => row.name === 'field.png')
  current.copy = await hash(Buffer.from('different saved local image'))
  f.local.head = 'e'.repeat(40)
  f.data.rows[0].caption = 'Новая подпись в черновике'
  const args = { editor: f.editor, kind: 'sync', local: f.local, common }
  const conflicted = await planTransfer(args)
  assert.equal(conflicted.conflicts.length, 1)
  const selection = await planTransfer({ ...args, choices: { 'block-b0': 'remote' } })
  assert.equal(selection.ready, true)
  const target = selection.job.body.desired.blocks[0]
  assert.notEqual(target.files[0], 'field.png')
  assert.equal(target.media[0], original)
  const asset = f.io.asset
  f.io.asset = async (job, name) => {
    assert.equal(job.head, common.head)
    assert.equal(name, 'field.png')
    return asset(job, name)
  }
  const done = await execute(selection.job, f.io)
  assert.deepEqual(common, before)
  assert.equal(f.local.validation.assets.length, 5)
  assert.equal(f.local.validation.assets.find((a) => a.name === 'field.png').copy, current.copy)
  assert.equal(done.doc.blocks[0].media[0], original)
  assert.equal(f.local.blocks[0].caption, 'Новая подпись в черновике')
  assert.equal((await planTransfer({ ...args, local: f.local, common: done })).reason, 'same')
})

async function designed() {
  const f = await fixture()
  const name = 'pole-cover.jpg'
  f.local.meta.cover = name
  f.local.meta.background = '#f7f4e8'
  f.local.validation.cover = { name, copy: await hash(read(name)), valid: true }
  f.local.validation.assets.push(f.local.validation.cover)
  f.initial = await planTransfer({ editor: f.editor, kind: 'push', local: f.local })
  return f
}
test('Обложка и фон попадают в модель отдельно от шести блоков и возвращаются в новую папку', async () => {
  const f = await designed()
  assert.equal(plannedUploads(f.initial.job.body).length, 7)
  const common = await execute(f.initial.job, f.io)
  assert.equal(f.data.appearance.background, '#f7f4e8')
  assert.equal(f.data.appearance.cover, await hash(read('pole-cover.jpg')))
  assert.equal(f.data.rows.length, 6)
  assert.equal(f.initial.job.body.confirmed, 6)
  assert.equal(common.appearance.local.cover, common.appearance.remote.cover)
  assert.equal(JSON.stringify(f.pending).includes('base64'), false)
  const reverse = await planTransfer({ editor: f.editor, kind: 'pull', library: 'two' })
  const saved = await execute(reverse.job, f.io)
  assert.equal(f.local.meta.background, '#f7f4e8')
  assert.equal(f.local.validation.cover.copy, common.appearance.remote.cover)
  assert.equal(f.local.blocks.length, 6)
  assert.equal(
    (await planTransfer({ editor: f.editor, kind: 'sync', local: f.local, common: saved })).reason,
    'same',
  )
})
test('Сверка оформления не загружает файлы повторно и требует выбора при конфликте цвета', async () => {
  const f = await designed()
  const sync = { editor: f.editor, kind: 'sync', local: f.local, common: await execute(f.initial.job, f.io) }
  f.local.meta.background = '#111122'
  f.data.appearance.background = '#221144'
  const conflict = await planTransfer(sync)
  assert(!conflict.ready)
  assert.equal(conflict.conflicts[0].kind, 'background')
  const selected = await planTransfer({ ...sync, choices: { 'appearance:background': 'local' } })
  assert(selected.ready)
  assert.deepEqual(plannedUploads(selected.job.body), [])
  const updated = await execute(selected.job, f.io)
  assert.equal(f.data.appearance.background, '#111122')
  assert.equal((await planTransfer({ ...sync, common: updated })).reason, 'same')
  f.data.appearance.background = '#882233'
  const change = await planTransfer({ ...sync, common: updated })
  const after = await execute(change.job, f.io)
  assert.equal(f.local.meta.background, '#882233')
  assert.equal((await planTransfer({ ...sync, local: f.local, common: after })).reason, 'same')
})
test('При потере ответа обложка сверяется до продолжения', async () => {
  const f = await designed()
  const send = f.editor.setAppearance.bind(f.editor)
  let calls = 0
  f.editor.setAppearance = async (...args) => {
    calls++
    await send(...args)
    throw Error('offline')
  }
  await assert.rejects(execute(f.initial.job, f.io), /offline/)
  const pending = f.pending
  assert.equal(pending.body.pending.op.action, 'appearance')
  const { observed } = await inspectResume(pending, f.io)
  assert.equal(observed.body.cursor, 1)
  await execute(pending, f.io)
  assert.equal(calls, 1)
  assert.equal(f.data.rows.length, 6)
  assert.equal(f.data.appearance.background, '#f7f4e8')
})
test('Правка цвета после проверки останавливает перенос до первой записи', async () => {
  const f = await designed()
  const common = await execute(f.initial.job, f.io)
  f.local.meta.background = '#151516'
  const change = await planTransfer({ editor: f.editor, kind: 'sync', local: f.local, common })
  f.data.appearance.background = '#661133'
  await assert.rejects(execute(change.job, f.io), /stale/)
  assert.equal(f.data.appearance.background, '#661133')
})
test('Адаптер HSE получает только блоки, без обложки и настроек страницы', async () => {
  const f = await designed()
  await f.editor.create(f.local.meta.title)
  f.data.project.cover = 'author'
  const editor = { id: f.editor.id, model: false, send: f.editor.send.bind(f.editor) }
  const actual = await planTransfer({ editor, kind: 'push', local: f.local })
  assert(actual.job.body.remoteOps.every((op) => op.action === 'append'))
  assert.equal(plannedUploads(actual.job.body).length, 6)
  await execute(actual.job, { ...f.io, editor })
  assert.equal(f.data.project.cover, 'author')
  assert.equal(f.data.appearance, undefined)
  assert.equal(f.data.rows.length, 6)
})

test('Типографика сохраняет файлы автора и не создаёт лишних изменений при сверке', async () => {
  const f = await fixture()
  const title = '"Книга" - в дороге'
  const source = 'Блок - "В <em>городе</em>"'
  f.local.meta.title = title
  f.local.blocks[1] = { id: 'b1', type: 'text', format: 'html', text: source, anchor: 'В городе' }
  f.local.blocks[0].caption = 'Афиша 2025-2026'
  const options = { editor: f.editor, local: f.local, kind: 'push', typography: true }
  const push = await planTransfer(options)
  const before = structuredClone(f.local)
  const common = await execute(push.job, f.io)
  assert.deepEqual(before, f.local)
  assert.equal(f.data.project.title[0].name, '«Книга»\u00a0— в\u00a0дороге')
  assert.equal(f.data.rows[1].text, 'Блок\u00a0— «В\u00a0<em>городе</em>»')
  assert.equal(f.data.rows[1].anchorText, 'В\u00a0городе')
  assert.equal(f.data.rows[0].caption, 'Афиша 2025–2026')
  const sync = { ...options, kind: 'sync', common }
  const same = await planTransfer(sync)
  assert.equal(same.reason, 'same')
  f.data.rows[4].text = 'Правка с сайта'
  f.local.blocks[0].caption = '"Афиша" - в пути'
  const next = await planTransfer(sync)
  assert.deepEqual(next.job.body.remoteOps, [{ action: 'replace', id: 'b0' }])
  const last = await execute(next.job, f.io)
  assert.equal(f.local.blocks[4].text, 'Правка с сайта')
  assert.equal(f.local.blocks[0].caption, '"Афиша" - в пути')
  assert.equal(f.local.blocks[1].text, source)
  assert.equal(f.local.meta.title, title)
  assert.equal(f.data.rows[0].caption, '«Афиша»\u00a0— в\u00a0пути')
  assert.equal((await planTransfer({ ...sync, local: f.local, common: last })).reason, 'same')
})
test('Переименование в модели учитывает кавычки, принятые изменения остаются дословными', async () => {
  const f = await fixture()
  const common = await execute(f.initial.job, f.io)
  f.local.meta.title = 'Мой проект - "Афиша"'
  const request = { editor: f.editor, local: f.local, kind: 'sync', typography: true, common }
  const sync = await planTransfer(request)
  const latest = await execute(sync.job, f.io)
  assert.equal(f.data.project.title[0].name, 'Мой проект\u00a0— «Афиша»')
  assert.equal((await planTransfer({ ...request, common: latest })).reason, 'same')
  f.data.project.title[0].name = 'Чужой вариант - "Дом"'
  const incoming = await planTransfer({ ...request, common: latest })
  const verified = await execute(incoming.job, f.io)
  assert.equal(f.local.meta.title, 'Чужой вариант - "Дом"')
  assert.equal((await planTransfer({ ...request, local: f.local, common: verified })).reason, 'same')
})
