// Maps remain compatible with the standalone renderer and offline previews.
// Pending entries let each image update in place without redrawing the page.
const urls = new Set()
const loading = new Set()

export function urlOf(blob) {
  const url = URL.createObjectURL(blob)
  urls.add(url)
  return url
}

export function release(...retained) {
  for (const media of loading) {
    if (!retained.includes(media)) media.cancel()
  }
  const keep = new Set(retained.flatMap((images) => Array.from(images?.values() || [])))
  for (const url of urls) {
    if (keep.has(url)) continue
    URL.revokeObjectURL(url)
    urls.delete(url)
  }
}

// A filename alone is not an identity. A version can replace the bytes in place.
export function reusableImages(doc, previous, images) {
  const reusable = new Map()
  if (!previous || previous.library_id !== doc.library_id || previous.project_id !== doc.project_id)
    return reusable
  const known = new Map(previous.validation.assets.map((asset) => [asset.name, asset]))
  for (const asset of doc.validation.assets) {
    const old = known.get(asset.name)
    if (!asset.uses || !old || !images.has(asset.name)) continue
    const hash = asset.error ? asset.source : asset.copy
    if (hash && hash === (old.error ? old.source : old.copy)) reusable.set(asset.name, images.get(asset.name))
  }
  return reusable
}

export function loadMedia(entries, read, onError, loaded = new Map()) {
  const controller = new AbortController()
  const { signal } = controller
  const pending = new Map()
  const media = Object.assign(loaded, { pending, cancel: () => controller.abort() })
  const queue = []
  for (const [key, asset] of entries) {
    if (pending.has(key) || media.has(key)) continue
    const ready = new Promise((resolve) => queue.push({ key, asset, resolve }))
    pending.set(key, { asset, ready })
  }
  if (!queue.length) return media
  loading.add(media)
  async function worker() {
    while (queue.length) {
      const { key, asset, resolve } = queue.shift()
      try {
        if (signal.aborted) continue
        const blob = await read(asset, signal)
        if (!signal.aborted) media.set(key, urlOf(blob))
      } catch (error) {
        if (!signal.aborted) onError?.(error)
      } finally {
        pending.delete(key)
        resolve(media.get(key))
      }
    }
  }
  void Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker)).finally(() =>
    loading.delete(media),
  )
  return media
}
