// The site treats the cover as a project image, not a longread post.
// Preserve existing artwork. A new push may fill empty settings. Sync never
// replaces or removes them. Keep file data and source URLs out of receipts.
import { check, layouts } from './model.mjs'
import { hash, fileBytes } from './bytes.mjs'
import { blank, coverBytes, diskAppearance, validateAppearance } from './model-appearance.mjs'

export function allowSiteOp(job, op) {
  if (op.action === 'append') return job.kind !== 'pull'
  if (job.kind === 'sync') {
    const b = job.body
    const { edits, blocks } = b.expected
    if (!edits) return false
    const remoteId = b.ids[op.id]
    const block = b.desired.blocks.find((r) => r.id === op.id)
    if (op.action === 'move') {
      // An insertion in the middle first appends a block, then moves its new ID.
      const appended = b.remoteOps
        .slice(0, b.remoteOps.indexOf(op))
        .some((r) => r.action === 'append' && r.id === op.id)
      return !!(
        edits.move &&
        block &&
        (appended || blocks.some((r) => r.remoteId === remoteId)) &&
        Number.isSafeInteger(op.to) &&
        b.desired.blocks[op.to]?.id === op.id &&
        !b.desired.blocks.some((r) => r.type === 'socials')
      )
    }
    if (!remoteId || !b.bound?.includes(remoteId)) return false
    if (op.action === 'remove') {
      // Even if the job contains new posts, refuse to replace the entire draft.
      return (
        !block &&
        edits.remove.includes(remoteId) &&
        b.desired.blocks.some((r) => b.bound.includes(b.ids[r.id]))
      )
    }
    if (op.action !== 'replace' || !block || !edits.replace.includes(remoteId)) return false
    const row = blocks.find((r) => r.remoteId === remoteId)
    return !!(
      row &&
      layouts[block.type]?.style === row.style &&
      row.attachments.length === (block.files?.length || 0) &&
      row.attachments.every(
        (file, i) => file && b.files[file]?.hash && b.files[file].hash === block.media?.[i],
      )
    )
  }
  if (job.kind !== 'push') return false
  if (op.action === 'siteColor') return op === job.body.remoteOps[0] && /^#[\da-f]{6}$/.test(op.value)
  if (op.action === 'siteCover')
    return op === job.body.remoteOps.at(-1) && !!op.name && /^[a-f\d]{64}$/.test(op.hash)
  return false
}

export async function planSiteAppearance(job, local, editor, { cover, background }) {
  const b = job.body
  const card = b.expected?.card
  if (!card || job.kind === 'sync') return
  if (job.kind === 'push') {
    const here = diskAppearance(local)
    validateAppearance(here)
    if (background && here.background && card.canColor && here.background !== (card.color || '#ffffff')) {
      // The site's own settings component saves the background. Do this
      // before adding posts and attaching a cover to avoid a stale form.
      b.remoteOps.unshift({ action: 'siteColor', value: here.background })
    }
    if (cover && here.cover && card.canCover && card.state === 'empty') {
      b.remoteOps.push({ action: 'siteCover', hash: here.cover, name: local.meta.cover })
    }
    return
  }
  const value = { cover: null, background: card.color || null }
  const op = { action: 'appearance', value, previous: blank, name: null }
  if (card.state === 'present') {
    // A card can include thumbnails in multiple sizes. Never upscale one
    // and never retain the site URL. Re-read the same JPEG on confirmation.
    for (let i = 0; i < Math.min(6, card.jpegCount); i++) {
      try {
        const file = await editor.send({ op: 'media', cover: true, coverIndex: i, stamp: b.expected.stamp })
        const digest = await hash(fileBytes(file))
        await coverBytes(file, digest)
        value.cover = digest
        op.name = 'cover-' + digest.slice(0, 16) + '.jpg'
        op.coverIndex = i
        break
      } catch {
        // Non-public, wrong size or malformed: skip the rendition only.
      }
    }
    if (!value.cover) b.siteCoverSkipped = true
  }
  validateAppearance(value)
  if (value.cover || value.background) b.localOps.unshift(op)
}

export function checkSiteAppearance(before, after, pending) {
  const { op } = pending
  if (op.action === 'siteCover') {
    check(
      before?.canCover &&
        before.state === 'empty' &&
        after?.state === 'present' &&
        before.color === after.color &&
        before.mark !== after.mark &&
        pending.ids.length === 1 &&
        after.original !== false &&
        // A new original ID also requires the digest proof in acceptRemote.
        (after.ref
          ? after.ref === pending.ids[0] || after.original === true
          : !!pending.mark && pending.mark === after.mark),
      'uncertain',
    )
    return true
  }
  if (op.action === 'siteColor') {
    check(
      before?.canColor &&
        after?.color === op.value &&
        before.mark === after.mark &&
        before.state === after.state,
      'uncertain',
    )
    return true
  }
  check(
    before?.mark === after?.mark && before?.state === after?.state && before?.color === after?.color,
    'stale',
  )
  return false
}

export async function sendSiteAppearance(job, op, io, before, record) {
  const b = job.body
  const { stamp, count, card } = b.expected
  const send = (message) => io.editor.send({ ...message, stamp, count })
  check(!io.editor.model && allowSiteOp(job, op), 'manualEdit')
  if (op.action === 'siteColor') {
    check(card?.canColor && !count, 'stale')
    await before(op)
    await send({ op: 'background', background: op.value })
    return
  }
  check(card?.canCover && card.state === 'empty' && b.uploaded.length <= 1, 'stale')
  const file = await io.asset(job, op.name)
  await coverBytes(file, op.hash)
  if (!b.uploaded.length) {
    await before({ action: 'upload', name: op.name })
    const reply = await send({ op: 'upload', file, cover: true })
    check(reply?.fileId && /^[a-zA-Z0-9_-]{1,160}$/.test(reply.fileId), 'uncertainUpload')
    b.uploaded.push(reply.fileId)
    b.pending = null
    await record('uploaded', { name: op.name })
  }
  await before(op, [...b.uploaded])
  const receipt = await send({ op: 'cover', fileId: b.uploaded[0], coverDigest: op.hash })
  b.pending.mark = receipt.mark
  return receipt
}
