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

import { printDoc, typesetText } from '../extension/typesetter.mjs'

test('Кавычки, тире, диапазоны, подписи и единицы зависят от текста и не накапливают правки', () => {
  for (const [input, formatted] of [
    ['"Книга "Слово"" - в печати. Цена 100 руб.', '«Книга „Слово“»_— в_печати. Цена 100_руб.'],
    ['Открыто с 12:00 - 15:00 в "Зале".', 'Открыто с_12:00–15:00 в_«Зале».'],
    ['А. С. Пушкин, 1799-1837. До 20 кг за 8 000 ₽.', 'А._С._Пушкин, 1799–1837. До_20_кг за_8_000_₽.'],
    ['Из-за угла -- в город.', 'Из-за_угла_— в_город.'],
    ['"Paper" - a book', '“Paper”_— a_book'],
    ['- Добрый день!', '—_Добрый день!'],
  ]) {
    const value = typesetText(input)
    assert.equal(value, formatted.replaceAll('_', '\u00a0'))
    assert.equal(typesetText(value), value)
  }
  for (const raw of [
    '2026-02-25',
    'Путь https://example.org/a-2/12-18?q=test%20a',
    'Файл 30-42.jpg',
    '+7 (800) 123-45-67',
    '`title="Заголовок"`',
    'Почта hi@example.org',
    'В\nпарке',
    'Город-сад',
    'Код &#34;',
  ])
    assert.equal(typesetText(raw), raw)
})
test('У HTML меняются только видимые слова, без разрывов у границы тега', () => {
  const link =
    '<a href="https://example.org/2001-2020?x=3&y=b#notes" target="_blank" rel="noopener noreferrer">'
  const style = '<span style="font-weight: 800">'
  const raw = 'В ' + style + '"Книге"</span> - ' + link + 'рассказ <em>о</em> рынке</a><br>На площади'
  const result = typesetText(raw, true)
  assert.equal(
    result,
    'В\u00a0' +
      style +
      '«Книге»</span>\u00a0— ' +
      link +
      'рассказ <em>о</em>\u00a0рынке</a><br>На\u00a0площади',
  )
  assert.equal(typesetText(result, true), result)
  const doc = {
    title: '"Лист" - книга',
    blocks: [
      { format: 'html', type: 'text', text: raw, id: 'id1' },
      { type: 'image', caption: 'Лист - "вход"', anchor: 'В город', files: ['Снимок 12-15.png'] },
    ],
  }
  const original = structuredClone(doc)
  assert.deepEqual(printDoc(doc), {
    title: '«Лист»\u00a0— книга',
    blocks: [
      { ...doc.blocks[0], text: result },
      { ...doc.blocks[1], caption: 'Лист\u00a0— «вход»', anchor: 'В\u00a0город' },
    ],
  })
  assert.deepEqual(doc, original)
})
