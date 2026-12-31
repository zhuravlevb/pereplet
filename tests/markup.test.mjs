import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './fixture.mjs'
import { normalize, richParts } from '../extension/model.mjs'
import { readRemote } from '../extension/merge.mjs'
import { highlightEdit } from '../extension/form-values.mjs'
const samples = JSON.parse(readFileSync(new URL('./markup.json', import.meta.url)))
const source = (text) => ({ version: 1, title: 'Печать', blocks: [{ type: 'text', format: 'html', text }] })
test('Можно выбрать произвольный цвет, сменить его и убрать с части фразы без вложенных span', async () => {
  const phrase = 'Один два три'
  function apply(text, word, color) {
    const first = text.indexOf(word)
    const edit = highlightEdit(text, first, first + word.length, color)
    const result = text.slice(0, edit.from) + edit.replacement + text.slice(edit.to)
    assert.equal(result.slice(edit.anchor, edit.focus), word)
    assert.equal(richParts(result).plain, phrase)
    return result
  }
  const one = apply(phrase, phrase, '#000000')
  const two = apply(one, phrase, '#13aCF7')
  assert.equal(two, '<span style="background: #13ACF7">Один два три</span>')
  assert.equal(apply(two, phrase, '#13acf7'), phrase)
  const three = apply(two, 'два', '#ffffff')
  assert.ok(three.includes('</span><span style="background: #FFFFFF">два</span><span'))
  assert.ok(apply(three, 'два', '#FFFFFF').includes('</span>два<span'))
  const f = fixture()
  await f.run(source(three))
  const result = await readRemote(await f.send({ op: 'snapshot' }), null, f)
  assert.equal(result.doc.blocks[0].text, three)
})
test('Маркер отклоняет невалидный цвет, пустой выбор, повреждение тегов и слишком длинную разметку', () => {
  for (const bad of ['red', '#FFF', '#EADF0099', '#123456; display:none', '123456'])
    assert.throws(() => highlightEdit('Текст', 0, 1, bad), /color/)
  assert.throws(() => highlightEdit('Текст', 0, 0, '#000000'), /selection/)
  assert.throws(() => highlightEdit('A'.repeat(2400), 0, 1, '#FFFFFF'), /length/)
  assert.throws(() => highlightEdit('<em>Текст</em>', 1, 6, '#123456'))
})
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
