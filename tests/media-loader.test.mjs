import test from 'node:test'
import assert from 'node:assert/strict'
import { loadMedia, release, reusableImages, urlOf } from '../extension/media-loader.mjs'

const asset = { name: 'frame.png', uses: 1, copy: 'one', source: 'original', width: 800, height: 600 }
const more = Array.from({ length: 6 }, (_, index) => [index, { ...asset, index }])
const blob = (txt) => new Blob([txt])

test('Плейсхолдеры готовы сразу, каждое изображение появляется отдельно, одновременно загружаются до трёх', async (t) => {
  t.after(() => release())
  const waiting = new Map()
  const load = (a) => new Promise((resolve) => waiting.set(a.index, resolve))
  const media = loadMedia([...more, more[0]], load)
  assert.equal(media.size, 0)
  assert.equal(media.pending.size, 6)
  assert.equal(media.pending.get(0).asset.width, 800)
  assert.deepEqual([...waiting.keys()], [0, 1, 2])
  const ready = Array.from(media.pending.values(), (x) => x.ready)
  waiting.get(2)(blob('three'))
  assert.match(await ready[2], /^blob:/)
  assert.equal(media.size, 1)
  assert.equal(media.pending.has(2), false)
  assert.equal(media.pending.has(0), true)
  assert.equal(waiting.size, 4)
  for (const i of [1, 0, 3, 5, 4]) {
    waiting.get(i)(blob(i))
    assert.equal(await ready[i], media.get(i))
  }
  assert.equal(waiting.size, 6)
  assert.equal(media.pending.size, 0)
})

test('Уход с экрана отменяет запросы, освобождает URL и отбрасывает запоздавшие ответы', async (t) => {
  t.after(() => release())
  const answers = []
  const errors = []
  const media = loadMedia(
    more,
    (a, signal) =>
      new Promise((resolve, reject) => {
        answers.push({ signal, resolve, reject })
      }),
    (e) => errors.push(e),
  )
  const ready = Array.from(media.pending.values(), (x) => x.ready)
  answers[0].resolve(blob('saved'))
  const url = await ready[0]
  const kept = new Map([['new', url]])
  release(kept)
  assert.ok(answers.every((a) => a.signal.aborted))
  answers[1].reject(Error('aborted'))
  answers[2].resolve(blob('late'))
  answers[3].resolve(blob('also late'))
  assert.deepEqual(await Promise.all(ready), [url, ...Array(5).fill(undefined)])
  assert.equal(answers.length, 4)
  assert.equal(media.pending.size, 0)
  assert.equal(media.size, 1)
  assert.equal(errors.length, 0)
  assert.equal(await (await fetch(url)).text(), 'saved')
  release()
  await assert.rejects(fetch(url))
})

test('Ошибка одного файла не задерживает остальные, готовая копия не загружается повторно', async (t) => {
  t.after(() => release())
  const saved = urlOf(blob('kept'))
  const problems = [],
    calls = []
  const media = loadMedia(
    more,
    async (a) => {
      calls.push(a.index)
      if (a.index === 1) throw Error('missing_media')
      return blob('ok')
    },
    (e) => problems.push(e.message),
    new Map([[0, saved]]),
  )
  await Promise.all(Array.from(media.pending.values(), (x) => x.ready))
  assert.equal(media.size, 5)
  assert.equal(media.get(0), saved)
  assert.equal(media.has(1), false)
  assert.equal(calls.includes(0), false)
  assert.deepEqual(problems, ['missing_media'])
})

test('Между версиями повторно используется только тот же файл той же презентации и с тем же хешем', () => {
  const doc = (change = {}, rest = {}) => ({
    library_id: 'a',
    project_id: 'b',
    validation: { assets: [{ ...asset, ...change }] },
    ...rest,
  })
  const images = new Map([[asset.name, 'blob:loaded']])
  assert.deepEqual(reusableImages(doc(), doc(), images), images)
  for (const next of [
    doc({ copy: 'two' }),
    doc({ uses: 0 }),
    doc({ copy: null }),
    doc({ name: 'other.png' }),
    doc({}, { library_id: 'c' }),
    doc({}, { project_id: 'x' }),
    doc({ error: 'stale' }),
  ])
    assert.equal(reusableImages(next, doc(), images).size, 0)
  const bad = doc({ error: 'stale' })
  assert.deepEqual(reusableImages(bad, bad, images), images)
  assert.equal(reusableImages(doc({ error: 'stale', source: 'new' }), bad, images).size, 0)
  assert.equal(reusableImages(doc(), null, images).size, 0)
})
