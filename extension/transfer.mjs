// Plan first. Only the extension's explicit confirmation handler runs a plan.
// The service stores receipts. It cannot call editor.send or trigger a resume.
import {
  allowSiteOp,
  planSiteAppearance,
  checkSiteAppearance,
  sendSiteAppearance,
} from './site-appearance.mjs'
import { fileBytes } from './bytes.mjs'
import { readOnlyReason } from './draft.mjs'
import { imagePost } from './post.mjs'
import { check, measure } from './model.mjs'
import { planTypography, printVersion, restoreSpelling, typesetText } from './typesetter.mjs'
import {
  blank,
  checkAppearance,
  diskAppearance,
  planAppearance,
  receiveAppearance,
  sameAppearance,
} from './model-appearance.mjs'
import {
  differences,
  hash,
  legacy,
  merge,
  nativeBlock,
  onDisk,
  plainBlock,
  readRemote,
  rowMatches,
  sameDoc,
} from './merge.mjs'

export const uid = () => crypto.randomUUID().replaceAll('-', '')
const empty = (title) => ({ title, blocks: [] })
function retainedFile(body, op, block, index) {
  if (op.action !== 'replace') return null
  const id = body.expected?.blocks.find((row) => row.remoteId === body.ids[op.id])?.attachments[index]
  return id && body.files[id]?.hash === block.media[index] ? id : null
}

