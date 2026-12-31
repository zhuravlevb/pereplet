import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture, id } from './fixture.mjs'
import { hash } from '../extension/merge.mjs'
import { explain, setLanguage } from '../extension/i18n.mjs'
import { execute, inspectResume, planTransfer, plannedUploads } from '../extension/transfer.mjs'

const jpeg = readFileSync(new URL('../examples/pole-cover.jpg', import.meta.url))
const digest = await hash(jpeg)
const cover = { name: 'pole-cover.jpg', valid: true, copy: digest }
const local = {
  head: 'a'.repeat(40),
  revision: 'b'.repeat(64),
  library_id: 'one',
  project_id: 'poster',
  meta: { title: 'Тест', background: '#15229f', cover: cover.name },
  changed: [],
  validation: { assets: [cover], valid: true, cover },
  blocks: [{ id: 'one', type: 'text', text: 'От черновика к книге.' }],
}
const ref = 'https://files.mediiia.ru/projectimage/original.jpg'

function renditions() {
  const containerId = 'c'.repeat(32)
  return ['original', 'w200', 'w300', 'w400', 'w500', 'w600', 'w800'].map((size) => ({
    fileId: 'saved-' + size,
    type: 'projectimages',
    containerId,
    size,
    width: size === 'original' ? 1140 : 200,
    height: size === 'original' ? 1600 : 280,
    url: 'projectimages/1/' + containerId + '/saved-' + size + '.jpg',
  }))
}

function setup(opts = {}) {
  const events = [],
    actions = [],
    portal = { children: [] }
  const colors = []
  const f = fixture({
    portal,
    inputs: opts.inputs,
    activeElement: opts.activeElement,
    mimeTypes: ['image/jpeg'],
    project: {
      titleImages: [],
      additionalInfo: { color: '#ffffff', note: 'private info' },
      tags: ['private tag'],
      ...opts.project,
    },
    fetch: opts.fetch,
    UploadFileAPI: opts.noApi
      ? undefined
      : {
          async Upload(fields) {
            assert.deepEqual(structuredClone(fields), {
              fileId: 'file1',
              profileId: id,
              service: 'geography',
              entityType: 'projectimage',
            })
            actions.push('attach')
            assert.equal(f.rows.length, 1)
            if (opts.reject) return { ok: false, status: 409 }
            f.project.titleImages = opts.renditions?.() ?? [
              { url: ref, ...(opts.noRef ? {} : { fileId: fields.fileId }) },
            ]
            return { ok: true }
          },
        },
  })
  const props = {
    project: f.project,
    vTYPE: 'container',
    currentColor: '#fff',
    hasCover: false,
    onColorChange(value) {
      colors.push(value)
      f.project.additionalInfo.color = value
      props.currentColor = value
    },
    onSetProjectTags() {
      throw Error('not allowed')
    },
    toggleHideTitle() {
      throw Error('not allowed')
    },
    ...opts.props,
  }
  if (!opts.noPortal) portal.children.push({ __reactFiber$sample: { return: { memoizedProps: props } } })
  if (opts.duplicate)
    portal.children.push({
      __reactFiber$sample2: {
        memoizedProps: {
          ...props,
          onColorChange() {
            throw Error('ambiguous')
          },
        },
      },
    })
  let lost = opts.lost
  const editor = {
    id,
    model: false,
    async send(job) {
      actions.push(job.op)
      const result = await f.send(job)
      if (!result.ok) throw Error(result.error)
      if (lost && lost === job.op) {
        lost = null
        throw Error('offline')
      }
      return result
    },
  }
  let saved
  const io = {
    editor,
    local: async () => local,
    asset: async (job, name) => ({ name, mime: 'image/jpeg', base64: jpeg.toString('base64') }),
    record: async (job, ev, state) => {
      events.push(structuredClone({ ev, state, body: job.body }))
      return { version: job.version + 1 }
    },
    saveLocal: async (job, doc, assets) => {
      assert.equal(job.kind, 'pull')
      const asset = doc.cover && {
        name: doc.cover,
        copy: await hash(await assets.get(doc.cover).arrayBuffer()),
      }
      saved = {
        ...local,
        meta: { title: doc.title, background: doc.background, cover: doc.cover },
        blocks: doc.blocks,
        validation: { valid: true, assets: asset ? [asset] : [], cover: asset },
      }
      return saved
    },
    readBack: async () => saved,
  }
  const plan = async (patch = {}) => planTransfer({ editor, local, kind: 'push', ...patch })
  return { f, events, colors, actions, editor, io, plan, props }
}

