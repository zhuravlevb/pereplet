// UI defaults only. The editor still checks the active tab and the transfer
// planner still verifies the selected draft before presenting any changes.
export function linkedDrafts({ links, models, binding }, mode) {
  return links.filter(({ target, common }) => {
    const [source, id] = target.split(':')
    if (!common?.doc || common.partial || (mode && mode !== source)) return false
    // A previous transfer into another draft cannot enable comparison here.
    if (source === 'hse') return !binding || binding.id === id
    return source === 'model' && models.some((item) => item.id === id)
  })
}

export function targetChoice(state, { mode, kind, selected } = {}) {
  const { binding, models } = state
  // An explicit choice in the browser toolbar wins over an older test run.
  mode ||= binding ? 'hse' : linkedDrafts(state)[0]?.target.split(':')[0] || 'hse'
  const linked = linkedDrafts(state, mode)
  if (mode === 'hse') {
    selected = binding?.id
    return { mode, selected, kind: kind || (linked.length ? 'sync' : 'push') }
  }
  kind ||= linked.length ? 'sync' : 'push'
  const available =
    kind === 'pull'
      ? models
      : models.filter(({ id }) => kind === 'sync' && linked.some(({ target }) => target === 'model:' + id))
  if (!available.some((item) => item.id === selected)) selected = available[0]?.id
  return { mode, kind, selected }
}

// Back keeps the source, version and formatting preferences. A plan or a
// removal confirmation may never carry over to another review.
export function resetReview() {
  return {
    step: 'select',
    choices: {},
    plan: null,
    editor: null,
    error: null,
    stop: false,
    checking: false,
    confirmRemove: false,
  }
}

export function stepNumber(step) {
  return step === 'select' ? 1 : step === 'run' ? 3 : 2
}