// Use the very same attachment checks for the review and the write. A
// caption-only edit does not re-upload the images already in the draft.
export function plannedUploads(body) {
  return body.remoteOps.slice(body.cursor).flatMap((op, offset) => {
    if (op.action === 'siteCover')
      return offset || !body.uploaded.length ? [{ name: op.name, hash: op.hash }] : []
    if (op.action === 'appearance' && op.name) return [{ name: op.name, hash: op.value.cover }]
    if (op.action !== 'append' && op.action !== 'replace') return []
    const block = body.desired.blocks.find((row) => row.id === op.id)
    return (block?.files || []).flatMap((name, i) => {
      if ((!offset && i < body.uploaded.length) || retainedFile(body, op, block, i)) return []
      return [{ name, hash: block.media[i] }]
    })
  })
}
// A retained file ID names the verified bytes from the common version. The
// author may have since put a different image under that same local filename.
// Never overwrite those bytes when a conflicting remote block is selected.
function separateMedia(remote, local, common) {
  const fold = (name) => name.normalize('NFC').toLowerCase()
  const used = new Set(local.validation.assets.map((a) => fold(a.name)))
  const available = new Map(local.validation.assets.filter((a) => !a.error).map((a) => [a.copy, a.name]))
  const chosen = new Map()
  for (const [fileId, info] of Object.entries(remote.files)) {
    const here = local.validation.assets.find((a) => !a.error && a.name === info.name && a.copy === info.hash)
    if (here) {
      remote.files[fileId] = { name: here.name, hash: here.copy }
      continue
    }
    let name = available.get(info.hash) || chosen.get(info.hash)
    if (!name) {
      name = info.name
      const suffix = name.slice(name.lastIndexOf('.'))
      let n = 1
      while (used.has(fold(name))) {
        name = 'hse-' + info.hash.slice(0, 16) + '-' + n + suffix
        n++
      }
      used.add(fold(name))
      chosen.set(info.hash, name)
    }
    const entry = { name, hash: info.hash }
    if (!available.has(info.hash)) {
      if (info.download || !common.head) entry.download = true
      else entry.fromVersion = { version: common.head, name: info.name }
    }
    remote.files[fileId] = entry
  }
  for (const block of remote.doc.blocks) {
    if (!block.files) continue
    const row = remote.snapshot.blocks.find((r) => r.remoteId === remote.ids[block.id])
    block.files = row.attachments.map((id) => remote.files[id].name)
  }
}
export async function planTransfer({
  editor,
  local,
  library,
  common,
  kind,
  choices = {},
  typography = false,
  cover = true,
  background = true,
}) {
  check(['push', 'pull', 'sync'].includes(kind), 'unknown')
  if (kind !== 'pull') check(local && !local.changed.length, 'dirty')
  if (kind === 'sync')
    check(common?.doc && !common.partial && (!local.version || local.version === local.head), 'unmatched')
  const target = (editor.model ? 'model:' : 'hse:') + editor.id
  const snapshot = await editor.send({ op: 'snapshot' })
  const create = !snapshot && kind === 'push' && editor.model
  check(snapshot || create, 'missing')
  const disk = kind === 'pull' ? null : onDisk(local)
  // Only an initially empty HSE draft may keep its title local to Pereplet.
  // Once a title appears on the site, normal three-way comparison applies.
  const untitled =
    !editor.model &&
    typeof snapshot?.title === 'string' &&
    !snapshot.title.trim() &&
    (kind === 'push' || (kind === 'sync' && common.untitled === true))
  if (kind === 'push' && !create) {
    check(snapshot.writable, readOnlyReason(snapshot))
    check(snapshot.count === 0 && snapshot.blocks?.length === 0, 'notEmpty')
    check(typeof snapshot.title === 'string', 'draftMetadata')
    const same = (v) => snapshot.title.replaceAll('\u00a0', ' ') === v.replaceAll('\u00a0', ' ')
    check(untitled || same(disk.title) || (typography && same(typesetText(disk.title))), 'differentTitle')
    const inspected = await editor.send({ op: 'inspect' })
    check(inspected.stamp === snapshot.stamp, 'stale')
  }
  const remote = snapshot
    ? await readRemote(snapshot, common, editor)
    : { doc: empty(disk.title), ids: {}, files: {}, skipped: [] }
  const job = {
    id: uid(),
    version: 0,
    library: kind === 'pull' ? library : local.library_id,
    project: kind === 'pull' ? 'pp-' + uid().slice(0, 16) : local.project_id,
    head: kind === 'pull' ? null : local.version || local.head,
    kind,
    target,
    state: 'running',
    body: {
      expected: snapshot,
      ...(untitled ? { untitled: true } : {}),
      revision: kind === 'pull' ? null : local.revision,
      create,
      ids: remote.ids,
      files: remote.files,
      skipped: remote.skipped,
      remoteOps: [],
      localOps: [],
      confirmed: 0,
      cursor: 0,
      uploaded: [],
      pending: null,
    },
  }
  const body = job.body
  let conflicts = [],
    ready = true,
    reason = null
  if (kind === 'sync') {
    check(!remote.skipped.length, 'incomplete')
    if (!editor.model) body.bound = Object.values(common.ids)
    remote.doc = restoreSpelling(remote.doc, common)
    if (untitled) remote.doc.title = disk.title
    separateMedia({ ...remote, snapshot }, local, common)
    const compared = merge(common.doc, disk, remote.doc, choices)
    ;({ conflicts, ready } = compared)
    body.desired = compared.desired
    body.localOps = compared.localOps
    body.remoteOps = compared.remoteOps
    if (!body.remoteOps.length && !body.localOps.length && sameDoc(common.doc, disk)) reason = 'same'
  } else if (kind === 'push') {
    body.desired = disk
    body.remoteOps = differences({ ...remote.doc, title: disk.title }, disk)
  } else {
    body.desired = remote.doc
    body.localOps = differences(empty(remote.doc.title), remote.doc)
    if (!remote.doc.title.trim() || !remote.doc.blocks.length) reason = 'incomplete'
  }
  if (kind !== 'pull')
    planTypography(
      body,
      typography,
      kind === 'sync' ? common : null,
      kind === 'push' && !create ? snapshot.title : null,
    )
  if (editor.model) {
    planAppearance(job, local, common, choices, conflicts)
    if (conflicts.some((c) => !['local', 'remote'].includes(c.choice))) ready = false
    if (reason === 'same' && (body.localOps.length || body.remoteOps.length || conflicts.length))
      reason = null
  } else await planSiteAppearance(job, local, editor, { cover, background })
  if (!editor.model && body.remoteOps.some((op) => !allowSiteOp(job, op))) reason = 'manualEdit'
  if (
    !editor.model &&
    snapshot?.modelEndpoint === false &&
    body.remoteOps.some((op) => body.desired.blocks.find((b) => b.id === op.id)?.type === 'model')
  )
    reason = 'modelEndpoint'
  if (body.remoteOps.length && !create && !snapshot.writable) reason = readOnlyReason(snapshot)
  if (!reason && ready) legacy(printVersion(body))
  return { job, conflicts, ready: ready && !reason, reason, choices }
}

