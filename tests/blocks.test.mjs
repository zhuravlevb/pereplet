import assert from 'node:assert/strict'
import test from 'node:test'
import fixtures from './blocks.json' with { type: 'json' }
import { layouts, normalize, measure } from '../extension/model.mjs'
import { assetLimit, imageFile } from '../extension/contracts.mjs'

const { blocks, title, version, invalid, more } = fixtures
const only = (...items) => normalize({ title, version, blocks: items })
test('Схема принимает 18 видов блоков в порядке меню HSE Design', () => {
  assert.equal(Object.keys(layouts).length, 18)
  assert.deepEqual(
    Object.keys(layouts),
    blocks.map((b) => b.type),
  )
  assert.equal(new Set(Object.values(layouts).map((t) => t.style)).size, 18)
  assert.deepEqual(only(...blocks), { title, version, blocks })
  for (const block of more) assert.deepEqual(only(block).blocks[0], block)
})
test('Проверки полей, ссылок, файлов, длины и одиночных блоков совпадают с ядром', () => {
  for (const block of invalid) assert.throws(() => only(block), undefined, JSON.stringify(block))
  for (const single of blocks.slice(-2))
    assert.throws(() => only(single, { ...single, anchor: 'Новое' }), /один раз/)
  assert.throws(() => only({ type: 'quote', text: 'А'.repeat(801), author: 'А' }))
  assert.throws(() => only({ type: 'quote', text: 'А'.repeat(20), author: '🙂'.repeat(30) }))
  assert.throws(() => only({ type: 'audio', files: Array(31).fill('a.mp3') }))
  assert.throws(() => only({ type: 'link', text: '...', url: 'https://example.org/a\nb' }))
  assert.throws(() =>
    only({
      type: 'infographic',
      chart_type: 'donut',
      rows: [
        ['A', '0'],
        ['B', '0'],
      ],
      columns: ['A', 'B'],
    }),
  )
  assert.throws(() => only(JSON.parse('{"type":"audio","files":["a.wav"],"__proto__":{}}')))
})
test('Проверка заголовков перед переносом отличает аудио и 3D от изображений', () => {
  const header = (text) => Buffer.concat([Buffer.from(text, 'binary'), Buffer.alloc(64)])
  const wav = header('RIFF\0\0\0\0WAVE')
  const glb = header('glTF\x02\0\0\0\0\0\0\0\0\0\0\0JSON')
  glb.writeUInt32LE(glb.length, 8)
  const mp3 = header('\xff\xfb\x90\xc0')
  const fbx = header('Kaydara FBX Binary  \0\x1a\0')
  for (const [name, bytes, mime] of [
    ['1.WAV', wav, 'audio/wav'],
    ['1.mp3', mp3, 'audio/mpeg'],
    ['1.glb', glb, 'model/gltf-binary'],
    ['1.fbx', fbx, 'model/fbx'],
  ]) {
    assert.deepEqual(measure(name, bytes), { size: bytes.length, mime })
    assert.equal(imageFile(name), false)
    assert.equal(assetLimit(name), 128 * 1024 ** 2)
    assert.throws(() => measure(name, Buffer.alloc(80)))
    assert.throws(() => measure('1.jpg', bytes))
  }
})