test('Карточка меняет ID обложки и возвращает оригинал и шесть миниатюр с относительными адресами', async () => {
  const seen = []
  const x = setup({
    renditions,
    project: { additionalInfo: { color: '#15229f' } },
    fetch: async (url, opts) => {
      seen.push(url)
      assert.equal(opts.credentials, 'omit')
      assert.equal(opts.referrerPolicy, 'no-referrer')
      assert.equal(opts.cache, 'no-store')
      assert.equal(opts.redirect, 'error')
      return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } })
    },
  })
  const { job } = await x.plan()
  assert.deepEqual(
    job.body.remoteOps.map((op) => op.action),
    ['append', 'siteCover'],
  )
  await execute(job, x.io)
  assert.equal(job.state, 'done')
  assert.deepEqual(x.colors, [])
  assert.deepEqual(x.f.uploads, [cover.name])
  assert.equal(x.actions.filter((s) => s === 'attach').length, 1)
  assert.deepEqual(seen, ['https://files.mediiia.ru/' + renditions()[0].url])
  assert.doesNotMatch(JSON.stringify(x.events), /projectimages|files\.mediiia|base64/)
})

const originalURL = 'https://files.mediiia.ru/' + renditions()[0].url
const serve = (body = jpeg, type = 'image/jpeg') => new Response(body, { headers: { 'Content-Type': type } })

test('Учитывает ID только оригинала и не скачивает его при прямом совпадении', async () => {
  for (const matchOriginal of [true, false]) {
    const reads = []
    const x = setup({
      renditions() {
        const entries = renditions()
        const file = entries[matchOriginal ? 0 : 1]
        file.url = file.url.replace(file.fileId, 'file1')
        file.fileId = 'file1'
        return entries.reverse()
      },
      fetch: (url) => {
        reads.push(url)
        return serve()
      },
    })
    const { job } = await x.plan()
    await execute(job, x.io)
    assert.equal(job.state, 'done')
    assert.deepEqual(reads, matchOriginal ? [] : [originalURL])
    assert.equal(x.actions.filter((s) => s === 'attach').length, 1)
  }
})

test('Проверяет доступность контрольной суммы до привязки обложки', async () => {
  const x = setup({ renditions })
  const { job } = await x.plan()
  const { stamp, count } = job.body.expected
  for (const coverDigest of [undefined, 'broken', [digest]]) {
    const result = await x.f.send({ op: 'cover', fileId: 'file1', stamp, count, coverDigest })
    assert.equal(result.ok, false)
  }
  assert.ok(!x.actions.includes('attach'))
})

test('Оригинал появляется после миниатюр. Проверка не повторяет запись, порядок копий не меняет снимок', async () => {
  let reads = 0
  const x = setup({
    renditions() {
      const entries = renditions().reverse()
      Object.defineProperty(entries.at(-1), 'inProgress', { enumerable: true, get: () => ++reads === 1 })
      return entries
    },
    fetch: async (url) => {
      assert.equal(url, originalURL)
      return serve()
    },
  })
  const { job } = await x.plan()
  await execute(job, x.io)
  assert.ok(reads > 1)
  assert.deepEqual(x.colors, ['#15229f'])
  assert.deepEqual(x.f.uploads, [cover.name])
  assert.equal(x.actions.filter((s) => s === 'attach').length, 1)
  const snapshot = () => x.editor.send({ op: 'snapshot' })
  const saved = await snapshot()
  assert.equal(saved.card.jpegCount, 1)
  x.f.project.titleImages.reverse()
  x.f.project.titleImages.pop()
  assert.deepEqual(await snapshot(), saved)
  x.f.project.titleImages[0].url = x.f.project.titleImages[0].url.replace('/1/', '/2/')
  assert.notEqual((await snapshot()).stamp, saved.stamp)
})