const snapEqual = (a, b) =>
  a?.stamp === b?.stamp && a?.count === b?.count && sameAppearance(a?.appearance, b?.appearance)
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Shared by the final transfer check and the library's read-only recheck.
export async function verifyDraft(editor, snapshot, progress) {
  const total = editor.model
    ? 0
    : snapshot.blocks
        .filter((row) => ['image', 'two_pictures', 'slider', 'dual_greeting'].includes(row.style))
        .reduce((n, row) => n + row.attachments.length, 0)
  if (total) {
    check(snapshot.writable, readOnlyReason(snapshot))
    progress?.()
  }
  const result = await editor.send({
    op: 'verify',
    stamp: snapshot.stamp,
    count: snapshot.count,
    ...(total ? { previews: true } : {}),
  })
  check(snapEqual(result, snapshot), 'stale')
  if (!total) return
  const { checked, restored, skipped } = result.previews || {}
  check(
    [checked, restored, skipped].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      checked + skipped === total,
    'uncertain',
  )
  return { checked, restored, skipped }
}

function checkAfter(previous, current, pending, body) {
  const op = pending.op
  if (op.action === 'create') {
    check(
      current?.writable &&
        !current.count &&
        current.title === (body.print?.title || body.desired.title) &&
        sameAppearance(current.appearance, blank),
      'uncertain',
    )
    return
  }
  check(current?.writable, readOnlyReason(current))
  check(previous?.writable, readOnlyReason(previous))
  check((op.action === 'title' ? op.title : previous.title) === current.title, 'stale')
  if (op.action === 'appearance') {
    check(current.stamp === previous.stamp && sameAppearance(current.appearance, op.value), 'uncertain')
    return
  }
  check(sameAppearance(previous.appearance, current.appearance), 'stale')
  if (checkSiteAppearance(previous.card, current.card, pending)) {
    check(eq(previous.blocks, current.blocks), 'stale')
    return
  }
  const before = previous.blocks.slice(),
    after = current.blocks.slice()
  const remoteId = op.id ? body.ids[op.id] : null
  const source = before.findIndex((row) => row.remoteId === remoteId)
  const target = printVersion(body).blocks.find((b) => b.id === op.id)
  if (op.action === 'append') {
    const saved = after.pop()
    check(
      rowMatches(saved, target, pending.ids) && !before.some((r) => r.remoteId === saved.remoteId),
      'uncertain',
    )
  } else if (op.action === 'replace') {
    check(
      source >= 0 && after[source]?.remoteId === remoteId && rowMatches(after[source], target, pending.ids),
      'uncertain',
    )
    before.splice(source, 1)
    after.splice(source, 1)
  } else if (op.action === 'remove') {
    check(source >= 0, 'unmatched')
    before.splice(source, 1)
  } else if (op.action === 'move') {
    check(source >= 0, 'unmatched')
    before.splice(op.to, 0, ...before.splice(source, 1))
  } else check(op.action === 'title', 'unknown')
  check(eq(before, after), 'stale')
}
async function acceptRemote(body, actual, editor, receipt) {
  const pending = body.pending
  const aliases = []
  const op = pending.op
  const target = op.action === 'append' && printVersion(body).blocks.find((b) => b.id === op.id)
  const saved = actual?.blocks?.at(-1)
  const ids = saved?.attachments
  const images = imagePost(target?.type) && !eq(pending.ids, ids)
  const verifyFiles = target?.type === 'model' || images
  if (verifyFiles) {
    check(actual?.writable, readOnlyReason(actual))
    check(
      actual?.count === body.expected.count + 1 &&
        Array.isArray(ids) &&
        ids.length === pending.ids.length &&
        ids.every(Boolean) &&
        new Set(ids).size === ids.length,
      'uncertain',
    )
  }
  // Validate the entire change before fetching originals or updating the journal.
  checkAfter(body.expected, actual, verifyFiles ? { ...pending, ids } : pending, body)
  const cover = op.action === 'siteCover' && actual.card?.original && actual.card.ref !== pending.ids[0]
  if (cover) {
    // The card may already be saved when the extension reopens. Recheck
    // only its original, never repeat Upload or replace existing artwork.
    check(
      /^[a-f0-9]{64}$/.test(op.hash) &&
        op.hash === body.remoteOps[body.cursor]?.hash &&
        eq(pending.ids, body.uploaded),
      'uncertain',
    )
    const proof =
      receipt ??
      (await editor.send({
        op: 'verify',
        stamp: actual.stamp,
        count: actual.count,
        coverDigest: op.hash,
      }))
    check(
      proof?.ok &&
        proof.verifiedCover === true &&
        proof.mark === actual.card.mark &&
        (!!receipt || snapEqual(proof, actual)),
      'uncertain',
    )
  }
  if (verifyFiles) {
    for (const [i, id] of ids.entries()) {
      if (id === pending.ids[i]) continue
      // A replacement ID may not alias another file from the plan.
      const expected = body.files[pending.ids[i]]
      check(expected && expected.hash === target.media?.[i] && !Object.hasOwn(body.files, id), 'uncertain')
      if (!images) {
        const file = await editor.send({ op: 'media', fileId: id, stamp: actual.stamp })
        const data = fileBytes(file)
        check(
          measure(expected.name, data).mime === file.mime && (await hash(data)) === expected.hash,
          'uncertain',
        )
      }
      aliases.push([id, expected])
    }
    if (images) {
      // A fresh append already checked the originals. After interruption there
      // is no receipt: recheck the same saved post without uploading or adding it.
      const proof =
        receipt ??
        (await editor.send({
          op: 'verify',
          stamp: actual.stamp,
          count: actual.count,
          images: { remoteId: saved.remoteId, ids: pending.ids, digests: target.media },
        }))
      check(proof?.ok && snapEqual(proof, actual) && eq(proof.images, ids), 'uncertain')
    }
  }
  if ((images || cover) && !receipt) {
    // Reading the original may take time. A new snapshot also checks
    // ownership and publication, which can change without editing a post.
    const latest = await editor.send({ op: 'snapshot' })
    check(latest?.writable, readOnlyReason(latest))
    check(snapEqual(latest, actual), 'stale')
  }
  if (op.action === 'append') body.ids[op.id] = saved.remoteId
  if (op.action === 'remove') delete body.ids[op.id]
  for (const [id, file] of aliases) body.files[id] = file
  const action = body.pending.op.action
  if (action === 'create') body.create = false
  else {
    body.cursor++
    if (action === 'append' || action === 'replace') body.confirmed++
  }
  body.expected = actual
  body.pending = null
  body.uploaded = []
}

