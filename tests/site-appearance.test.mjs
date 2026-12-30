import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture, id } from './fixture.mjs'
import { hash } from '../extension/merge.mjs'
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
            f.project.titleImages = [{ url: ref, ...(opts.noRef ? {} : { fileId: fields.fileId }) }]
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
    const res = await x.f.send({ op: 'cover', fileId: 'file1', stamp: job.body.expected.stamp, count: 0 })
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
