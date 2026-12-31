// Client-side access decisions for the exact injected function. This never runs
// site JavaScript and never uses an external account or browser profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fixture, id, lgid } from './fixture.mjs'
import { execute, inspectResume, planTransfer } from '../extension/transfer.mjs'
import { draftMessages, readOnlyReason } from '../extension/draft.mjs'
import { explain, setLanguage } from '../extension/i18n.mjs'
import { nativeBlock } from '../extension/merge.mjs'

const actor = 'author-demo'
const local = {
  head: 'a'.repeat(40),
  revision: 'b'.repeat(64),
  library_id: 'works',
  project_id: 'work',
  meta: { title: 'Тест' },
  changed: [],
  validation: { assets: [], valid: true },
  blocks: [{ id: 'one', type: 'text', text: 'Работа для портфолио.' }],
}

function portal(options = {}) {
  const value = {
    projectId: id,
    longreadId: lgid,
    anchors: [],
    profileId: actor,
    isEditable: true,
    isLMS: false,
    ...options,
  }
  return { __reactFiber$test: { return: { memoizedProps: { value } } } }
}

function setup(opts = {}) {
  const f = fixture(opts)
  const editor = {
    id,
    model: false,
    async send(job) {
      const result = await f.send(job)
      if (!result.ok) throw Error(result.error)
      return result
    },
  }
  const io = {
    editor,
    local: async () => structuredClone(local),
    record: async (job) => ({ version: job.version + 1 }),
  }
  const plan = () => planTransfer({ editor, local, kind: 'push' })
  return { f, io, plan }
}

const withoutStorage = {
  getItem(key) {
    assert.equal(key, 'userId')
    return null
  },
}
const team = { teams: [{ moderationType: 3 }] }
test('Пустой черновик может остаться без названия при переносе и последующей сверке', async () => {
  for (const title of [null, [], [{ lang: 'Ru', name: '' }], [{ lang: 'Ru', name: ' \u00a0 ' }]]) {
    const { f, io, plan } = setup({ project: { title } })
    const { job, ready } = await plan()
    assert.equal(ready, true)
    assert.deepEqual(
      job.body.remoteOps.map((x) => x.action),
      ['append'],
    )
    const common = await execute(job, io)
    assert.equal(job.state, 'done')
    assert.equal(common.doc.title, local.meta.title)
    assert.deepEqual(f.project.title, title)
    const compared = await planTransfer({ editor: io.editor, local, kind: 'sync', common })
    assert.equal(compared.reason, 'same')
    assert.deepEqual(compared.job.body.localOps, [])
    assert.deepEqual(compared.job.body.remoteOps, [])
    assert.equal(f.rows.length, 1)
    const pull = await planTransfer({ editor: io.editor, kind: 'pull', library: 'works' })
    assert.equal(pull.reason, 'incomplete')
  }
})

test('Для подписи хватает карточки выбранного проекта без блоков, профиля и загрузчика', async () => {
  const f = fixture({
    unknown: true,
    project: {
      title: [
        { lang: 'En', name: 'Book' },
        { lang: 'Ru', name: 'Книга' },
      ],
    },
  })
  assert.deepEqual(await f.send({ op: 'title' }), { ok: true, title: 'Книга' })
  f.project.title = []
  assert.deepEqual(await f.send({ op: 'title' }), { ok: true, title: '' })
  assert.deepEqual(f.log, ['project', 'project'])
  assert.deepEqual(f.keys, [])
})

test('Отсутствующее или повреждённое поле названия не открывает запись в черновик', async () => {
  for (const title of [undefined, 'Тест', [{}], [{ name: 3 }]]) {
    const { f, plan } = setup({ project: { title } })
    await assert.rejects(plan(), { message: 'draftMetadata' })
    assert.equal((await f.send({ op: 'title' })).ok, false)
    assert.equal(f.rows.length, 0)
  }
})

test('Пустое название не разрешает перенос в чужой, опубликованный или заполненный черновик', async () => {
  for (const [project, reason] of [
    [{ authorId: 'other' }, 'draftOwner'],
    [{ status: 1 }, 'draftPublished'],
    [{ coAuthors: [{}] }, 'draftShared'],
  ]) {
    const { f, plan } = setup({ project: { title: [], ...project } })
    await assert.rejects(plan(), { message: reason })
    assert.equal(f.rows.length, 0)
  }
  const { f, io, plan } = setup({ project: { title: [] } })
  await execute((await plan()).job, io)
  await assert.rejects(plan(), { message: 'notEmpty' })
  assert.equal(f.rows.length, 1)
})

