import test from 'node:test'
import assert from 'node:assert/strict'
import { api, request, useKey } from '../extension/api.mjs'

test('Две точки внутри имени файла допустимы, переход между папками запрещён', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('png'))
  useKey('fake-test-key')
  const name = 'Мой разворот..png'
  const img = await api.media({ library_id: 'works', project_id: 'pp-id', revision: 'x' }, name)
  assert.equal(await img.text(), 'png')
  assert.equal(
    mock.mock.calls[0].arguments[0],
    'http://127.0.0.1:8765/api/libraries/works/projects/pp-id/media/' +
      encodeURIComponent(name) +
      '?optimized=true&revision=x',
  )
  for (const bad of [
    '../dir',
    '/test/../dir',
    '/%2e%2e/dir',
    '/./file',
    '/test\\file',
    '//other',
    '/file#x',
  ]) {
    await assert.rejects(request(bad), /path/)
  }
  assert.equal(mock.mock.callCount(), 1)
})
