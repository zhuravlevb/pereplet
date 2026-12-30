import { readTarget } from './binding.mjs'

chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
let queue = Promise.resolve()
chrome.action.onClicked.addListener((tab) => {
  queue = queue
    .catch(() => {})
    .then(async () => {
      const url = chrome.runtime.getURL('index.html')
      const target = readTarget(tab)
      if (target) await chrome.storage.session.set({ binding: { ...target, grant: crypto.randomUUID() } })
      const own = (await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] }))[0]
      if (own) {
        await chrome.tabs.update(own.tabId, { active: true })
        await chrome.windows.update(own.windowId, { focused: true })
      } else await chrome.tabs.create({ url })
    })
})
chrome.tabs.onRemoved.addListener(async (id) => {
  const { binding } = await chrome.storage.session.get('binding')
  if (binding?.tabId === id) await chrome.storage.session.remove('binding')
})