test('После потери ответа сверяет только оригинал. Проверка и продолжение не перезаписывают карточку', async () => {
  const reads = []
  const x = setup({
    renditions,
    lost: 'cover',
    fetch: async (url) => {
      reads.push(url)
      return serve()
    },
  })
  const { job } = await x.plan()
  await assert.rejects(execute(job, x.io), /offline/)
  assert.equal(job.state, 'unknown')
  assert.equal(job.body.pending.op.action, 'siteCover')
  const interrupted = JSON.parse(JSON.stringify(job))
  const { observed } = await inspectResume(job, x.io)
  assert.deepEqual(job, interrupted)
  assert.equal(observed.body.pending, null)
  assert.deepEqual(plannedUploads(observed.body), [])
  await execute(interrupted, x.io)
  assert.equal(interrupted.state, 'done')
  assert.deepEqual(reads, [originalURL, originalURL, originalURL])
  assert.deepEqual(x.colors, ['#15229f'])
  assert.deepEqual(x.f.uploads, [cover.name])
  assert.equal(x.actions.filter((s) => s === 'attach').length, 1)
  await assert.rejects(inspectResume({ ...job, state: 'stopped' }, x.io), /target/)
})

test('Чужой JPEG, другой MIME и ошибка чтения не подтверждают обложку', async () => {
  const altered = Buffer.from(jpeg)
  altered[altered.length - 1] ^= 1
  for (const [response, error] of [
    [() => serve(altered), /coverMismatch/],
    [() => serve(jpeg, 'image/png'), /coverRead/],
    [() => new Response(null, { status: 404 }), /coverRead/],
    [() => Promise.reject(Error('private detail')), /coverRead/],
  ]) {
    const x = setup({ renditions, fetch: response })
    const { job } = await x.plan()
    await assert.rejects(execute(job, x.io), error)
    await assert.rejects(inspectResume(job, x.io), error)
    assert.equal(job.state, 'unknown')
    assert.equal(job.body.pending.op.action, 'siteCover')
    assert.deepEqual(x.f.uploads, [cover.name])
    assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
  }
})

test('Ошибки фона и обложки различаются, ожидание не повторяет запись', async (t) => {
  const timer = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => timer(callback, ms <= 5000 ? 0 : ms))
  const bg = setup({ props: { onColorChange() {} } })
  await assert.rejects(execute((await bg.plan()).job, bg.io), /backgroundUnconfirmed/)
  assert.equal(bg.actions.filter((a) => a === 'background').length, 1)
  assert.deepEqual(bg.f.uploads, [])
  const art = setup({ renditions: () => renditions().slice(1) })
  await assert.rejects(execute((await art.plan()).job, art.io), /coverUnconfirmed/)
  assert.equal(art.actions.filter((a) => a === 'attach').length, 1)
  assert.deepEqual(art.f.uploads, [cover.name])
})

test('Сообщения о сверке оформления называют нужную настройку на обоих языках', () => {
  globalThis.document = { documentElement: {} }
  try {
    for (const locale of ['ru', 'en']) {
      setLanguage(locale)
      assert.match(explain('backgroundUnconfirmed'), locale === 'ru' ? /фон/ : /background/)
      for (const key of ['coverUnconfirmed', 'coverRead', 'coverMismatch'])
        assert.match(explain(Error(key)), locale === 'ru' ? /обложк/i : /cover/i)
    }
  } finally {
    setLanguage('ru')
    delete globalThis.document
  }
})

