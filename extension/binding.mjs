// An activeTab grant is created by a toolbar click. URL fragments and messages
// from other pages can never bind a tab.
import { as64, from64, fileBytes, hash } from './bytes.mjs'

export function readTarget(tab) {
  if (!Number.isInteger(tab?.id) || !tab.url) return null
  let url
  try {
    url = new URL(tab.url)
  } catch {
    return null
  }
  if (url.origin !== 'https://hsedesign.ru' || url.username || url.password) return null
  const draft = /^\/edit\/([0-9a-f]{32})\/?$/i.exec(url.pathname)
  const article = /^\/project\/(?:[^/]+-)?([0-9a-f]{32})\/?$/i.exec(url.pathname)
  const id = (draft || article)?.[1]
  return id ? { tabId: tab.id, id, article: Boolean(article) } : null
}

export function boundSend(chrome, binding, func) {
  let documentId
  const deliver = async (job) => {
    const current = (await chrome.storage.session.get('binding')).binding
    const target = readTarget(await chrome.tabs.get(binding.tabId))
    if (
      !current ||
      current.grant !== binding.grant ||
      current.tabId !== binding.tabId ||
      current.id !== binding.id ||
      !target ||
      target.article !== binding.article ||
      target.id !== binding.id ||
      (target.article && !['snapshot', 'media', 'take', 'discard'].includes(job.op))
    )
      throw Error('tab')
    const where = documentId
      ? { tabId: target.tabId, documentIds: [documentId] }
      : { tabId: target.tabId, frameIds: [0] }
    const [frame] = await chrome.scripting.executeScript({
      target: where,
      world: 'MAIN',
      func,
      args: [{ ...job, project: target.id, article: target.article }],
    })
    if (!frame?.documentId || frame.frameId !== 0 || (documentId && documentId !== frame.documentId))
      throw Error('tab')
    documentId = frame.documentId
    if (!frame.result?.ok) throw Error(frame.result?.error || 'tab')
    return frame.result
  }

  // A single executeScript message cannot safely carry the largest files.
  // Recheck the grant and the exact document on every slice. A finished upload
  // is still one native call, and only its receipt enters the sync journal.
  const part = 3 * 1024 * 1024
  const allowed = (mime) => (mime?.startsWith('image/') ? 16 : 128) * 1024 * 1024
  const discard = async (token) => {
    try {
      await deliver({ op: 'discard', token })
    } catch {
      /* The original page expires abandoned buffers without our help. */
    }
  }
  return async (job) => {
    if (['stage', 'take', 'discard'].includes(job.op)) throw Error('tab')
    if (job.op === 'upload' && job.file) {
      if (binding.article) throw Error('tab')
      const data = fileBytes(job.file)
      const { mime, name } = job.file
      if (!data.length || data.length > allowed(mime)) throw Error('weight')
      if (data.length <= part) return deliver({ ...job, file: { mime, name, base64: as64(data) } })
      const token = crypto.randomUUID()
      const digest = await hash(data)
      try {
        for (let offset = 0; offset < data.length; offset += part) {
          const bytes = data.subarray(offset, offset + part)
          const staged = await deliver({
            op: 'stage',
            token,
            offset,
            size: data.length,
            base64: as64(bytes),
          })
          if (staged.offset !== offset + bytes.length) throw Error('stale')
        }
        return await deliver({ ...job, file: { mime, name, token, digest, size: data.length } })
      } catch (error) {
        await discard(token)
        throw error
      }
    }
    if (job.op === 'media') {
      const token = crypto.randomUUID()
      const file = await deliver({ ...job, token })
      if (!file.fragmented) return file
      const { size, mime, digest } = file
      try {
        if (!Number.isInteger(size) || size <= part || size > allowed(mime) || !/^[a-f0-9]{64}$/.test(digest))
          throw Error('missingMedia')
        const data = new Uint8Array(size)
        for (let offset = 0; offset < size; offset += part) {
          const piece = await deliver({ op: 'take', token, offset })
          if (
            piece.offset !== offset ||
            typeof piece.base64 !== 'string' ||
            piece.base64.length > (4 * part) / 3
          )
            throw Error('missingMedia')
          const bytes = from64(piece.base64)
          if (bytes.length !== Math.min(size - offset, part)) throw Error('missingMedia')
          data.set(bytes, offset)
        }
        if ((await hash(data)) !== digest) throw Error('stale')
        return { ok: true, mime, data }
      } catch (error) {
        await discard(token)
        throw error
      }
    }
    return deliver(job)
  }
}
