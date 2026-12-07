/**
 * Lets the app ask "is anything unsaved?" before it leaves the board.
 *
 * The scrum board registers itself here while it is mounted (see ScrumProvider),
 * and anything that is about to navigate away calls `confirmLeave()`. If the
 * board has edits the database has not acknowledged yet, the user gets a dialog
 * (UnsavedChangesDialog) with Save and leave / Leave without saving / Stay.
 */
let guard = null
let ask = null
let leaving = false

/** Called by the board: { isDirty(): boolean, save(): Promise<unknown> }, or null when it unmounts. */
export function setUnsavedGuard(next) {
  guard = next
  if (next) leaving = false
}

/** True once the user has already agreed to leave, so the browser's own warning must not ask a second time. */
export const isLeaving = () => leaving

/** Called by the dialog so `confirmLeave` has somewhere to show itself. */
export function setLeavePrompt(show) {
  ask = show
  return () => {
    if (ask === show) ask = null
  }
}

export const hasUnsavedChanges = () => Boolean(guard && guard.isDirty())

/** Resolves true when it is fine to navigate away, false when the user chose to stay. */
export function confirmLeave() {
  if (!guard || !guard.isDirty()) return Promise.resolve(true)
  const { save } = guard
  const decided = (leave) => {
    if (leave) leaving = true
    return leave
  }
  if (!ask) return Promise.resolve(decided(window.confirm('You have unsaved changes. Leave without saving?')))
  return new Promise((resolve) => ask({ save, resolve })).then(decided)
}