test('Название, введённое после проверки, требует нового плана. Непустое название должно совпадать', async () => {
  const { f, io, plan } = setup({ project: { title: [] } })
  const { job } = await plan()
  f.project.title = [{ lang: 'Ru', name: 'Уже не пустой' }]
  await assert.rejects(execute(job, io), { message: 'stale' })
  await assert.rejects(plan(), { message: 'differentTitle' })
  f.project.title = [
    { lang: 'Ru', name: '' },
    { lang: 'En', name: 'Another title' },
  ]
  await assert.rejects(plan(), { message: 'differentTitle' })
  assert.equal(f.rows.length, 0)
})

test('Новая подпись на сайте после переноса без названия видна при сверке', async () => {
  const { f, io, plan } = setup({ project: { title: [] } })
  const common = await execute((await plan()).job, io)
  f.project.title = [{ lang: 'Ru', name: 'Название из редактора' }]
  const compared = await planTransfer({ editor: io.editor, local, kind: 'sync', common })
  assert.deepEqual(compared.job.body.localOps, [{ action: 'title', title: 'Название из редактора' }])
  assert.equal(compared.job.body.remoteOps.length, 0)
})

const denied = [
  [{ project: { status: 1 } }, 'draftPublished'],
  [{ project: { status: 10 } }, 'draftLink'],
  [{ project: { contexts: ['lmshseproject'] }, anchors: [portal()] }, 'draftCourse'],
  [{ project: { contexts: ['LMSProject'] } }, 'draftCourse'],
  [{ anchors: [portal({ isLMSMain: true })] }, 'draftCourse'],
  [{ anchors: [portal({ isLMS: true })] }, 'draftCourse'],
  [{ project: team }, 'draftTeam'],
  [{ project: { coAuthorIds: ['other'] } }, 'draftShared'],
  [{ project: { coAuthors: [{ accountId: 'other' }] } }, 'draftShared'],
  [{ project: { projectType: 't-shape' } }, 'draftSlides'],
  [{ project: { projectType: 'fixed-ratio-large' } }, 'draftSlides'],
  [{ anchors: [portal({ coverContent: { firstAsCover: true } })] }, 'draftSlides'],
  [{ project: { projectType: 'custom' } }, 'draftView'],
  [{ project: { contexts: {} } }, 'draftMetadata'],
  [{ project: { authorId: 'other' } }, 'draftOwner'],
  [{ storage: withoutStorage }, 'draftProfile'],
  [{ storage: { getItem: () => 'null' } }, 'draftProfile'],
  [
    {
      storage: {
        getItem() {
          throw Error('private-detail')
        },
      },
    },
    'draftStorage',
  ],
  [{ storage: withoutStorage, anchors: [portal({ projectId: lgid })] }, 'draftProfile'],
  [{ storage: withoutStorage, anchors: [portal({ longreadId: id })] }, 'draftProfile'],
  [{ storage: withoutStorage, anchors: [portal({ profileId: 'someone-else' })] }, 'draftOwner'],
  [
    { storage: withoutStorage, anchors: [portal()], project: { authorId: null, creatorId: null } },
    'draftProfile',
  ],
  [{ anchors: [portal({ profileId: 'someone-else' })] }, 'draftAccount'],
  [{ anchors: [portal({ isEditable: false })] }, 'draftLocked'],
  [{ anchors: [portal({ disableNewPosts: true })] }, 'draftLocked'],
  [{ anchors: [portal(), portal()] }, 'draftMetadata'],
]

test('Причина отказа доходит до плана без данных профиля и исключений браузера', async () => {
  for (const [options, reason] of denied) {
    const { f, plan } = setup(options)
    const snapshot = await f.send({ op: 'snapshot' })
    assert.equal(snapshot.ok, true, reason)
    assert.equal(snapshot.writable, false, reason)
    assert.equal(snapshot.readOnlyReason, reason)
    assert.doesNotMatch(
      JSON.stringify(snapshot),
      /author-demo|someone-else|private-detail|accountId|profileId/,
    )
    assert.equal(snapshot.edits, undefined)
    await assert.rejects(plan(), { message: reason })
    assert.deepEqual(f.log, ['project', 'read', 'project', 'read'])
    assert.deepEqual(f.uploads, [])
  }
})

