// SVG source is embedded at build time from the Lucide package. Never parse project content here.
import shapes from 'pereplet:lucide'
const known = new Map()
export function icon(name) {
  if (!known.has(name)) {
    if (!Object.hasOwn(shapes, name)) throw Error('Missing Lucide icon ' + name)
    const source = new DOMParser().parseFromString(shapes[name], 'image/svg+xml').documentElement
    source.setAttribute('aria-hidden', 'true')
    source.setAttribute('focusable', 'false')
    source.setAttribute('stroke-width', '1.65')
    known.set(name, document.importNode(source, true))
  }
  return known.get(name).cloneNode(true)
}
