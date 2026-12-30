// Run the serialized MAIN-world function, as opposed to importing its closure.
import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, id } from './fixture.mjs'
import cases from './blocks.json' with { type: 'json' }
import { nativeBlock } from '../extension/post.mjs'
import { readRemote } from '../extension/merge.mjs'
import { planTransfer } from '../extension/transfer.mjs'

const gateway = (route, b, rows) => {
  assert.equal(b.projectId, id)
  const row = rows.at(-1)
  if (route.endsWith('AddPackage')) {
    assert.equal(b.postId, row.postId)
    assert.deepEqual(b.additionalData, {})
    assert.equal(b.fileName, 'Грани.glb')
    assert.equal(row.attachments.length, 0)
    row.attachments.push({
      postAttachmentId: 'package',
      additionalInfo: [
        { name: 'source', value: 'models3d' },
        { name: 'fileId', value: b.fileId },
        { name: 'fileName', value: b.fileName },
      ],
    })
  } else {
    assert.equal(b.postId, undefined)
    assert.equal(b.fileName, 'print.png')
    row.attachments[0].additionalInfo.push({ name: 'previewFileId', value: b.fileId })
  }
}
const mimeTypes = ['image/png', 'audio/wav', 'audio/mpeg', 'model/gltf-binary']
const readAsset = async (name) => ({
  name,
  mime: mimeTypes[['png', 'wav', 'mp3', 'glb'].indexOf(name.split('.').at(-1))],
  base64: 'AQID',
})
const plan = (...blocks) => ({ version: 1, title: 'Проверка', blocks })

