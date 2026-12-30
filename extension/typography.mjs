// The non-breaking space only changes line wrapping. Never run this on file
// contents, form values, Git metadata, transfer payloads or clipboard data.
const prepositions = [
  'в во без безо для до за из изо из-за из-под к ко меж между на над надо о об обо от ото',
  'перед передо по под подо при про с со у через сквозь около после кроме среди вдоль ради',
  'возле мимо вокруг против',
  'и а но или да не ни',
  'a an the at by for from in of on to with as per',
]
  .join(' ')
  .split(' ')
  .join('|')
const glue = new RegExp(
  String.raw`(?<=^|[\s(«„“‘"'—–\[])(?:${prepositions}) (?=[\p{L}\p{N}«„“‘"'(\[#@])`,
  'giu',
)

export function bindWords(value) {
  return value.replace(glue, (word) => word.slice(0, -1) + '\u00a0')
}

// A preposition and its space can sit in different text nodes, for example
// <strong>на</strong> бумаге. Keep Lit markers and the original nodes intact.
export function typeset(root) {
  const tree = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const skip =
    'textarea,input,option,pre,code,kbd,samp,script,style,svg,.paths,.image-input,[contenteditable],[data-verbatim]'
  let group,
    raw = '',
    nodes = []
  function flush() {
    if (raw.includes(' ')) {
      const wrapped = bindWords(raw)
      if (wrapped !== raw) {
        let at = 0
        for (const node of nodes) {
          const end = at + node.length
          const text = wrapped.slice(at, end)
          if (text !== node.data) node.data = text
          at = end
        }
      }
    }
    raw = ''
    nodes = []
  }
  for (let n = tree.nextNode(); n; n = tree.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) {
      if (n.nodeName === 'BR') flush()
      continue
    }
    const parent = n.parentElement
    if (!parent || parent.closest(skip)) {
      flush()
      continue
    }
    const line = parent.closest('p,h1,h2,h3,h4,figcaption,.rich,button,li,small,summary') || parent
    if (line !== group) {
      flush()
      group = line
    }
    nodes.push(n)
    raw += n.data
  }
  flush()
}