test('При обратном переносе выбирает оригинал даже за пределами первых шести вариантов', async () => {
  const reads = []
  const entries = renditions().reverse()
  const x = setup({
    project: { titleImages: entries, additionalInfo: { color: '#15229f' } },
    fetch: (url) => {
      reads.push(url)
      return serve()
    },
  })
  x.f.rows.push({
    postId: 'row-1',
    longreadId: x.f.project.longreadId,
    position: 0,
    style: 'normal',
    text: 'Текст',
    attachments: [],
  })
  const { job, ready } = await x.plan({ kind: 'pull', library: 'one' })
  assert.equal(ready, true)
  await execute(job, x.io)
  const saved = await x.io.readBack()
  assert.equal(saved.validation.cover.copy, digest)
  assert.equal(saved.meta.background, '#15229f')
  assert.deepEqual(reads, [originalURL, originalURL])
  assert.doesNotMatch(JSON.stringify(job), /projectimages|files\.mediiia|base64/)
})

test('При возобновлении не использует миниатюры, чужие адреса и не проверяет изменённый или чужой проект', async () => {
  const x = setup({ renditions, lost: 'cover', fetch: () => serve() })
  const { job } = await x.plan()
  await assert.rejects(execute(job, x.io), /offline/)
  const original = structuredClone(x.f.project)
  const before = x.actions.filter((a) => a === 'verify').length
  for (const change of [
    (list) => list.shift(),
    (list) => list.push({ ...list[0] }),
    (list) => Object.assign(list[0], { width: 1139 }),
    (list) => Object.assign(list[0], { height: 1599 }),
    (list) => Object.assign(list[0], { isDeleted: true }),
    (list) => Object.assign(list[0], { inProgress: true }),
    (list) => Object.assign(list[0], { fileId: 'other' }),
    (list) => Object.assign(list[1], { containerId: 'other' }),
    (list) => Object.assign(list[0], { type: 'postimages' }),
    (list) => Object.assign(list[0], { url: 'https://files.mediiia.ru.example.org/' + list[0].url }),
    (list) => Object.assign(list[0], { url: list[0].url + '?signed=private' }),
    (list) => Object.assign(list[0], { url: list[1].url }),
    (list) => Object.assign(list[0], { url: '../' + list[0].url }),
  ]) {
    x.f.project.titleImages = renditions()
    change(x.f.project.titleImages)
    await assert.rejects(inspectResume(job, x.io), /uncertain/)
    assert.equal((await x.editor.send({ op: 'snapshot' })).card.jpegCount, 0)
  }
  for (const [change, code] of [
    [{ additionalInfo: { color: '#000000' } }, 'uncertain'],
    [{ authorId: 'other' }, 'draftOwner'],
    [{ status: 1 }, 'draftPublished'],
    [{ status: 10 }, 'draftLink'],
    [{ coAuthorIds: ['other'] }, 'draftShared'],
  ]) {
    Object.assign(x.f.project, original, change)
    await assert.rejects(inspectResume(job, x.io), { message: code })
  }
  assert.equal(x.actions.filter((a) => a === 'verify').length, before)
  assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
})

test('Результат сверки привязан к оригиналу и контрольной сумме из плана', async () => {
  for (const invalid of [{ verifiedCover: false }, { mark: 'other' }]) {
    const x = setup({ renditions, fetch: () => serve() })
    const { job } = await x.plan()
    const send = x.editor.send
    x.editor.send = async (message) => {
      const reply = await send(message)
      return message.op === 'cover' ? { ...reply, ...invalid } : reply
    }
    await assert.rejects(execute(job, x.io), /uncertain/)
    const altered = JSON.parse(JSON.stringify(job))
    altered.body.pending.op.hash = '1'.repeat(64)
    await assert.rejects(inspectResume(altered, x.io), /uncertain/)
    assert.equal(job.state, 'unknown')
  }
})

