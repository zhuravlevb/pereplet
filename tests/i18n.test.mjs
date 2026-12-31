import assert from 'node:assert/strict'
import test from 'node:test'
import { blockLabel, count, explain, labels, setLanguage } from '../extension/i18n.mjs'
import { normalize } from '../extension/model.mjs'

test('Русские и английские подсказки указывают, что сделать дальше', () => {
  globalThis.document = { documentElement: {} }
  try {
    setLanguage('ru')
    assert.equal(labels('pull'), 'Импортировать в Pereplet')
    assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 111].map(count), [
      '1 блок',
      '2 блока',
      '5 блоков',
      '11 блоков',
      '12 блоков',
      '21 блок',
      '22 блока',
      '111 блоков',
    ])
    assert.match(explain('uncertainUpload'), /Проверьте/)
    assert.equal(explain({ message: 'invalid', detail: 'Проверьте project.json' }), 'Проверьте project.json')
    setLanguage('en')
    assert.equal(labels('pull'), 'Import into Pereplet')
    assert.equal(blockLabel('text'), 'Text')
    assert.equal(labels('appearance'), 'Appearance')
    assert.equal(count(2), '2 blocks')
    assert.match(explain('chooseFiles'), /Choose files/)
    assert.match(explain('Ошибка чтения blocks.json'), /blocks.json/)
    assert.match(explain('Не удалось распознать редактор [HSE-BLOCKS-SIGNATURE].'), /HSE-BLOCKS-SIGNATURE/)
    assert.match(explain('Редактор отклонил чтение. HTTP 401. Проверьте вход в аккаунт.'), /HTTP 401/)
    assert.throws(
      () => normalize({ version: 1, title: 'T', blocks: [{ type: 'heading', text: 'a'.repeat(801) }] }),
      (e) => /Block 1/.test(explain(e)) && /800 characters/.test(explain(e)),
    )
    for (const key of [
      'chooseFiles',
      'missingMedia',
      'cover_size',
      'missing_cover',
      'checking_cover',
      'existing_cover',
      'background',
      'localEditor',
      'uncertain',
      'uncertainUpload',
      'manualEdit',
      'confirmRemove',
      'anchor',
      'missing_media',
      'dirty',
      'invalid',
      'empty',
      'id',
      'readOnly',
      'stale_media',
      'dimensions',
    ]) {
      assert.notEqual(explain(key), key)
      assert.doesNotMatch(explain(key), /[А-Яа-яЁё]/u)
    }
  } finally {
    setLanguage('ru')
    delete globalThis.document
  }
})
