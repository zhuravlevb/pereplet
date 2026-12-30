// Move one block, preserving IDs, attachments and every other relative position.
export function reorder(blocks, from, to) {
  if (![from, to].every((n) => Number.isInteger(n) && n >= 0 && n < blocks.length)) throw Error('stale')
  const result = blocks.slice()
  result.splice(to, 0, ...result.splice(from, 1))
  return result
}

// The outline contains equally tall rows. Preview the insertion in CSS only.
// Pointer capture works with a mouse, a pen or a finger, even between rows.
export function dragBlock(event, commit) {
  const grip = event.currentTarget
  const row = grip.closest('.line')
  const list = row.parentElement
  if (event.button !== 0 || !event.isPrimary || list.classList.contains('sorting')) return
  const rows = [...list.children]
  const from = rows.indexOf(row)
  if (from < 0 || rows.length < 2) return
  delete grip.dataset.dragged
  const { pointerId, clientY: start, clientX: left } = event
  grip.setPointerCapture(pointerId)
  const scroll = list.scrollTop
  const stride = rows[1].offsetTop - rows[0].offsetTop
  const controller = new AbortController()
  const capture = { signal: controller.signal, capture: true }
  let to = from,
    x = left,
    y = start,
    active = false,
    frame
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
  const bounds = () => list.getBoundingClientRect()
  function draw() {
    const shift = clamp(
      y - start + list.scrollTop - scroll,
      -from * stride,
      (rows.length - 1 - from) * stride,
    )
    row.style.transform = `translateY(${shift}px)`
    const next = from + Math.round(shift / stride)
    if (to === next) return
    to = next
    rows.forEach((sibling, index) => {
      if (sibling === row) return
      const step = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0
      sibling.style.transform = step ? `translateY(${step * stride}px)` : ''
    })
  }
  function scrollAtEdge() {
    frame = null
    if (!grip.isConnected) return cancel()
    const { top, bottom, left, right } = bounds()
    if (x < left || x > right || y < top - 24 || y > bottom + 24) return
    const zone = Math.min(42, (bottom - top) / 4)
    const amount = Math.min(0, y - top - zone) + Math.max(0, y - bottom + zone)
    if (!amount) return
    const before = list.scrollTop
    list.scrollTop += Math.sign(amount) * Math.ceil(Math.abs(amount) / 4)
    if (before === list.scrollTop) return
    draw()
    frame = requestAnimationFrame(scrollAtEdge)
  }
  function track(e) {
    if (e.pointerId !== pointerId) return
    x = e.clientX
    y = e.clientY
    if (!active) {
      if (Math.hypot(y - start, x - left) < 5) return
      active = true
      grip.dataset.dragged = 'true'
      list.classList.add('sorting')
      row.classList.add('dragging')
    }
    draw()
    if (frame == null) frame = requestAnimationFrame(scrollAtEdge)
  }
  function finish() {
    controller.abort()
    cancelAnimationFrame(frame)
    if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId)
    list.classList.remove('sorting')
    row.classList.remove('dragging')
    for (const item of rows) item.style.removeProperty('transform')
  }
  function cancel() {
    grip.dataset.dragged = 'true'
    finish()
    list.scrollTop = scroll
  }
  function drop(e) {
    if (e.pointerId !== pointerId) return
    track(e)
    const box = bounds()
    if (
      !grip.isConnected ||
      x < box.left - 16 ||
      x > box.right + 16 ||
      y < box.top - 20 ||
      y > box.bottom + 20
    )
      return cancel()
    finish()
    if (active && from !== to) commit(to)
  }
  grip.addEventListener('pointermove', track, capture)
  grip.addEventListener('pointerup', drop, capture)
  grip.addEventListener('pointercancel', cancel, capture)
  grip.addEventListener('lostpointercapture', cancel, capture)
  window.addEventListener('blur', cancel, capture)
  window.addEventListener('resize', cancel, capture)
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        cancel()
      }
    },
    capture,
  )
}
