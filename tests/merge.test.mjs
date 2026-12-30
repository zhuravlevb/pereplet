import test from 'node:test'
import assert from 'node:assert/strict'
import { merge, sameDoc, differences } from '../extension/merge.mjs'
import { readTarget, boundSend } from '../extension/binding.mjs'
import { fixture, addr, id } from './fixture.mjs'

const base = { title: 'Книга', blocks: ['a', 'b', 'c'].map((id) => ({ id, type: 'text', text: id })) }
test('Две независимые правки и повтор без записей', () => {
  const a = structuredClone(base),
    b = structuredClone(base)
  a.blocks[0].text = 'Локально'
  b.blocks[2].text = 'На сайте'
  const r = merge(base, a, b)
  assert.ok(r.ready)
  assert.deepEqual(r.localOps, [{ action: 'replace', id: 'c' }])
  assert.deepEqual(r.remoteOps, [{ action: 'replace', id: 'a' }])
  assert.deepEqual(merge(r.desired, r.desired, r.desired).remoteOps, [])
  assert.ok(sameDoc(r.desired, structuredClone(r.desired)))
})
test('Конфликт текста, названия, порядка и удаления', () => {
  const a = structuredClone(base),
    b = structuredClone(base)
  a.title = 'А'
  b.title = 'Б'
  a.blocks[0].text = 'Локально'
  b.blocks[0].text = 'На сайте'
  a.blocks.reverse()
  b.blocks.push(b.blocks.shift())
  const r = merge(base, a, b)
  assert.deepEqual(
    r.conflicts.map((c) => c.kind),
    ['title', 'block', 'order'],
  )
  assert.ok(!r.ready)
  const fixed = merge(base, a, b, { title: 'local', 'block-a': 'remote', order: 'remote' })
  assert.ok(fixed.ready)
  assert.equal(fixed.desired.title, 'А')
  assert.deepEqual(fixed.desired.blocks, b.blocks)
  a.blocks.pop()
  assert.ok(merge(base, a, b).conflicts.some((c) => c.kind === 'delete'))
})
test('Новые блоки с двух сторон не удаляются, медиа под старым именем учитывается', () => {
  const a = structuredClone(base),
    b = structuredClone(base)
  a.blocks.splice(1, 0, { id: 'm', type: 'text', text: 'Вставка' })
  b.blocks.push({ id: 's', type: 'image', media: ['v1'], files: ['a.png'] })
  const m = merge(base, a, b)
  assert.deepEqual(
    m.desired.blocks.map((b) => b.id),
    ['a', 'm', 'b', 'c', 's'],
  )
  const changed = structuredClone(b)
  changed.blocks[3].media = ['v2']
  assert.deepEqual(differences(b, changed), [{ action: 'replace', id: 's' }])
})
test('Подмена вкладки, адреса, документа или разрешения блокируется', async () => {
  for (const url of [
    addr,
    addr + '/edit',
    'https://hsedesign.ru.example/edit/' + id,
    'http://hsedesign.ru/edit/' + id,
  ])
    assert.equal(readTarget({ id: 42, url }), null)
  const tab = { id: 42, url: addr + '/edit/' + id }
  const binding = { ...readTarget(tab), grant: 'test' }
  let doc = 'document-1',
    granted = { ...binding },
    calls = 0
  const send = boundSend(
    {
      tabs: { get: async () => tab },
      storage: { session: { get: async () => ({ binding: granted }) } },
      scripting: {
        executeScript: async (data) => {
          calls++
          if (calls === 2) assert.equal(data.target.documentIds[0], 'document-1')
          return [{ frameId: 0, documentId: doc, result: { ok: true } }]
        },
      },
    },
    binding,
    () => {},
  )
  await send({ op: 'snapshot' })
  doc = 'different'
  await assert.rejects(send({ op: 'inspect' }))
  tab.url = addr + '/edit/' + 'b'.repeat(32)
  await assert.rejects(send({ op: 'inspect' }))
  tab.url = addr + '/edit/' + id
  granted.grant = 'rebound'
  await assert.rejects(send({ op: 'inspect' }))
  assert.equal(calls, 2)
})
test('Чтение проекта выдаёт только поля блоков, подпись, автор и теги остаются на сайте', async () => {
  const f = fixture({ project: { tags: ['тег'], description: 'Личное', longreadSign: 'private-value' } })
  await f.run()
  const snapshot = await f.send({ op: 'snapshot' })
  assert.equal(snapshot.blocks.length, 6)
  assert.ok(!/private-value|author-demo|Личное|тег/.test(JSON.stringify(snapshot)))
  assert.equal(snapshot.writable, true)
  const swapped = fixture({ mutate: (r) => r.attachments.reverse() })
  await assert.rejects(swapped.run(), /вложений/)
})
