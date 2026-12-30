import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './fixture.mjs'
import { normalize, richParts } from '../extension/model.mjs'
import { readRemote } from '../extension/merge.mjs'
const samples = JSON.parse(readFileSync(new URL('./markup.json', import.meta.url)))
const source = (text) => ({ version: 1, title: 'Печать', blocks: [{ type: 'text', format: 'html', text }] })
test('HTML из редактора сохраняет текст, силу начертания, подложку и адрес при переносе туда и обратно', async () => {
  const text = samples.valid.join('<br>')
  assert.equal(normalize(source(text)).blocks[0].text, text)
  assert.equal(
    richParts(samples.valid.slice(0, 5).join('<br>')).plain,
    'жирный текст\nнаклонный текст\nвыделенный текст\nзаголовок\n\nссылка',
  )
  const f = fixture()
  await f.run(source(text))
  assert.equal(f.rows[0].text, text)
  const snapshot = await f.send({ op: 'snapshot' })
  const result = await readRemote(snapshot, null, f)
  assert.deepEqual(result.skipped, [])
  assert.equal(result.doc.blocks[0].text, text)
})
test('Для неверного стиля подсказка упоминает span и номер блока', () => {
  assert.throws(() => normalize(source('<span style="display:none">Текст</span>')), /Блок 1.*span/)
})
test('Проверки совпадают в форме и в сериализованном вызове редактора', async () => {
  const f = fixture()
  const { stamp, count } = await f.inspect()
  for (const text of samples.invalid) {
    assert.throws(() => normalize(source(text)), undefined, text)
    const result = await f.send({
      op: 'append',
      stamp,
      count,
      block: { style: 'normal', format: 'html', color: 'white', text, ids: [], caption: '', anchor: '' },
    })
    assert.equal(result.ok, false, text)
  }
  assert.equal(f.rows.length, 0)
})
test('Исчезнувшая ссылка или смена адреса не проходят обратную проверку', async () => {
  const f = fixture({
    mutate: (r) => {
      r.text = r.text.replace('google.com', 'example.org')
    },
  })
  await assert.rejects(f.run(source(samples.valid[4])), /отличается от плана/)
})
