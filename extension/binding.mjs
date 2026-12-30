// An activeTab grant is created by a toolbar click. URL fragments and messages
// from other pages can never bind a tab.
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
  return async (job) => {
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
      (target.article && !['snapshot', 'media'].includes(job.op))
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
}