test('Один и тот же сериализованный адаптер собирает нативные параметры 18 кнопок', async () => {
  const posts = []
  const f = fixture({ gateway, mimeTypes, nativePost: (v) => posts.push(v) })
  assert.equal(await f.run(plan(...cases.blocks), { readAsset }), 18)
  assert.equal(f.uploads.length, 10)
  const find = (style) => posts.find((r) => r.style === style)
  assert.deepEqual(
    find('podcast').attachmentsData.map((a) => [a.type, a.name]),
    [
      ['audio/wav', 'Звук.wav'],
      ['audio/mpeg', 'Ещё.mp3'],
    ],
  )
  assert.equal(find('podcast').imageid, '')
  assert.equal(find('model').imageid, '')
  assert.equal(find('model').attachmentsData, '')
  assert.equal(find('dual_greeting').imageid, 'file8')
  assert.equal(find('infographic').text, '')
  assert.equal(
    find('questionnaire').additionalInfo.find((a) => a.name === 'managerTestItemId').value,
    'sample-poll',
  )
  assert.equal(f.log.filter((v) => v.endsWith('AddPackage')).length, 1)
  assert.equal(f.log.filter((v) => v.endsWith('SetPreview')).length, 1)
  const snapshot = await f.send({ op: 'snapshot' })
  assert.equal(snapshot.blocks.length, 18)
  assert.deepEqual(snapshot.blocks.at(-1).attachments, ['file9', 'file10'])
  assert.ok(!JSON.stringify(snapshot).includes('author-demo'))
  assert.ok(!JSON.stringify(snapshot).includes('"projectId"'))
})
test('Если модель не привязалась, пост не дублируется и SetPreview не вызывается', async () => {
  const f = fixture({ gateway: () => 422, mimeTypes })
  await assert.rejects(f.run(plan(cases.blocks.at(-1)), { readAsset }), /привязку/)
  assert.equal(f.rows.length, 1)
  assert.deepEqual(
    f.log.filter((v) => v.startsWith('metaverse/')),
    ['metaverse/api/Model/AddPackage'],
  )
  assert.equal((await f.send({ op: 'snapshot' })).blocks[0].unsupported, true)
  assert.equal((await f.inspect()).ok, false)
})
test('Без известного адреса сервиса 3D план блокируется до первой загрузки', async () => {
  const f = fixture({
    hosts: { gateway: 'https://example.org/' },
    project: { title: [{ lang: 'Ru', name: cases.title }] },
  })
  const editor = { id, send: f.send }
  const local = {
    changed: [],
    blocks: [{ ...cases.blocks.at(-1), id: 'mesh' }],
    meta: { title: cases.title },
    validation: { valid: true, assets: [] },
  }
  const prepared = await planTransfer({ kind: 'push', editor, local })
  assert.equal(prepared.ready, false)
  assert.equal(prepared.reason, 'modelEndpoint')
  assert.deepEqual(f.uploads, [])
  assert.deepEqual(f.rows, [])
})
test('Браузер повторно проверяет ссылки и вложения, не принимает необработанные поля сайта', async () => {
  for (const source of [
    { style: 'video', details: { url: 'https://youtube.com.evil.example/watch?v=file' } },
    { style: 'podcast', details: { url: 'https://w.soundcloud.com/player/?a=" bad' } },
    { style: 'socials', details: { links: [{ network: 'other', url: 'javascript:alert(1)' }] } },
    { style: 'questionnaire', details: { questionnaire_id: 'x', ownerId: 'another' } },
    {
      style: 'quote',
      details: { author: '<script>', marks: 'type2' },
      text: 'Длинная цитата.',
      color: '#000000',
    },
    { style: 'card', details: { card_ids: ['first', 'second'] } },
    { style: 'model', names: ['a.png'], ids: ['uploaded-id'] },
  ]) {
    const f = fixture()
    const { count, stamp } = await f.inspect()
    const result = await f.send({
      op: 'append',
      count,
      stamp,
      block: { anchor: '', text: '', color: 'white', caption: '', ids: [], ...source },
    })
    assert.equal(result.ok, false)
    assert.equal(f.rows.length, 0)
  }
})
test('Правка полей, не попадающих в обычный текст, прерывает запись и меняет штамп', async () => {
  for (const [index, alter] of [
    [3, (r) => (r.additionalInfo.find((a) => a.name === 'quoteData').value = '{}')],
    [9, (r) => r.projectIds.reverse()],
    [10, (r) => (r.additionalInfo.find((a) => a.name === 'infographicData').value = '{}')],
    [13, (r) => (r.linkText = 'https://example.org/other')],
    [16, (r) => (r.additionalInfo.find((a) => a.name === 'socialsTitle').value = 'Исправление')],
  ]) {
    const f = fixture({ mutate: alter })
    await assert.rejects(f.run(plan(cases.blocks[index])))
    assert.equal(f.rows.length, 1)
    const snap = await f.send({ op: 'snapshot' })
    f.rows[0].additionalInfo.push({ name: 'private-editor-info', value: 'secret-value' })
    const edit = await f.send({ op: 'snapshot' })
    assert.notEqual(edit.stamp, snap.stamp)
    assert.ok(!JSON.stringify(edit).includes('secret-value'))
    assert.equal(
      (await f.send({ op: 'append', stamp: snap.stamp, count: 1, block: nativeBlock(cases.blocks[1], []) }))
        .ok,
      false,
    )
  }
})
test('Читает только несекретные прямые ссылки на файлы из текущей версии', async () => {
  const received = []
  const bytes = Buffer.alloc(64)
  bytes.write('RIFF', 0)
  bytes.write('WAVE', 8)
  const f = fixture({
    mimeTypes,
    fetch: async (url, opts) => {
      assert.equal(opts.credentials, 'omit')
      assert.equal(opts.redirect, 'error')
      received.push(url)
      return new Response(bytes, { headers: { 'Content-Type': 'audio/x-wav' } })
    },
  })
  await f.run(plan({ type: 'audio', files: ['Звук.wav'] }), { readAsset })
  const r = f.rows[0].attachments[0]
  r.files = [
    'https://files.mediiia.ru/private.wav?sig=private',
    'https://files.mediiia.ru.evil.example/sound.wav',
  ]
  const snapshot = await f.send({ op: 'snapshot' })
  const editor = {
    send: async (j) => {
      const res = await f.send(j)
      if (!res.ok) throw Error('missingMedia')
      return res
    },
  }
  assert.equal((await readRemote(snapshot, null, editor)).skipped.length, 1)
  assert.equal(received.length, 0)
  r.files.push('https://files.mediiia.ru/track.wav')
  const imported = await readRemote(snapshot, null, editor)
  assert.equal(imported.skipped.length, 0)
  assert.equal(imported.doc.blocks[0].type, 'audio')
  assert.deepEqual(received, ['https://files.mediiia.ru/track.wav'])
  assert.ok(!JSON.stringify(snapshot).includes('private'))
})
