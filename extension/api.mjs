import { as64 } from './bytes.mjs'
import { check } from './model.mjs'

const origin = 'http://127.0.0.1:8765/api'
const encode = encodeURIComponent
const libPath = (id) => '/libraries/' + encode(id)
export const projectPath = (lid, pid) => libPath(lid) + '/projects/' + encode(pid)
export const pathOf = (doc) => projectPath(doc.library_id, doc.project_id)
const ref = (version) => (version ? '?version=' + encode(version) : '')
let key = ''
export const useKey = (value) => {
  key = value.trim()
}

export async function request(path, data, raw = false, credential = key, signal) {
  check(credential, 'noKey')
  // The URL parser resolves parent segments (also %2e%2e). A pair of
  // literal dots inside an encoded title or filename is harmless.
  const url = origin + path
  check(
    path.startsWith('/') && !path.startsWith('//') && !path.includes('#') && new URL(url).href === url,
    'path',
  )
  const headers = { Authorization: 'Bearer ' + credential }
  const options = {
    headers,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(data ? 120000 : 30000),
  }
  if (signal) options.signal = AbortSignal.any([signal, options.signal])
  if (data !== undefined) {
    options.method = 'POST'
    if (data instanceof FormData) options.body = data
    else {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify(data)
    }
  }
  let response
  try {
    response = await fetch(url, options)
  } catch (e) {
    throw Error(e.name === 'TimeoutError' ? 'timeout' : 'offline')
  }
  if (response.status === 401) throw Error('unauthorized')
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    const error = Error(detail.code || 'serverError')
    error.detail = detail.detail
    throw error
  }
  return raw ? response.blob() : response.json()
}
export function material(data, images = new Map(), received = false, pid = null) {
  const payload = new FormData()
  payload.append('data', JSON.stringify(data))
  for (const [name, file] of images) payload.append('images', file, name)
  if (received) payload.append('received', 'true')
  if (pid) payload.append('project_id', pid)
  return payload
}
export const api = {
  capabilities: (credential) => request('/capabilities', undefined, false, credential),
  list: (trash = false) => request('/projects?trash=' + trash),
  create: (lid, title) => request(libPath(lid) + '/projects', { title }),
  demo: (lid) => request(libPath(lid) + '/demo', {}),
  open: (doc, version) => request(pathOf(doc) + ref(version)),
  edit: (doc, change, files) =>
    request(pathOf(doc) + '/edit', material({ revision: doc.revision, ...change }, files)),
  versions: (doc) => request(pathOf(doc) + '/versions'),
  links: (doc) => request(pathOf(doc) + '/links'),
  compare: (doc, before, after) =>
    request(pathOf(doc) + '/compare?before=' + encode(before) + (after ? '&after=' + encode(after) : '')),
  action: (doc, action, data = {}, raw = false) =>
    request(pathOf(doc) + '/' + action, { revision: doc.revision, ...data }, raw),
  media: (doc, name, opt = true, signal) =>
    request(
      pathOf(doc) +
        '/media/' +
        encode(name) +
        '?optimized=' +
        opt +
        (doc.version ? '&version=' + encode(doc.version) : '&revision=' + encode(doc.revision)),
      undefined,
      true,
      key,
      signal,
    ),
  jobs: () => request('/jobs'),
  job: (id) => request('/jobs/' + encode(id)),
  archive: (lid, blob, preserveHistory = true) => {
    const data = new FormData()
    data.append('archive', blob, 'import.zip')
    data.append('preserve_history', String(preserveHistory))
    return request(libPath(lid) + '/archive', data)
  },
}
export function transport(editor, progress, stop) {
  const localPath = (job) => projectPath(job.library, job.project)
  return {
    editor,
    progress,
    stop,
    record: async (job, event, state, common) => {
      const { id, events, updated, ...rest } = job
      return request('/jobs/' + encode(id), { ...rest, state, event, common })
    },
    local: (job) => request(localPath(job) + ref(job.head)),
    readBack: (job) => request(localPath(job)),
    asset: async (job, name) => {
      const blob = await api.media(
        { library_id: job.library, project_id: job.project, version: job.head },
        name,
      )
      const data = new Uint8Array(await blob.arrayBuffer())
      return { mime: blob.type, name, ...(editor.model ? { base64: as64(data) } : { data }) }
    },
    saveLocal: async (job, doc, assets) => {
      if (job.kind === 'pull')
        return request(libPath(job.library) + '/with-assets', material(doc, assets, true, job.project))
      const data = {
        ...doc,
        revision: job.body.revision,
        message:
          document.documentElement.lang === 'ru' ? 'Сверены изменения черновика' : 'Reconciled draft changes',
      }
      return request(localPath(job) + '/edit', material(data, assets, true))
    },
  }
}
