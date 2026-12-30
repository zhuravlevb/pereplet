// Standalone QA only, on a machine without user data. Use the same plumbing
// as the host worker and the launch policy of the isolated Docker worker.
import { launch, serve } from '../browser/worker.mjs'
import { fileURLToPath } from 'node:url'

const [base, origin] = process.argv.slice(2)
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^http:\/\/host\.docker\.internal:\d+$/.test(origin))
  throw Error('Fixture addresses only')
const browser = await launch(process.env.PEREPLET_CHROMIUM, false)
try {
  const end = new AbortController()
  process.on('SIGTERM', () => {
    end.abort()
    browser.close().catch(() => {})
  })
  await serve(browser, {
    base,
    key: 'example',
    local: true,
    origins: [origin],
    signal: end.signal,
    renderer: fileURLToPath(new URL('../dist/renderer/preview.js', import.meta.url)),
    diagnose: (err) => console.error(err.message.slice(0, 250)),
  })
} finally {
  await browser.close()
}