async function ensureLocal(job, io) {
  if (job.kind === 'pull' || job.body.localDone) return
  const actual = await io.local(job)
  check(
    actual &&
      !actual.changed.length &&
      actual.revision === job.body.revision &&
      (actual.version || actual.head) === job.head,
    'stale',
  )
  return actual
}
export async function fetchAttachment(job, io, stamp, id, info) {
  const file = info.fromVersion
    ? await io.asset({ ...job, head: info.fromVersion.version }, info.fromVersion.name)
    : await io.editor.send({ op: 'media', fileId: id, stamp })
  const data = fileBytes(file)
  measure(info.name, data)
  check((await hash(data)) === info.hash, 'stale')
  return new Blob([data], { type: file.mime })
}
async function obtain(job, io, stamp, files, desired) {
  const result = new Map()
  const needed = new Map(desired.blocks.flatMap((b) => (b.files || []).map((name, i) => [name, b.media[i]])))
  for (const [id, info] of Object.entries(files)) {
    if (!(info.download || info.fromVersion) || needed.get(info.name) !== info.hash || result.has(info.name))
      continue
    result.set(info.name, await fetchAttachment(job, io, stamp, id, info))
  }
  return result
}
function checkedLocal(doc, body) {
  check(doc && !doc.changed.length, 'uncertain')
  const verified = onDisk(doc)
  const wanted = structuredClone(body.desired)
  for (const b of wanted.blocks) {
    if (!b.media) continue
    b.media = b.media.map((h, i) => {
      const found = doc.validation.assets.find((a) => a.name === b.files[i])
      check(found && (found.copy === h || found.source === h), 'uncertain')
      return found.copy
    })
  }
  check(sameDoc(verified, wanted), 'uncertain')
  const appearance = body.localOps.find((op) => op.action === 'appearance')
  if (appearance) checkAppearance(doc, appearance)
  body.localDone = { head: doc.head, revision: doc.revision, appearance: diskAppearance(doc) }
  return verified
}

export function progressOf(job) {
  const b = job.body
  const total = job.kind === 'sync' ? b.remoteOps.length + b.localOps.length : b.desired.blocks.length
  const count =
    job.kind === 'sync'
      ? b.cursor + (b.localDone ? b.localOps.length : 0)
      : job.kind === 'pull'
        ? b.localDone
          ? total
          : 0
        : b.confirmed
  return { count, total }
}