test('Обычные черновики из профиля проходят проверку, в том числе shadow и проекты команд', async () => {
  for (const options of [
    { project: { projectType: 'container' } },
    { project: { projectType: 'fluid' } },
    { project: { projectType: 'shadow' } },
    { project: { projectType: null, longread: { viewType: 'shadow' } } },
    { project: { ...team, contexts: ['hsedesign'] }, anchors: [portal()] },
    { storage: withoutStorage, anchors: [portal()] },
    {
      storage: withoutStorage,
      anchors: [portal({ longreadId: id }), portal()],
      project: { ...team, projectType: 'shadow' },
    },
  ]) {
    const { f, io, plan } = setup(options)
    const review = await plan()
    assert.equal(review.ready, true)
    assert.equal(review.job.body.expected.writable, true)
    assert.doesNotMatch(JSON.stringify(review.job), /author-demo|accountId|profileId|userId/)
    assert.deepEqual(f.rows, [])
    await execute(review.job, io)
    assert.equal(f.rows.length, 1)
    assert.equal(f.rows[0].text, local.blocks[0].text)
    await assert.rejects(plan(), { message: 'notEmpty' })
  }
})

test('Смена профиля и добавление соавтора после проверки блокируют запись, загрузку и продолжение', async () => {
  for (const [reason, change] of [
    [
      'draftOwner',
      (f, account) => {
        account.current = 'other'
      },
    ],
    [
      'draftShared',
      (f) => {
        f.project.coAuthorIds = ['another']
      },
    ],
    [
      'draftProfile',
      (f, account) => {
        account.current = null
      },
    ],
  ]) {
    const account = { current: actor }
    const { f, io, plan } = setup({ storage: { getItem: () => account.current } })
    const { job } = await plan()
    const { stamp, count } = job.body.expected
    change(f, account)
    await assert.rejects(execute(job, io), { message: reason })
    assert.equal(job.body.pending, null)
    await assert.rejects(inspectResume(job, io), { message: reason })
    const block = nativeBlock(local.blocks[0], [])
    for (const op of ['append', 'upload', 'background', 'cover']) {
      const res = await f.send({ op, stamp, count, block })
      assert.equal(res.error, reason)
    }
    assert.equal(f.rows.length, 0)
    assert.equal(f.uploads.length, 0)
    assert.equal(f.log.includes('add'), false)
  }
})

test('После подготовки файла загрузчик не запускается под другим профилем', async () => {
  let reads = 0
  const { f } = setup({ storage: { getItem: () => (++reads === 1 ? actor : 'other') } })
  const { stamp, count } = await f.inspect()
  const file = {
    name: 'field.png',
    mime: 'image/png',
    base64: readFileSync(new URL('../examples/field.png', import.meta.url)).toString('base64'),
  }
  const result = await f.send({ op: 'upload', stamp, count, file })
  assert.equal(result.error, 'draftOwner')
  assert.equal(reads, 2)
  assert.deepEqual(f.uploads, [])
})

test('Проверка настроек и входа не мешает чтению и не просит повторного входа для публикации', async () => {
  for (const [project, reason] of [
    [{ isProtected: true }, 'draftRestricted'],
    [{ isPaidContent: true }, 'draftRestricted'],
    [{ isBook: true }, 'draftBook'],
    [{ isBilingual: true }, 'draftBilingual'],
    [{ status: 99 }, 'draftStatus'],
  ]) {
    const { plan, f } = setup({ project })
    await assert.rejects(plan(), { message: reason })
    assert.deepEqual(f.log, ['project'])
  }
  const { f, io, plan } = setup()
  await execute((await plan()).job, io)
  f.project.status = 1
  const read = await planTransfer({ kind: 'pull', editor: io.editor, library: 'works' })
  assert.equal(read.ready, true)
  assert.equal(read.job.body.expected.readOnlyReason, 'draftPublished')
  f.location.pathname = '/project/' + id
  assert.equal((await f.send({ op: 'snapshot', article: true })).readOnlyReason, 'draftArticle')
})

test('Только известные причины можно показать в интерфейсе. Обе локали поясняют каждый отказ', () => {
  assert.equal(readOnlyReason({ readOnlyReason: 'private-detail' }), 'readOnly')
  assert.equal(readOnlyReason({ readOnlyReason: '__proto__' }), 'readOnly')
  assert.equal(readOnlyReason({ writable: false }), 'readOnly')
  globalThis.document = { documentElement: {} }
  try {
    for (const locale of ['ru', 'en']) {
      setLanguage(locale)
      for (const key of Object.keys(draftMessages)) {
        const message = explain(Error(key))
        assert.notEqual(message, key)
        assert.doesNotMatch(message, /Войдите в аккаунт|Sign in and open|[0-9a-f]{32}/)
        if (locale === 'en') assert.doesNotMatch(message, /[а-яё]/i)
        else assert.match(message, /[а-яё]/i)
      }
    }
  } finally {
    setLanguage('ru')
    delete globalThis.document
  }
})
