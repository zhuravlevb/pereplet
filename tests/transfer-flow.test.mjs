import test from 'node:test'
import assert from 'node:assert/strict'
import { linkedDrafts, resetReview, stepNumber, targetChoice } from '../extension/transfer-flow.mjs'

const links = ['model:mock', 'hse:old', 'model:another'].map((target) => ({ target, common: {} }))
const models = [{ id: 'mock' }, { id: 'another' }]
const state = { links, models }

test('the tab picked in the toolbar takes priority over an old rehearsal', () => {
  assert.deepEqual(targetChoice({ ...state, binding: { id: 'fresh' } }), {
    mode: 'hse',
    kind: 'push',
    selected: 'fresh',
  })
  assert.deepEqual(targetChoice({ ...state, binding: { id: 'old' } }), {
    mode: 'hse',
    kind: 'sync',
    selected: 'old',
  })
  assert.deepEqual(targetChoice(state), { mode: 'model', kind: 'sync', selected: 'mock' })
})

test('an unbound editor never inherits a tab from the project history', () => {
  assert.deepEqual(targetChoice({ links: [], models }), { mode: 'hse', kind: 'push', selected: undefined })
  assert.deepEqual(targetChoice(state, { mode: 'hse', selected: 'old' }), {
    mode: 'hse',
    kind: 'sync',
    selected: undefined,
  })
  const partial = { target: 'hse:old', common: { partial: true } }
  const unavailable = { links: [links[0], partial], models: [], binding: { id: 'old' } }
  assert.deepEqual(linkedDrafts(unavailable), [])
  assert.equal(targetChoice(unavailable).kind, 'push')
})

test('a specific selection survives review and an inactive source cannot leak into a new draft', () => {
  for (const kind of ['pull', 'sync']) {
    const selected = { mode: 'model', kind, selected: 'another' }
    assert.deepEqual(targetChoice(state, selected), selected)
    assert.equal(targetChoice({ ...state, models: [models[0]] }, selected).selected, 'mock')
  }
  assert.equal(targetChoice(state, { mode: 'model', kind: 'push', selected: 'mock' }).selected, undefined)
  assert.equal(targetChoice({ ...state, binding: { id: 'old' } }, { mode: 'hse', kind: 'push' }).kind, 'push')
})

test('returning to selection clears every approval but keeps draft and options', () => {
  const changed = {
    step: 'review',
    plan: { ready: true },
    confirmRemove: true,
    choices: { b1: 'local' },
    selected: 'another',
    typography: false,
    autoCover: false,
    autoColor: false,
    doc: { version: 'a' },
  }
  const back = { ...changed, ...resetReview() }
  assert.equal(back.step, 'select')
  assert.equal(back.plan, null)
  assert.equal(back.confirmRemove, false)
  assert.deepEqual(back.choices, {})
  for (const key of ['selected', 'typography', 'autoCover', 'autoColor', 'doc'])
    assert.equal(back[key], changed[key])
  assert.deepEqual(['select', 'review', 'resume', 'run'].map(stepNumber), [1, 2, 2, 3])
})