test('После сверки обложки заново проверяет доступ и цвет', async () => {
  for (const [change, reason] of [
    [{ coAuthorIds: ['other'] }, 'draftShared'],
    [{ additionalInfo: { color: '#222222' } }, 'stale'],
  ]) {
    let checking = false
    const x = setup({
      renditions,
      lost: 'cover',
      fetch: () => {
        if (checking) Object.assign(x.f.project, change)
        return serve()
      },
    })
    const { job } = await x.plan()
    await assert.rejects(execute(job, x.io), /offline/)
    checking = true
    await assert.rejects(inspectResume(job, x.io), { message: reason })
    assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
  }
})

test('Цвет ставится штатным обработчиком, обложка загружается последней. Проверяем ответ и карточку', async () => {
  for (const noRef of [false, true]) {
    const x = setup({ noRef })
    const { job, ready } = await x.plan()
    assert.ok(ready)
    assert.deepEqual(
      job.body.remoteOps.map((x) => x.action),
      ['siteColor', 'append', 'siteCover'],
    )
    assert.deepEqual(plannedUploads(job.body), [{ name: cover.name, hash: digest }])
    const result = await execute(job, x.io)
    assert.equal(result.doc.blocks.length, 1)
    assert.equal(job.state, 'done')
    assert.deepEqual(x.colors, ['#15229f'])
    assert.deepEqual(x.f.uploads, [cover.name])
    assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
    assert.deepEqual(x.f.project.tags, ['private tag'])
    assert.equal(x.f.project.additionalInfo.note, 'private info')
    assert.equal(x.events.filter((v) => v.ev.phase === 'appearanceSaved').length, 2)
    assert.doesNotMatch(JSON.stringify(x.events), /files\.mediiia|private (tag|info)|base64/)
    assert.equal(job.body.confirmed, 1)
  }
})

test('Черновик с обложкой, незавершённым выбором или неизвестным статусом не принимает новый JPEG', async () => {
  for (const options of [
    { project: { titleImages: [{ url: ref + '?sig=private' }] } },
    { project: { titleImages_en: [{ fileId: 'other' }] } },
    { project: { titleImages: undefined }, noPortal: true },
    { project: { titleImages: {} }, noPortal: true },
    { inputs: [{ files: [{ type: 'image/jpeg' }] }] },
    { props: { hasCover: true } },
    { noApi: true },
  ]) {
    const x = setup(options)
    const { job } = await x.plan()
    assert.ok(!job.body.remoteOps.some((op) => op.action === 'siteCover'))
    const res = await x.f.send({
      op: 'cover',
      fileId: 'file1',
      coverDigest: digest,
      stamp: job.body.expected.stamp,
      count: 0,
    })
    assert.equal(res.ok, false)
    assert.ok(!x.actions.includes('attach'))
    assert.doesNotMatch(JSON.stringify(job), /sig=private/)
  }
})

test('Пропускаем фон без однозначного обработчика или при авторском цвете. Настройки можно отключить', async () => {
  for (const options of [
    { props: { project: { projectId: 'another' } } },
    { props: { vTYPE: 'fluid' } },
    { props: { currentColor: '#112233' } },
    { project: { additionalInfo: { color: '#333333' } } },
    { noPortal: true },
    { duplicate: true },
  ]) {
    const x = setup(options)
    const { job } = await x.plan({ cover: false })
    assert.deepEqual(
      job.body.remoteOps.map((x) => x.action),
      ['append'],
    )
    assert.equal(
      (await x.f.send({ op: 'background', background: '#ffff00', count: 0, stamp: job.body.expected.stamp }))
        .ok,
      false,
    )
    assert.equal(x.colors.length, 0)
  }
  const x = setup()
  const { job } = await x.plan({ cover: false, background: false })
  await execute(job, x.io)
  assert.deepEqual(x.f.uploads, [])
  assert.deepEqual(x.colors, [])
})

