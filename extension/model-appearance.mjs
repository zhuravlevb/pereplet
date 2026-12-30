// Full three-way appearance sync belongs to the isolated editor model.
// Receipts store the two values and a file name. Bytes stay in the model or
// the pinned Git version. No guessed website field or endpoint is involved.
import { check, measure } from './model.mjs'
import { hash, fileBytes } from './bytes.mjs'

const fields = ['cover', 'background']
export const blank = Object.freeze({ cover: null, background: null })
export const sameAppearance = (left, right) =>
  fields.every((key) => (left?.[key] ?? null) === (right?.[key] ?? null))
export function diskAppearance(doc) {
  return {
    cover: doc?.validation.cover?.copy ?? null,
    background: doc?.meta.background?.toLowerCase() ?? null,
  }
}
export function validateAppearance(value) {
  check(value && (value.cover === null || /^[a-f0-9]{64}$/.test(value.cover)), 'cover_format')
  check(value.background === null || /^#[a-f\d]{6}$/i.test(value.background), 'background')
}
export async function coverBytes(file, digest) {
  check(
    file?.mime === 'image/jpeg' && (typeof file.base64 === 'string' || file.data instanceof Uint8Array),
    'cover_format',
  )
  const data = fileBytes(file)
  const { width, height, mime } = measure('cover.jpg', data)
  check(mime === file.mime && width === 1140 && height === 1600, 'cover_size')
  check((await hash(data)) === digest, 'stale')
  return data
}

function incomingName(doc, digest) {
  const used = new Set((doc?.validation.assets || []).map((a) => a.name.normalize('NFC').toLowerCase()))
  const stem = 'cover-' + digest.slice(0, 16)
  let name = stem + '.jpg'
  for (let n = 2; used.has(name); n++) name = stem + '-' + n + '.jpg'
  return name
}

export function planAppearance(job, local, common, choices, conflicts) {
  const { body, kind } = job
  const here = diskAppearance(local)
  const there = body.expected?.appearance || blank
  validateAppearance(here)
  validateAppearance(there)
  const next = { ...there },
    saved = { ...here }
  // A downloaded JPEG may acquire a different compressed copy on import.
  // Compare each side to its own last verified fingerprint.
  for (const field of fields) {
    if (here[field] === there[field]) continue
    const ours = here[field] !== (common?.appearance?.local?.[field] ?? null)
    const theirs = there[field] !== (common?.appearance?.remote?.[field] ?? null)
    if (kind === 'push') {
      // A new transfer never clears appearance set by a model draft's owner.
      if (there[field] === null) next[field] = here[field]
    } else if (kind === 'pull') saved[field] = there[field]
    else if (ours && theirs) {
      const key = 'appearance:' + field
      const choice = choices[key]
      conflicts.push({ key, kind: field, local: here[field], remote: there[field], choice })
      if (choice === 'local') next[field] = here[field]
      if (choice === 'remote') saved[field] = there[field]
    } else if (ours) next[field] = here[field]
    else if (theirs) saved[field] = there[field]
  }
  if (!sameAppearance(next, there)) {
    const name = next.cover && next.cover !== there.cover ? local.meta.cover : null
    body.remoteOps.unshift({ action: 'appearance', value: next, name })
  }
  if (!sameAppearance(saved, here)) {
    const name = saved.cover && saved.cover !== here.cover ? incomingName(local, saved.cover) : null
    body.localOps.unshift({ action: 'appearance', value: saved, previous: here, name })
  }
}

export async function receiveAppearance(op, editor, stamp, doc, assets) {
  check(editor.model || sameAppearance(op.previous, blank), 'manualEdit')
  validateAppearance(op.value)
  if (op.previous.background !== op.value.background) doc.background = op.value.background || ''
  if (op.previous.cover === op.value.cover) return
  if (op.value.cover) {
    check(op.name && !assets.has(op.name), 'collision')
    const file = editor.model
      ? await editor.readCover(stamp, op.value.cover)
      : await editor.send({ op: 'media', cover: true, coverIndex: op.coverIndex, stamp })
    const data = await coverBytes(file, op.value.cover)
    assets.set(op.name, new Blob([data], { type: file.mime }))
  }
  doc.cover = op.name || ''
  if (op.previous.cover) doc.replace_cover = true
}

export function checkAppearance(doc, op) {
  const local = diskAppearance(doc)
  const expected = op.value
  check(local.background === expected.background, 'uncertain')
  check(
    local.cover === expected.cover ||
      (op.name && doc.meta.cover === op.name && doc.validation.cover?.source === expected.cover),
    'uncertain',
  )
}