function verifyTarget(job, editor) {
  const b = job.body
  check(
    job.target === (editor.model ? 'model:' : 'hse:') + editor.id && !['done', 'stopped'].includes(job.state),
    'target',
  )
  checkWriteAccess(b, b.expected)
  check(
    editor.model ||
      (!b.create &&
        b.remoteOps.slice(b.cursor).every((op) => allowSiteOp(job, op)) &&
        (job.kind === 'pull' || !b.localOps.some((op) => op.action === 'appearance'))),
    'manualEdit',
  )
  legacy(b.desired)
  if (b.print) legacy(printVersion(b))
}

// A sign-out or a new co-author need not change the block fingerprint.
// Check again before a resume or upload, while keeping reverse transfers usable.
function checkWriteAccess(body, snapshot) {
  if (body.cursor < body.remoteOps.length && !(body.create && !body.expected))
    check(snapshot?.writable, readOnlyReason(snapshot))
}

async function reconcile(job, io, current) {
  const b = job.body
  const action = b.pending.op.action
  if (action === 'upload') throw Error('uncertainUpload')
  if (action === 'local') {
    checkedLocal(await io.readBack(job), b)
    b.pending = null
  } else await acceptRemote(b, current, io.editor)
  return action
}

// A reopened extension has no in-memory media manifest. Re-read the pinned
// version for the review. Reconcile only a copy until the user confirms.
export async function inspectResume(job, io) {
  verifyTarget(job, io.editor)
  const observed = structuredClone(job)
  const current = await io.editor.send({ op: 'snapshot' })
  if (observed.body.pending) await reconcile(observed, io, current)
  checkWriteAccess(observed.body, current)
  check(snapEqual(current, observed.body.expected), 'stale')
  const doc = await ensureLocal(observed, io)
  if (observed.body.localDone) {
    const saved = await io.readBack(observed)
    check(saved?.revision === observed.body.localDone.revision, 'stale')
    checkedLocal(saved, observed.body)
  }
  return { doc, observed }
}

export function needsRemovalConsent(job) {
  const b = job.body
  return job.target.startsWith('hse:') && b.remoteOps.slice(b.cursor).some((op) => op.action === 'remove')
}