test('Если карточку изменили между проверкой и запуском, не пишем. Неверный размер останавливает загрузку', async () => {
  const x = setup()
  const { job } = await x.plan()
  x.f.project.titleImages.push({ url: ref })
  await assert.rejects(execute(job, x.io), /stale/)
  assert.equal(x.f.rows.length, 0)
  assert.deepEqual(x.colors, [])
  const y = setup()
  y.io.asset = async () => ({
    mime: 'image/jpeg',
    base64: readFileSync(new URL('../examples/field.png', import.meta.url)).toString('base64'),
  })
  await assert.rejects(execute((await y.plan()).job, y.io), /формат файла/)
  assert.deepEqual(y.f.uploads, [])
  const z = setup()
  const wrong = Buffer.from(jpeg)
  const pos = wrong.indexOf(Buffer.from([0x06, 0x40, 0x04, 0x74]))
  assert.ok(pos > 0)
  wrong[pos + 3]--
  z.io.asset = async () => ({ mime: 'image/jpeg', base64: wrong.toString('base64') })
  await assert.rejects(execute((await z.plan()).job, z.io), /cover_size/)
  assert.deepEqual(z.f.uploads, [])
})

test('Потерянный ответ проверяем по идентификатору файла или цвету. Нет доказательства — нет повтора', async () => {
  for (const lost of ['cover', 'background']) {
    const x = setup({ lost })
    const { job } = await x.plan()
    await assert.rejects(execute(job, x.io), /offline/)
    assert.equal(job.state, 'unknown')
    assert.equal((await inspectResume(job, x.io)).observed.body.pending, null)
    await execute(job, x.io)
    assert.equal(x.f.rows.length, 1)
    assert.equal(x.colors.length, 1)
    assert.equal(x.f.uploads.length, 1)
    assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
  }
  for (const settings of [{ lost: 'cover', noRef: true }, { reject: true }]) {
    const x = setup(settings)
    const { job } = await x.plan()
    await assert.rejects(execute(job, x.io))
    await assert.rejects(inspectResume(job, x.io), /uncertain/)
    assert.equal(x.actions.filter((a) => a === 'attach').length, 1)
  }
})

test('Обратный перенос сохраняет точный JPEG и фон, отбрасывает миниатюры и подписанные ссылки', async () => {
  for (const canRead of [true, false]) {
    const seen = []
    const x = setup({
      project: {
        additionalInfo: { color: '#BCF' },
        titleImages: [
          { url: ref + '?private' },
          { url: ref.replace('original', 'small') },
          ...(canRead ? [{ url: ref }] : []),
        ],
      },
      fetch: async (url, params) => {
        assert.equal(params.credentials, 'omit')
        seen.push(url)
        assert.doesNotMatch(url, /private/)
        return new Response(url === ref ? jpeg : new Uint8Array(8), {
          headers: { 'Content-Type': 'image/jpeg' },
        })
      },
    })
    x.f.rows.push({
      postId: 'row-1',
      longreadId: x.f.project.longreadId,
      position: 0,
      style: 'normal',
      text: 'Результат',
      attachments: [],
    })
    const { job, ready } = await x.plan({ kind: 'pull', library: 'one' })
    assert.equal(ready, true)
    assert.equal(!!job.body.siteCoverSkipped, !canRead)
    await execute(job, x.io)
    const doc = await x.io.readBack()
    assert.equal(doc.meta.background, '#bbccff')
    assert.equal(doc.validation.cover?.copy, canRead ? digest : undefined)
    assert.equal(seen.length, canRead ? 3 : 1)
    assert.doesNotMatch(JSON.stringify(job), /files\.mediiia|private/)
  }
})
