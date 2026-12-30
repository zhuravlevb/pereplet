// An isolated editor model. It receives native payloads through inEditor just
// like the live tab, but has no network access or browser-session integration.
import { inEditor } from './editor.mjs'
import { check } from './model.mjs'
import { blank, coverBytes, sameAppearance, validateAppearance } from './model-appearance.mjs'

const uid = () => crypto.randomUUID().replaceAll('-', '')
const endpoints = {
  gateway: 'https://api.mediiia.ru',
  geograffee: 'https://api.mediiia.ru/geograffee',
  longread: 'https://api.mediiia.ru/longreads',
  uploader: 'https://uploader.mediiia.ru',
}

export class ModelStore {
  async transaction(key, change) {
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open('pereplet-local-editor', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('drafts')
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
    try {
      return await new Promise((ok, fail) => {
        const tx = db.transaction('drafts', change ? 'readwrite' : 'readonly')
        const store = tx.objectStore('drafts')
        const req = key ? store.get(key) : store.getAll()
        let value
        req.onsuccess = () => {
          value = req.result
          if (change) {
            try {
              value = change(value)
              store.put(value, key)
            } catch (err) {
              tx.abort()
              fail(err)
            }
          }
        }
        tx.oncomplete = () => ok(value)
        tx.onabort = () => fail(tx.error || Error('localEditor'))
      })
    } finally {
      db.close()
    }
  }
  async list() {
    return (await this.transaction()).map(({ project, rows }) => ({
      id: project.projectId,
      title: project.title[0].name,
      count: rows.length,
    }))
  }
}

const { encode } = inEditor(null, null)
function rowContent(b) {
  return {
    style: b.style,
    text: b.text,
    caption: b.imgCaption,
    color: b.color,
    anchorText: b.anchorText,
    projectIds: b.projectIds,
    cardIds: b.cardIds,
    linkText: b.linkText,
    additionalInfo: structuredClone(b.additionalInfo),
  }
}

function realm(doc, incoming) {
  const { project, rows, files } = doc
  const response = (obj) => ({ ok: true, status: 200, json: async () => structuredClone(obj) })
  const ProjectAPI = {
    Get({ idProject }) {
      check(idProject === project.projectId, 'target')
      return response(project)
    },
  }
  const API = {
    request() {
      let host, route, data, method
      return {
        endpoint(e) {
          check([endpoints.longread, endpoints.gateway].includes(e), 'endpoint')
          host = e
          return this
        },
        url(s) {
          route = s
          check(
            host === endpoints.longread
              ? s === 'api/post/GetMany'
              : ['metaverse/api/Model/AddPackage', 'metaverse/api/Model/SetPreview'].includes(s),
            'route',
          )
          return this
        },
        addQuery() {
          return this
        },
        headers() {
          return this
        },
        get() {
          method = 'GET'
          return this
        },
        post() {
          method = 'POST'
          return this
        },
        body(payload) {
          data = payload
          return this
        },
        send() {
          if (method === 'GET' && host === endpoints.longread) return response(rows)
          const b = rows.at(-1)
          check(
            host === endpoints.gateway &&
              method === 'POST' &&
              b?.style === 'model' &&
              data.projectId === project.projectId &&
              files[data.fileId]?.name === data.fileName,
            'target',
          )
          if (route === 'metaverse/api/Model/AddPackage') {
            check(b.postId === data.postId && !b.attachments.length, 'order')
            b.attachments.push({
              postAttachmentId: uid(),
              fileContainerId: data.fileId,
              additionalInfo: { source: 'models3d', fileId: data.fileId, fileName: data.fileName },
            })
          } else {
            check(
              route === 'metaverse/api/Model/SetPreview' &&
                b.attachments.length === 1 &&
                !b.attachments[0].additionalInfo.previewFileId,
              'order',
            )
            b.attachments[0].additionalInfo.previewFileId = data.fileId
          }
          return response({})
        },
      }
    },
  }
  const add = (row, ids, done) => {
    check(row.position === rows.length && ids.every((id) => files[id]), 'order')
    const result = {
      ...row,
      postId: uid(),
      attachments: ids.map((id) => ({ postAttachmentId: uid(), fileContainerId: id })),
    }
    rows.push(result)
    done({ postId: result.postId })
  }
  const native = {
    addLongReadPost(b, done, fail) {
      add(
        { ...rowContent(b), longreadId: b.lgid, position: b.num },
        b.imageid ? [b.imageid] : (b.attachmentsData || []).map((t) => t.id),
        done,
      )
    },
    addManyLongReadPost(
      images,
      userId,
      longreadId,
      first,
      title,
      text,
      color,
      position,
      c,
      p,
      style,
      caption,
      titlePosition,
      anchorText,
      rating,
      done,
      fail,
      ribbon,
      extra,
    ) {
      add(
        { longreadId, style, position, text, color, caption, anchorText },
        images.map((i) => i.id),
        done,
      )
    },
  }
  const BRGUploader = {
    create(host, done) {
      return {
        uppy: { on() {}, close() {} },
        upload(file) {
          check(file.type === incoming.mime && file.name === incoming.name, 'upload')
          const id = uid()
          files[id] = incoming
          done(id)
        },
      }
    },
  }
  const modules = [{ API, ProjectAPI, Endpoints: endpoints }, { A: () => native }, { BRGUploader }]
  const load = (id) => modules[id]
  // These strings model the Rspack factory signatures checked by the adapter.
  load.m = [
    () => '.ProjectAPI= .Endpoints= /api/project/Get /longreads /geograffee',
    () => 'api/post/AddMany api/post/GetMany addLongReadPost addManyLongReadPost',
    () => '.BRGUploader= /upload/ uploadURL',
  ]
  const chunks = []
  chunks.push = (entry) => {
    entry[2](load)
    return Array.prototype.push.call(chunks, entry)
  }
  return {
    location: { origin: 'https://hsedesign.ru', pathname: '/edit/' + project.projectId },
    document: { querySelector: (q) => q === '#root .project-edit-longread', createElement: () => ({}) },
    localStorage: { getItem: (k) => (k === 'userId' ? 'local' : null) },
    webpackChunkburgundy_geography_desktop: chunks,
  }
}

export class ModelEditor {
  constructor(store, id) {
    this.store = store
    this.id = id
    this.model = true
  }
  async create(title) {
    return this.store.transaction(this.id, (current) => {
      check(!current, 'exists')
      check(typeof title === 'string' && title.trim() && title.length <= 150, 'title')
      return {
        rev: 0,
        files: {},
        rows: [],
        project: {
          projectId: this.id,
          longreadId: uid(),
          status: 0,
          projectType: 'container',
          title: [{ lang: 'Ru', name: title }],
        },
      }
    })
  }
  async save(doc) {
    return this.store.transaction(this.id, (current) => {
      check(doc.rev === current.rev, 'stale')
      doc.rev++
      return doc
    })
  }
  async send(job) {
    const doc = await this.store.transaction(this.id)
    if (!doc && job.op === 'snapshot') return null
    check(doc, 'missing')
    const env = realm(doc, job.file)
    if (job.op === 'media') {
      const snapshot = await inEditor({ project: this.id, op: 'snapshot' }, env)
      check(snapshot.ok && snapshot.stamp === job.stamp && Object.hasOwn(doc.files, job.fileId), 'stale')
      return doc.files[job.fileId]
    }
    const result = await inEditor({ ...job, project: this.id }, env)
    check(result.ok, result.error)
    if (['append', 'upload'].includes(job.op)) await this.save(doc)
    if (['snapshot', 'verify'].includes(job.op) && doc.appearance) {
      validateAppearance(doc.appearance)
      if (doc.appearance.cover) await coverBytes(doc.coverFile, doc.appearance.cover)
      result.appearance = doc.appearance
    }
    return result
  }
  async readCover(stamp, digest) {
    const doc = await this.store.transaction(this.id)
    const snapshot = await inEditor({ op: 'snapshot', project: this.id }, realm(doc))
    check(snapshot.ok && snapshot.stamp === stamp && doc.appearance?.cover === digest, 'stale')
    return doc.coverFile
  }
  async setAppearance(stamp, previous, next, file) {
    validateAppearance(next)
    const doc = await this.store.transaction(this.id)
    const snapshot = await inEditor({ op: 'snapshot', project: this.id }, realm(doc))
    check(
      snapshot.ok &&
        snapshot.writable &&
        snapshot.stamp === stamp &&
        sameAppearance(doc.appearance, previous),
      'stale',
    )
    const old = doc.appearance || blank
    if (next.cover !== old.cover) {
      if (next.cover) await coverBytes(file, next.cover)
      doc.coverFile = next.cover ? file : null
    }
    doc.appearance = { cover: next.cover, background: next.background }
    await this.save(doc)
  }
  async modify(stamp, op) {
    const doc = await this.store.transaction(this.id)
    const snapshot = await inEditor({ op: 'snapshot', project: this.id }, realm(doc))
    check(snapshot.ok && snapshot.writable && snapshot.stamp === stamp, 'stale')
    const { rows, project, files } = doc
    const index = rows.findIndex((r) => r.postId === op.remoteId)
    if (op.action === 'title') {
      check(typeof op.title === 'string' && op.title.trim() && op.title.length <= 150, 'title')
      project.title[0].name = op.title
    } else {
      check(index >= 0, 'unmatched')
      const row = rows[index]
      if (op.action === 'remove') rows.splice(index, 1)
      else if (op.action === 'move') {
        check(Number.isInteger(op.to) && op.to >= 0 && op.to < rows.length, 'position')
        rows.splice(op.to, 0, ...rows.splice(index, 1))
      } else {
        check(op.action === 'replace', 'unknown')
        const { style, ids } = op.block
        check(
          ids.every((id) => Object.hasOwn(files, id)),
          'upload',
        )
        const serialized = encode(op.block, project.projectId)
        Object.assign(row, {
          ...rowContent(serialized),
          attachments:
            style === 'model'
              ? [
                  {
                    postAttachmentId: uid(),
                    fileContainerId: ids[0],
                    additionalInfo: {
                      source: 'models3d',
                      fileId: ids[0],
                      fileName: op.block.names[0],
                      ...(ids[1] ? { previewFileId: ids[1] } : {}),
                    },
                  },
                ]
              : ids.map(
                  (id) =>
                    row.attachments.find((f) => f.fileContainerId === id) || {
                      postAttachmentId: uid(),
                      fileContainerId: id,
                    },
                ),
        })
      }
      rows.forEach((r, i) => {
        r.position = i
      })
    }
    await this.save(doc)
  }
}
