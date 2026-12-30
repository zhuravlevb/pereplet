import test from 'node:test'
import assert from 'node:assert/strict'
import {
  allocateMedia,
  embedURL,
  identifiers,
  mediaRules,
  readTable,
  validatePick,
} from '../extension/form-values.mjs'
import { normalize } from '../extension/model.mjs'

test('Copy an embed address without rendering any share HTML', () => {
  const embed =
    '<iframe allowfullscreen src="https://vk.com/video_ext.php?oid=8&amp;id=7" height="300"></iframe>'
  assert.equal(embedURL(embed), 'https://vk.com/video_ext.php?oid=8&id=7')
  assert.equal(embedURL('https://rutube.ru/video/b4/?t=0'), 'https://rutube.ru/play/embed/b4/')
  assert.equal(
    embedURL('https://www.youtube.com/embed/Example0000'),
    'https://www.youtube.com/watch?v=Example0000',
  )
  for (const html of [
    '<iframe src="http://example.org">',
    '<iframe src="https://example.org" srcdoc="xx"></iframe>',
    '<iframe data-src="https://example.org"></iframe>',
    '<iframe src="https://example.org"><script></script></iframe>',
  ]) {
    assert.throws(() => embedURL(html), /playerLink/)
  }
  for (const url of [
    'https://youtube.com.play.example.org/embed/Example0000',
    'https://vimeo.com.evil.example/1',
    '<script>',
    'javascript:void(0)',
  ]) {
    assert.throws(() =>
      normalize({ version: 1, title: 'Film', blocks: [{ type: 'video', url: embedURL(url) }] }),
    )
  }
})

test('Resolve project share URLs and preserve the order of IDs', () => {
  const first = 'ab'.repeat(16),
    second = '02'.repeat(16)
  assert.deepEqual(identifiers(`https://hsedesign.ru/project/vesna-${first}?x=y\n${second}`, true), [
    first,
    second,
  ])
  assert.deepEqual(identifiers('one\ttwo;abc-123, 123'), ['one', 'two', 'abc-123', '123'])
  assert.throws(() => identifiers(`https://example.org/project/vesna-${first}`, true), /projectLink/)
  assert.throws(() => identifiers('https://hsedesign.ru/project/without-id', true), /projectLink/)
})

test('Read CSV or a rectangular clipboard range without guessing missing data', () => {
  const table = [
    ['День', 'Доля'],
    ['Вс', '12,5'],
    ['Пн', '10'],
  ]
  assert.deepEqual(readTable('\uFEFFДень;Доля\r\nВс;12,5\r\nПн;10\r\n'), table)
  assert.deepEqual(readTable('День\tДоля\n"Вс"\t12,5\nПн\t10'), table)
  assert.deepEqual(readTable('День,Доля\nВс,"12,5"\nПн,10'), table)
  assert.equal(readTable('Name,Count\n"One, ""two""",1\nZ,2')[1][0], 'One, "two"')
  assert.equal(readTable('Name,Count\n"one\ntwo",2\nz,0')[1][0], 'one\ntwo')
  for (const broken of [
    'A\nB\nC',
    'X,Y\nA,1',
    'X,Y\nA,1\nB',
    'X,Y\nA,1\nB,"2',
    'X,Y\nA,1\nB,"2"x',
    'x'.repeat(1024 ** 2 + 1),
    'X,Y\n' + 'A,0\n'.repeat(1001),
  ])
    assert.throws(() => readTable(broken), /tableShape/)
})

test('Bound the file picker by role, extension, size and slot count', () => {
  assert.equal(mediaRules('slider').max, 15)
  assert.equal(mediaRules('pair').min, 2)
  assert.equal(mediaRules('model', true).min, 0)
  assert.doesNotThrow(() => validatePick('audio', [{ name: 'T.WAV', size: 128 * 1024 ** 2 }]))
  assert.throws(() => validatePick('audio', [{ name: 'T.wav', size: 128 * 1024 ** 2 + 1 }]), /binarySize/)
  assert.throws(() => validatePick('model', [{ name: 'T.jpg', size: 4 }]), /wrongFormat/)
  assert.throws(() => validatePick('model', [{ name: 'T.gif', size: 4 }], true), /wrongFormat/)
  assert.throws(
    () => validatePick('model', [{ name: 'T.png', size: 10 * 1024 ** 2 + 1 }], true),
    /posterSize/,
  )
  assert.throws(() => validatePick('audio', Array(31)), /fileCount/)
  assert.throws(() => validatePick('pair', [{ name: 'T.jpg', size: 0 }]), /imageSize/)
})

test('Only a private slot may replace an original under its current name', () => {
  const old = [
    { name: 'private.png', uses: 1 },
    { name: 'shared.png', uses: 2 },
    { name: 'book.jpg', uses: 1, is_cover: true },
    { name: 'orphan.png', uses: 0 },
  ]
  const fresh = (name) => ({ name, original: name, file: { name } })
  const { files, assets } = allocateMedia(
    [
      fresh('private.png'),
      fresh('shared.png'),
      fresh('book.jpg'),
      fresh('orphan.png'),
      fresh('New.glb'),
      fresh('new.glb'),
      fresh('New-2.glb'),
    ],
    old,
  )
  assert.deepEqual(files, [
    'private.png',
    'shared-2.png',
    'book-2.jpg',
    'orphan-2.png',
    'New.glb',
    'new-3.glb',
    'New-2.glb',
  ])
  assert.deepEqual([...assets.keys()], files)
  assert.equal(assets.get('new-3.glb').name, 'new.glb')
  assert.deepEqual(allocateMedia([{ name: 'private.png' }, fresh('private.png')], old).files, [
    'private.png',
    'private-2.png',
  ])
  assert.equal(
    allocateMedia([{ ...fresh('private.png'), original: 'other.png' }], old).files[0],
    'private-2.png',
  )
})

import { describeBlock } from '../extension/compare-fields.mjs'
import { setLanguage } from '../extension/i18n.mjs'
test('Review shows the disputed property even when both posts have the same title', () => {
  const quote = { type: 'quote', text: 'Здесь был дом', author: 'Редактор', marks: 'type2' }
  const other = { ...quote, marks: 'type1' }
  assert.match(describeBlock(quote, other), /Ёлочки/)
  assert.match(describeBlock(other, quote), /Лапки/)
  assert.match(describeBlock({ ...quote, marks: undefined }, quote), /Без кавычек/)
  const chart = {
    type: 'infographic',
    chart_type: 'line',
    columns: ['Когда', 'Число'],
    rows: [
      ['Пн', '2'],
      ['Вт', '5'],
    ],
  }
  const changes = describeBlock(chart, {
    ...chart,
    rows: [
      ['Пн', '2'],
      ['Вт', '4'],
    ],
  })
  assert.match(changes, /Вт · 5/)
  assert.doesNotMatch(changes, /Пн/)
  const file = { type: 'audio', files: ['one.wav'], media: ['0123456789abcdef'] }
  assert.match(describeBlock(file, { ...file, media: ['x'] }), /one\.wav · 0123456789ab/)
  const locale = globalThis.document
  try {
    globalThis.document = { documentElement: {} }
    setLanguage('en')
    assert.match(describeBlock(quote, other), /Guillemets/)
    setLanguage('ru')
  } finally {
    if (locale) globalThis.document = locale
    else delete globalThis.document
  }
})
