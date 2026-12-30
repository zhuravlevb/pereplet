import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Resvg } from '@resvg/resvg-js'
import { zipSync } from 'fflate'
import { normalize, uniqueNames } from '../extension/model.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const read = (name) => fs.readFileSync(name, 'utf8')
const write = (file, data) => fs.writeFileSync(file, data)
const parse = (file) => JSON.parse(read(file))
const dest = 'dist/extension/'
fs.mkdirSync(dest, { recursive: true })
const release = parse('package.json')
const manifest = parse('extension/manifest.json')
if (manifest.version !== release.version) throw Error('Manifest version mismatch')
const previewShapes =
  'arrow-left arrow-right arrow-up-right audio-lines box circle-play headphones list-checks panels-top-left rectangle-vertical rotate-3d shopping-bag message-circle send music-2 play x'.split(
    ' ',
  )
const shapes = `archive-restore arrow-left arrow-left-right arrow-right bold book-open check chevron-down
  chevron-right grip-vertical circle-alert circle-check circle-dashed circle-dot copy ellipsis external-link
  download eye file-archive file-plus-2 files folder folder-down folder-input folder-open git-commit-horizontal
  git-compare globe hard-drive heading-3 highlighter history image image-up images info italic link-2 minus monitor moon panel-left-close
  palette panel-left-open pause pencil plus refresh-cw replace rotate-ccw scan search settings settings-2
  smartphone square sun trash-2 triangle-alert type unplug x`.split(/\s+/)
const svg = (name) => read('node_modules/lucide-static/icons/' + name + '.svg')
const icons = (names) => Object.fromEntries(names.map((name) => [name, svg(name)]))
const sample = parse('examples/project.hse.json')
const pictures = Object.fromEntries(
  uniqueNames(normalize(sample)).map((n) => [
    n,
    'data:image/png;base64,' + fs.readFileSync('examples/' + n).toString('base64'),
  ]),
)
const cover = 'pole-cover.jpg'
pictures[cover] = 'data:image/jpeg;base64,' + fs.readFileSync('examples/' + cover).toString('base64')
const embed = (names) => ({
  name: 'local-assets',
  setup(build) {
    build.onResolve({ filter: /^pereplet:/ }, (args) => ({ path: args.path, namespace: 'local' }))
    build.onLoad({ filter: /.*/, namespace: 'local' }, (args) => ({
      loader: 'json',
      contents: JSON.stringify(
        args.path === 'pereplet:sample' ? { doc: sample, pictures, cover } : icons(names),
      ),
    }))
  },
})
const shared = {
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  loader: { '.css': 'text' },
  legalComments: 'inline',
}
const inter = 'node_modules/@fontsource-variable/inter/'
const fontCSS =
  (read(inter + 'wght.css') + read(inter + 'wght-italic.css'))
    .split('}')
    .filter((css) => /inter-(?:cyrillic|latin)(?:-ext)?-wght-(normal|italic)/.test(css))
    .join('}') + '}'
// The renderer runs in a blank offline document. Inline the same subsets
// the extension loads locally, so the two previews break lines identically.
const standaloneFonts = fontCSS.replace(
  /\.\/files\/([\w-]+\.woff2)/g,
  (_, file) => 'data:font/woff2;base64,' + fs.readFileSync(inter + 'files/' + file).toString('base64'),
)
fs.mkdirSync('dist/renderer', { recursive: true })
await build({
  ...shared,
  format: 'iife',
  banner: {
    js: `document.head.appendChild(document.createElement('style')).textContent=${JSON.stringify(standaloneFonts)};`,
  },
  entryPoints: ['extension/preview.mjs'],
  plugins: [embed(previewShapes)],
  outfile: 'dist/renderer/preview.js',
})
if (process.argv.includes('--preview')) process.exit(0)
await build({
  ...shared,
  entryPoints: ['extension/app.mjs'],
  external: ['./editor.mjs'],
  plugins: [embed([...new Set([...shapes, ...previewShapes])])],
  outfile: dest + 'app.js',
})
await build({
  ...shared,
  entryPoints: ['extension/mesh.mjs'],
  minify: true,
  outfile: dest + 'mesh.js',
})
const files = ['index.html', 'start.js', 'binding.mjs', 'bytes.mjs', 'app.css', 'editor.mjs']
for (const name of files) fs.copyFileSync('extension/' + name, dest + name)
files.push('mesh.js')
const key = read('extension/public-key.txt').trim()
write(dest + 'manifest.json', JSON.stringify({ ...manifest, key }, null, 2))
for (const [lang, action, description] of [
  [
    'ru',
    'Открыть Pereplet',
    'Собирайте презентации на компьютере, сравнивайте версии и переносите блоки в черновик HSE Design после проверки.',
  ],
  [
    'en',
    'Open Pereplet',
    'Build presentations on your computer, compare versions and review blocks before sending them to an HSE Design draft.',
  ],
]) {
  fs.mkdirSync(dest + '_locales/' + lang, { recursive: true })
  const file = '_locales/' + lang + '/messages.json'
  files.push(file)
  write(
    dest + file,
    JSON.stringify({ action: { message: action }, description: { message: description } }, null, 2),
  )
}
for (const size of [16, 32, 48, 128]) {
  const file = 'icon' + size + '.png'
  const source = svg('panels-top-left')
    .replace('currentColor', '#142219')
    .replace('viewBox="0 0 24 24"', 'viewBox="-4 -4 32 32"')
  write(
    dest + file,
    new Resvg(source, { fitTo: { mode: 'width', value: size }, background: '#BDEFC8' }).render().asPng(),
  )
  files.push(file)
}
write(dest + 'fonts.css', fontCSS.replaceAll('./files/', './'))
for (const [, font] of fontCSS.matchAll(/\.\/files\/([\w-]+\.woff2)/g)) {
  fs.copyFileSync(inter + 'files/' + font, dest + font)
  files.push(font)
}
write(
  dest + 'NOTICE.txt',
  [
    'Pereplet ' + release.version,
    'HSE Design Agents · https://github.com/zhuravlevb/hsedesign-agents · a07ed8f',
    'Typograf\n' + read('node_modules/typograf/LICENSE.md'),
    ...['lucide-static', '@fontsource-variable/inter', 'lit-html', 'fflate', 'three'].map(
      (pkg) => pkg + '\n' + read('node_modules/' + pkg + '/LICENSE'),
    ),
  ].join('\n\n'),
)
const entries = Object.fromEntries(
  [...files, 'manifest.json', 'fonts.css', 'NOTICE.txt', 'app.js'].map((n) => [n, fs.readFileSync(dest + n)]),
)
const archive = (items) => zipSync(items, { level: 9, mtime: new Date('2024-01-01T00:00:00Z') })
write('dist/pereplet-extension.zip', archive(entries))
write(
  'dist/pereplet-chrome-web-store.zip',
  archive({ ...entries, 'manifest.json': Buffer.from(JSON.stringify(manifest, null, 2)) }),
)
console.log(
  'Pereplet ' + release.version + ' · ' + dest + 'manifest.json · ' + Object.keys(entries).length + ' files',
)
