// Isolated in-memory editor for tab_e2e.py. Uses no site code or real endpoints.
// Test URLs below are intercepted by the browser test, never sent to the Internet.
const id = location.pathname.split('/').pop()
const lgid = 'b'.repeat(32)
const actor = 'mock-artist'
const project = {
  projectId: id,
  longreadId: lgid,
  status: 0,
  projectType: 'container',
  authorId: actor,
  creatorId: actor,
  title: [{ lang: 'Ru', name: 'Пробный оттиск' }],
  additionalInfo: { color: '#ffffff' },
  titleImages: [],
  tags: ['private-tag'],
  longreadSign: 'private-sign',
}
localStorage.setItem('userId', actor)
const log = []
const rows = []
const receipts = {}
const context = {
  projectId: id,
  longreadId: lgid,
  profileId: actor,
  anchors: [],
  isLMS: false,
  isLMSMain: false,
  isEditable: true,
}
document.querySelector('#anchor-navigation-portal').__reactFiber$test = {
  return: { memoizedProps: { value: context } },
}
window.checkEditor = () => ({ log, rows, project, context })
window.checkUploads = () => ({ ...receipts })
const assert = (ok) => {
  if (!ok) throw Error('Unexpected request in the offline editor')
}
const response = (data) => ({ ok: true, json: async () => structuredClone(data) })
const panel = {
  project,
  vTYPE: 'container',
  currentColor: '#ffffff',
  hasCover: false,
  toggleHideTitle() {
    assert(false)
  },
  onSetProjectTags() {
    assert(false)
  },
  onColorChange(value) {
    log.push('background')
    project.additionalInfo.color = this.currentColor = value
  },
}
document.querySelector('#lg-presentation-portal > div').__reactFiber$test = { memoizedProps: panel }
const api = {
  ProjectAPI: {
    Get({ idProject }) {
      assert(idProject === id)
      return response(project)
    },
  },
  Endpoints: {
    longread: 'https://api.mediiia.ru/longreads',
    geograffee: 'https://api.mediiia.ru/geograffee',
    uploader: 'https://uploader.mediiia.ru',
  },
  API: {
    request() {
      return {
        endpoint(value) {
          assert(value === api.Endpoints.longread)
          return this
        },
        url(value) {
          assert(value === 'api/post/GetMany')
          return this
        },
        addQuery(k, v) {
          assert((k === 'idUser' && v === '2') || (k === 'idLongread' && v === lgid))
          return this
        },
        headers({ Sign }) {
          assert(Sign === project.longreadSign)
          return this
        },
        get() {
          return this
        },
        send() {
          return response(rows)
        },
      }
    },
  },
  UploadFileAPI: {
    Upload({ fileId, profileId, service, entityType }) {
      assert(
        fileId === 'upload2' && profileId === id && service === 'geography' && entityType === 'projectimage',
      )
      project.titleImages = [{ fileId, url: 'https://files.mediiia.ru/local/pole-cover.jpg' }]
      log.push('cover')
      return { ok: true }
    },
  },
}
// onColorChange is a callback, with no receiver.
panel.onColorChange = panel.onColorChange.bind(panel)
let serial = 0,
  uploaded = 0
const positions = () => rows.forEach((post, i) => (post.position = i))
const posts = {
  addLongReadPost(b, done, fail) {
    assert(b.id === actor && b.lgid === lgid && b.num === rows.length)
    if (b.style === 'image') assert(b.imageid === 'upload1')
    const containerId = 'c'.repeat(32)
    const postId = 'post' + serial++
    log.push('add:' + b.style)
    rows.push({
      postId,
      userId: b.id,
      longreadId: b.lgid,
      position: b.num,
      style: b.style,
      anchorText: b.anchorText,
      text: b.text,
      title: b.title,
      caption: b.caption,
      color: b.color,
      additionalInfo: b.additionalInfo,
      titlePosition: b.titlePosition,
      buttons: [],
      attachments: b.imageid
        ? [
            {
              postAttachmentId: 'attached',
              fileContainerId: containerId,
              file: null,
              files: ['w400', 'original', 'w800'].map((size) => ({
                size,
                type: 'postimages',
                containerId,
                fileId: 'saved-' + size,
                url: 'postimages/1/' + containerId + '/saved-' + size + '.png',
              })),
            },
          ]
        : [],
    })
    done({ postId })
  },
  addManyLongReadPost(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p, q, r, s) {
    assert(false)
  },
  updateLongReadPost(image, post, done, fail) {
    assert(!image && post.postId === rows[post.position].postId && post.userId === actor)
    log.push('replace:' + post.postId)
    rows[post.position] = post
    done({})
  },
  deleteLongReadPost(postId, done, fail) {
    const from = rows.findIndex((p) => p.postId === postId)
    assert(from >= 0 && rows.length > 1)
    log.push('remove:' + postId)
    rows.splice(from, 1)
    positions()
    done({})
  },
  async incrementLongReadPosition(postId, delta) {
    const from = rows.findIndex((p) => p.postId === postId)
    assert(from >= 0 && from + delta >= 0 && from + delta < rows.length)
    log.push('move:' + postId + ':' + delta)
    rows.splice(from + delta, 0, ...rows.splice(from, 1))
    positions()
    return { ok: true }
  },
}
const BRGUploader = {
  create(host, done) {
    return {
      uppy: { on() {}, close() {} },
      async upload(file) {
        assert(file instanceof File && file.size > 1000)
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
        receipts[file.name] = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('')
        log.push('upload:' + file.name)
        done('upload' + ++uploaded)
      },
    }
  },
}
const load = (n) => [api, { A: () => posts }, { BRGUploader }][Number(n)]
// Match minified property assignments when inspecting the factory source.
// prettier-ignore
load.m = [
  function (e) {
    e.ProjectAPI='/api/project/Get'
    e.Endpoints=['/longreads', '/geograffee']
  },
  function () {
    return {
      addLongReadPost: 'api/post/Add',
      addManyLongReadPost: 'api/post/AddMany',
      get: 'api/post/GetMany',
      updateLongReadPost: 'api/post/Update',
      deleteLongReadPost: 'api/post/Delete',
      incrementLongReadPosition: '/api/post/IncrementPosition',
    }
  },
  function (e) {
    e.BRGUploader={ uploadURL: '/upload/' }
  },
]
const chunks = []
chunks.push = (entry) => {
  entry[2](load)
  return Array.prototype.push.call(chunks, entry)
}
window.webpackChunkburgundy_geography_desktop = chunks
