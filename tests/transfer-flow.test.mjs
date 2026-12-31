import test from 'node:test'
import assert from 'node:assert/strict'
import { linkedDrafts, resetReview, stepNumber, targetChoice } from '../extension/transfer-flow.mjs'
import { explain, labels, setLanguage } from '../extension/i18n.mjs'

const common = { doc: { title: 'Оттиск', blocks: [] }, ids: {} }
const links = ['model:mock', 'hse:old', 'model:another'].map((target) => ({ target, common }))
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
  const partial = { target: 'hse:old', common: { ...common, partial: true } }
  const unavailable = { links: [links[0], partial], models: [], binding: { id: 'old' } }
  assert.deepEqual(linkedDrafts(unavailable), [])
  assert.equal(targetChoice(unavailable).kind, 'push')
})

test('Сверка доступна только для выбранного черновика с полной общей версией', () => {
  const binding = { id: 'fresh' }
  for (const base of [undefined, {}, { ...common, partial: true }]) {
    const current = { ...state, binding, links: [...links, { target: 'hse:fresh', common: base }] }
    assert.deepEqual(linkedDrafts(current, 'hse'), [])
    assert.equal(targetChoice(current).kind, 'push')
    assert.equal(linkedDrafts(current, 'model').length, 2)
  }
  const match = { target: 'hse:fresh', common }
  const current = { ...state, binding, links: [...links, match] }
  assert.deepEqual(linkedDrafts(current, 'hse'), [match])
  assert.equal(targetChoice(current).kind, 'sync')
  assert.equal(targetChoice(current, { kind: 'push' }).kind, 'push')
})

test('Подсказка для несвязанного черновика не отправляет к отсутствующей кнопке', () => {
  globalThis.document = { documentElement: {} }
  try {
    for (const locale of ['ru', 'en']) {
      setLanguage(locale)
      const message = explain(Error('notEmpty'))
      assert.ok(!message.includes(labels('sync')))
      assert.match(message, locale === 'ru' ? /пустой черновик/ : /empty draft/)
      assert.match(message, locale === 'ru' ? /общей версии/ : /common version/)
    }
  } finally {
    setLanguage('ru')
    delete globalThis.document
  }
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
