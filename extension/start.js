import { readTarget, selectTab } from './binding.mjs'

chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
let queue = Promise.resolve()
chrome.action.onClicked.addListener((tab) => {
  queue = queue
    .catch(() => {})
    .then(async () => {
      const url = chrome.runtime.getURL('index.html')
      const target = readTarget(tab)
      if (target) await selectTab(chrome, target)
      const own = (await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] }))[0]
      if (own) {
        await chrome.tabs.update(own.tabId, { active: true })
        await chrome.windows.update(own.windowId, { focused: true })
      } else await chrome.tabs.create({ url })
    })
})
function clearSelection(id, url) {
  queue = queue
    .catch(() => {})
    .then(async () => {
      const { binding } = await chrome.storage.session.get('binding')
      if (binding?.tabId !== id) return
      const target = readTarget({ id, url })
      if (target?.id !== binding.id || target.article !== binding.article)
        await chrome.storage.session.remove('binding')
    })
}
chrome.tabs.onRemoved.addListener((id) => clearSelection(id))
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.url) clearSelection(id, change.url)
})
