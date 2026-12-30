import test from 'node:test'
import assert from 'node:assert/strict'
import { reorder } from '../extension/reorder.mjs'

test('Переносит только выбранный блок и сохраняет порядок остальных и вложения', () => {
  const blocks = Array.from({ length: 10 }, (_, id) => ({ id, files: [id + '.png'] }))
  for (const [from, to] of [
    [2, 5],
    [9, 0],
    [0, 9],
    [3, 3],
  ]) {
    const next = reorder(blocks, from, to)
    assert.equal(next[to], blocks[from])
    assert.deepEqual(
      next.filter((_, i) => i !== to),
      blocks.filter((_, i) => i !== from),
    )
    assert.deepEqual(reorder(next, to, from), blocks)
  }
  assert.deepEqual(
    blocks.map((x) => x.id),
    Array.from({ length: 10 }, (_, id) => id),
  )
  for (const pos of [-1, 10, 1.5, NaN]) assert.throws(() => reorder(blocks, 0, pos), /stale/)
})
