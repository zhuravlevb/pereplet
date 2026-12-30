import test from 'node:test'
import assert from 'node:assert/strict'
import { bindWords } from '../extension/typography.mjs'

test('Короткие слова остаются со следующим словом в начале и середине заголовков и подписей', () => {
  const title = 'Навигация для книжной ярмарки «Поле»'
  assert.equal(bindWords(title), 'Навигация для\u00a0книжной ярмарки «Поле»')
  assert.equal(
    bindWords('В зале и на улице. «О книгах»'),
    'В\u00a0зале и\u00a0на\u00a0улице. «О\u00a0книгах»',
  )
  assert.equal(
    bindWords('Из-за угла, к 12 часам, об этом, при входе.'),
    'Из-за\u00a0угла, к\u00a012 часам, об\u00a0этом, при\u00a0входе.',
  )
  assert.equal(bindWords('Covers for a project'), 'Covers for\u00a0a\u00a0project')
})
test('Набор сохраняет ручные переносы, имена, знаки препинания и готовые неразрывные пробелы', () => {
  for (const sample of [
    'Снова в\nпути',
    '/на диске',
    'https://example.org/in the',
    'А. В. Иванов',
    'текст\tна\tбумаге',
    'у\u00a0реки',
    'Проект на',
    'А — Б',
    'Ярмарка  в  городе',
  ]) {
    assert.equal(bindWords(sample), sample)
  }
  const once = bindWords('Слева и справа от входа')
  assert.equal(bindWords(once), once)
})