export async function execute(job, io) {
  const { editor } = io,
    b = job.body
  verifyTarget(job, editor)
  const printed = printVersion(b)
  let started = false
  async function record(phase, extra = {}, state = 'running', common = null) {
    const event = { phase, ...progressOf(job), ...extra }
    const response = await io.record(job, { ...event }, state, common)
    job.version = response.version
    job.state = state
    started = true
    io.progress?.(event, job)
  }
  async function before(op, ids = []) {
    check(!io.stop?.(), 'stopped')
    await ensureLocal(job, io)
    b.pending = { op, ids }
    await record('sending', { action: op.action })
  }
  async function snapshot() {
    return editor.send({ op: 'snapshot' })
  }
  try {
    check(!io.stop?.(), 'stopped')
    await record(job.version ? 'resume' : 'start')
    const current = await snapshot()
    // A previous response may have been lost. Only accept an exact observed result.
    if (b.pending) {
      const action = await reconcile(job, io, current)
      await record('reconciled', { action })
    }
    await ensureLocal(job, io)
    checkWriteAccess(b, current)
    check(snapEqual(current, b.expected), 'stale')
    // Consent is per review. Never persist it in the resumable journal.
    check(!needsRemovalConsent(job) || io.confirmRemove === true, 'confirmRemove')
    if (b.create) {
      await before({ action: 'create' })
      await editor.create(printed.title)
      await acceptRemote(b, await snapshot(), editor)
      await record('created')
    }
    while (b.cursor < b.remoteOps.length) {
      const op = b.remoteOps[b.cursor]
      if (!editor.model) check(allowSiteOp(job, op), 'manualEdit')
      if (op.action === 'siteCover' || op.action === 'siteColor') {
        const receipt = await sendSiteAppearance(job, op, io, before, record)
        await acceptRemote(b, await snapshot(), editor, receipt)
        await record('appearanceSaved', { action: op.action })
        continue
      }
      if (op.action === 'appearance') {
        check(editor.model, 'manualEdit')
        const file = op.name ? await io.asset(job, op.name) : null
        await before(op)
        await editor.setAppearance(b.expected.stamp, b.expected.appearance, op.value, file)
        await acceptRemote(b, await snapshot(), editor)
        await record('appearanceSaved')
        continue
      }
      const target = printed.blocks.find((row) => row.id === op.id)
      const blockOp = ['append', 'replace'].includes(op.action)
      const ids = b.uploaded
      if (blockOp) {
        const files = target.files || []
        for (let i = ids.length; i < files.length; i++) {
          const name = files[i]
          const keep = retainedFile(b, op, target, i)
          if (keep) {
            ids.push(keep)
            continue
          }
          const file = await io.asset(job, name)
          const data = fileBytes(file)
          measure(name, data)
          check((await hash(data)) === target.media[i], 'stale')
          await before({ action: 'upload', name })
          const reply = await editor.send({
            op: 'upload',
            file,
            stamp: b.expected.stamp,
            count: b.expected.count,
          })
          check(reply?.fileId && /^[a-zA-Z0-9_-]{1,160}$/.test(reply.fileId), 'uncertainUpload')
          ids.push(reply.fileId)
          b.files[reply.fileId] = { name, hash: target.media[i], size: data.byteLength }
          b.pending = null
          await record('uploaded', { name })
        }
      }
      const block = blockOp ? nativeBlock(target, ids, b.files) : undefined
      await before(op, ids)
      let receipt
      if (op.action === 'append') {
        receipt = await editor.send({ op: 'append', block, stamp: b.expected.stamp, count: b.expected.count })
      } else if (editor.model) await editor.modify(b.expected.stamp, { ...op, block, remoteId: b.ids[op.id] })
      else {
        await editor.send({
          op: op.action,
          remoteId: b.ids[op.id],
          stamp: b.expected.stamp,
          count: b.expected.count,
          ...(blockOp ? { block } : {}),
          ...(op.action === 'move' ? { to: op.to } : {}),
          ...(op.action === 'remove' ? { confirmRemove: io.confirmRemove === true } : {}),
        })
      }
      await acceptRemote(b, await snapshot(), editor, receipt)
      await record('confirmed', { action: op.action })
    }
    check(!io.stop?.(), 'stopped')
    const final = await snapshot()
    check(snapEqual(final, b.expected), 'stale')
    if (job.kind !== 'pull' && b.remoteOps.length) {
      const previews = await verifyDraft(editor, final, () => {
        io.progress?.({ phase: 'checkingImages', ...progressOf(job) }, job)
      })
      if (previews) b.previews = previews
      check(!io.stop?.(), 'stopped')
    }
    const remote = await readRemote(final, b, editor)
    const expected =
      b.untitled && !b.expected.title.trim() ? { ...printed, title: b.expected.title } : printed
    check(eq(remote.skipped, b.skipped) && sameDoc(remote.doc, expected), 'uncertain')
    let committed, verifiedLayout
    if (b.localOps.length || job.kind === 'pull') {
      if (!b.localDone) {
        const assets = await obtain(job, io, final.stamp, b.files, b.desired)
        const payload = { title: b.desired.title, blocks: b.desired.blocks.map(plainBlock) }
        const appearance = b.localOps.find((op) => op.action === 'appearance')
        if (appearance) await receiveAppearance(appearance, editor, final.stamp, payload, assets)
        check(snapEqual(await snapshot(), final), 'stale')
        await before({ action: 'local' })
        const saved = await io.saveLocal(job, payload, assets)
        checkedLocal(saved, b)
        b.pending = null
        await record('saved')
      }
      const actual = await io.readBack(job)
      check(actual?.revision === b.localDone.revision, 'stale')
      committed = checkedLocal(actual, b)
      verifiedLayout = b.localDone.appearance
    } else {
      verifiedLayout = diskAppearance(await ensureLocal(job, io))
      committed = b.desired
    }
    check(snapEqual(await snapshot(), final), 'stale')
    const known = {}
    for (const [index, block] of committed.blocks.entries()) {
      const row = final.blocks.find((r) => r.remoteId === b.ids[block.id])
      check(row && rowMatches(row, printed.blocks[index], row.attachments), 'unmatched')
      row.attachments.forEach((id, i) => {
        known[id] = { hash: block.media[i], name: block.files[i] }
      })
    }
    const common = {
      doc: committed,
      ...(b.untitled ? { untitled: true } : {}),
      ...(b.print ? { print: b.print } : {}),
      ids: b.ids,
      files: known,
      partial: Boolean(b.skipped.length),
      status: final.status,
      stamp: final.stamp,
      head: b.localDone?.head || job.head,
    }
    if (editor.model) common.appearance = { local: verifiedLayout, remote: final.appearance || blank }
    await record('done', {}, 'done', common)
    return common
  } catch (error) {
    if (started && job.state !== 'done') {
      const state = b.pending ? 'unknown' : 'paused'
      await record(state, { action: b.pending?.op.action }, state).catch(() => {})
    }
    throw error
  }
}
