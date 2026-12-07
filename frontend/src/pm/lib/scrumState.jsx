import React from 'react'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  BACKLOG,
  isCurrentSprint,
  blankPerson,
  blankTask,
  newId,
    pruneSprintIds,
  todayISO,
  touchTask
} from './scrum'
import { initScrum, persistScrum, fetchScrum, mirrorScrum, rememberPending, clearPending, normalizeBoard } from './scrumStore'
import { mergeBoard, sameBoard } from './boardMerge'
import { createItem, createTrackerSprint, fetchTracker, pushItem, reconcileTracker, trackerSignature } from './trackerSync'
import { isLeaving, setUnsavedGuard } from './unsavedGuard'

const ScrumContext = createContext(null)
const NO_FEATURES = []

/**
 * One copy of the scrum board for every view of it. The board and the planning
 * table are both mounted at once, so they have to share this state and the one
 * debounced save — two independent copies would each write the whole board and
 * quietly undo the other's edits.
 */
export function ScrumProvider({ page, session = null, statsSlot, children }) {
  const [people, setPeople] = useState([])
  const [sprints, setSprints] = useState([])
  const [view, setView] = useState({
    hideDone: false,
    statuses: [],
    sprintId: null,
    emailTo: '',
    emailSkip: '',
    planSprintId: null,
    planGroupBy: 'person',
    planHideDone: false,
    fixoraSprintId: '__all'
  })
  const features = NO_FEATURES
  const refreshFeatures = useCallback(async () => [], [])
  // Which day's notes every view is showing; today unless someone looks back.
  const [day, setDay] = useState(todayISO)
  const [store, setStore] = useState({ loading: true, online: false, migrated: 0, error: '', saving: false, conflict: false })
  const savedBoard = useRef({ board: { people: [], sprints: [] }, revision: 0 })
  const requestBusy = useRef(false)
  const hasConflict = useRef(false)
  const currentView = useRef(view)
  currentView.current = view
  const [syncTick, setSyncTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSyncTick((tick) => tick + 1), 2000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false
    initScrum().then((loaded) => {
      if (cancelled) return
      savedBoard.current = { board: loaded.base || loaded, revision: loaded.revision ?? 0 }
      setPeople(pruneSprintIds(loaded.people, loaded.sprints))
      setSprints(loaded.sprints)
      // A sprint that was deleted elsewhere must not leave a view filtered to
      // nothing, so an unknown id falls back to every sprint.
      const known = (id) =>
        id === null || id === BACKLOG || loaded.sprints.some((s) => s.id === id)
      setView((v) => ({
        ...v,
        ...loaded.view,
        sprintId: known(loaded.view.sprintId) ? loaded.view.sprintId : null,
        planSprintId: known(loaded.view.planSprintId) ? loaded.view.planSprintId : null
      }))
      setStore({
        loading: false,
        online: loaded.online,
        migrated: loaded.migrated,
        draftBackup: loaded.draftBackup,
        error: loaded.error || ''
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  /** Explicit conflict recovery keeps a backup before replacing the local draft. */
  const discardAndReload = useCallback(async () => {
    if (requestBusy.current) return
    requestBusy.current = true
    try {
      const remote = await fetchScrum()
      localStorage.setItem('spent-time.scrum.conflict-backup', JSON.stringify(latest.current))
      clearPending()
      savedBoard.current = { board: remote.base, revision: remote.revision }
      hasConflict.current = false
      setPeople(remote.people)
      setSprints(remote.sprints)
      setStore((s) => ({ ...s, online: true, conflict: false, error: '' }))
    } catch (error) {
      setStore((s) => ({ ...s, online: false, error: error.message }))
    } finally { requestBusy.current = false }
  }, [])

  /** Refresh without discarding edits made in this browser. */
  const reload = useCallback(async () => {
    if (requestBusy.current || hasConflict.current) return false
    requestBusy.current = true
    try {
      const remote = await fetchScrum()
      const rebased = normalizeBoard(mergeBoard(savedBoard.current.board, latest.current, remote.base))
      savedBoard.current = { board: remote.base, revision: remote.revision }
      if (!sameBoard(latest.current, rebased)) {
        latest.current = rebased
        setPeople(rebased.people)
        setSprints(rebased.sprints)
      }
      setStore((s) => ({ ...s, online: true, error: '' }))
      return true
    } catch (error) {
      hasConflict.current = error.name === 'BoardConflict'
      setStore((s) => ({ ...s, online: false, conflict: hasConflict.current, error: error.message }))
      return false
    } finally {
      requestBusy.current = false
      if (!hasConflict.current && !sameBoard(savedBoard.current.board, latest.current)) setSyncTick((tick) => tick + 1)
    }
  }, [])

  // The latest board, readable from the async sync below without re-running it on every edit.
  const latest = useRef({ people, sprints })
  latest.current = { people, sprints }

  /**
   * Keeps the Overview tracker and the board showing the same work: tracker
   * tasks are added to the board, and edits made on either side reach the other
   * (see trackerSync.js). Does nothing when the tracker can't be read.
   */
  const syncing = useRef(false)
  const syncTracker = useCallback(async (ensureName) => {
    if (syncing.current) return
    syncing.current = true
    const snapshot = latest.current
    try {
      let { trackerSprints, itemsBySprint } = await fetchTracker()
      // The sprint running now always has a tracker copy, so the Tasks page can show it.
      const running = ensureName
        ? snapshot.sprints.find((s) => String(s.name).trim().toLowerCase() === String(ensureName).trim().toLowerCase())
        : snapshot.sprints.find((s) => isCurrentSprint(s))
      const hasTasks = running && snapshot.people.some((p) => !p.deleted && p.tasks.some((task) => task.sprintId === running.id && !task.trackerId))
      if (hasTasks && !trackerSprints.some((s) => String(s.name).trim().toLowerCase() === String(running.name).trim().toLowerCase())) {
        await createTrackerSprint(running.name)
        ;({ trackerSprints, itemsBySprint } = await fetchTracker())
      }
      if (!sameBoard(snapshot, latest.current)) return
      const plan = reconcileTracker(snapshot.people, snapshot.sprints, trackerSprints, itemsBySprint)
      await Promise.all(plan.pushes.map((push) => pushItem(push.itemId, push.body, push.updatedAt)))
      // Tasks added on the board get their tracker row; tag them so they are not created twice.
      const created = new Map()
      for (const c of plan.creates || []) {
        try {
          const row = await createItem(c.sprintId, c.body, c.taskId)
          created.set(c.taskId, { trackerId: `ri_${row.id}`, title: `${row.item_id} · ${c.fields.title}`, trackerBase: trackerSignature(c.fields) })
        } catch {
          /* tried again on the next sync */
        }
      }
      if (created.size) {
        const tag = (list) => list.map((p) => ({ ...p, tasks: p.tasks.map((t) => (created.has(t.id) ? { ...t, ...created.get(t.id) } : t)) }))
        if (plan.changed) plan.people = tag(plan.people)
        else setPeople(tag)
      }
      if (plan.changed) {
        const rebased = mergeBoard(snapshot, latest.current, { people: plan.people, sprints: plan.sprints })
        setSprints(rebased.sprints)
        setPeople(rebased.people)
      }
    } catch {
      /* the tracker is optional */
    } finally {
      syncing.current = false
    }
  }, [])

  const boardTab = page === 'scrum' || page === 'planning' || page === 'spent-time'
  useEffect(() => {
    if (!store.loading && boardTab) void reload().then((ok) => { if (ok && sameBoard(savedBoard.current.board, latest.current)) syncTracker() })
  }, [store.loading, boardTab, syncTracker, reload])

  // After an edit on the board, send it to the tracker a moment later.
  useEffect(() => {
    if (store.loading || !boardTab) return undefined
    const timer = setTimeout(() => {
      if (!requestBusy.current && !hasConflict.current && sameBoard(savedBoard.current.board, latest.current)) syncTracker()
    }, 1500)
    return () => clearTimeout(timer)
  }, [people, store.loading, boardTab, syncTracker])

  // Filters and selections are per browser; they never rewrite the shared board.
  useEffect(() => {
    if (!store.loading) {
      const localBackup = mirrorScrum(people, sprints, view)
      setStore((s) => s.localBackup === localBackup ? s : { ...s, localBackup })
    }
  }, [people, sprints, view, store.loading])

  /** One save path for autosave and explicit dialogs. Never report success before the API does. */
  const flushBoard = useCallback(async (replacement = null) => {
    if (requestBusy.current) return false
    if (hasConflict.current) throw new Error('Resolve the save conflict before changing sprint dates.')
    requestBusy.current = true
    const submitted = replacement || latest.current
    const baseline = savedBoard.current
    let acknowledged = false
    if (replacement) {
      latest.current = replacement
      setPeople(replacement.people)
      setSprints(replacement.sprints)
    }
    setStore((s) => ({ ...s, saving: true }))
    try {
      const result = await persistScrum(submitted.people, submitted.sprints, currentView.current, baseline.board, baseline.revision)
      if (!result.online) {
        hasConflict.current = result.conflict
        setStore((s) => ({ ...s, online: false, conflict: result.conflict, error: result.error }))
        throw new Error(result.error || 'Database save failed. Please retry.')
      }
      acknowledged = true
      savedBoard.current = { board: result.base, revision: result.revision }
      const rebased = normalizeBoard(mergeBoard(submitted, latest.current, result.base))
      if (!sameBoard(rebased, result.board)) rememberPending(result.base, result.revision, rebased)
      if (!sameBoard(latest.current, rebased)) {
        latest.current = rebased
        setPeople(rebased.people)
        setSprints(rebased.sprints)
      }
      setStore((s) => ({ ...s, online: true, error: '', conflict: false, savedAt: Date.now() }))
      return true
    } catch (error) {
      if (error.name === 'BoardConflict') {
        hasConflict.current = true
        rememberPending(savedBoard.current.board, savedBoard.current.revision, latest.current)
        setStore((s) => ({ ...s, online: false, conflict: true, error: error.message }))
      }
      throw error
    } finally {
      requestBusy.current = false
      setStore((s) => ({ ...s, saving: false }))
      if (acknowledged && !hasConflict.current && !sameBoard(savedBoard.current.board, latest.current)) setSyncTick((tick) => tick + 1)
    }
  }, [])

  /**
   * True while the screen holds edits the database has not acknowledged. The
   * saved baseline only moves once a save is acknowledged, so a save still in
   * flight counts as unsaved too (background refreshes do not).
   */
  const isDirty = useCallback(() => !sameBoard(savedBoard.current.board, latest.current), [])

  /**
   * Saves right now and resolves once the database has everything; used before
   * leaving the page. Waits out a save that is already running, and throws if
   * the save fails or conflicts, so the caller never leaves believing it worked.
   */
  const saveNow = useCallback(async () => {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      if (hasConflict.current) throw new Error('Another user changed the same field. Reload the board and review your changes.')
      if (requestBusy.current) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        continue
      }
      if (sameBoard(savedBoard.current.board, latest.current)) return true
      await flushBoard()
    }
    throw new Error('The save is taking too long. Please try again.')
  }, [flushBoard])

  // While the board is open, the app can ask whether leaving would lose edits.
  useEffect(() => {
    setUnsavedGuard({ isDirty, save: saveNow })
    const warn = (event) => {
      if (!isDirty() || isLeaving()) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      setUnsavedGuard(null)
      window.removeEventListener('beforeunload', warn)
    }
  }, [isDirty, saveNow])

  const saveSprint = useCallback(async (id, patch) => {
    // A background refresh may already be in progress. Wait instead of silently skipping Save.
    const deadline = Date.now() + 20000
    while (requestBusy.current && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50))
    if (requestBusy.current) throw new Error('A background save is still running. Please retry in a moment.')
    if (!latest.current.sprints.some((sprint) => sprint.id === id)) throw new Error('This sprint no longer exists. Reload the board.')
    const next = { ...latest.current, sprints: latest.current.sprints.map((sprint) => sprint.id === id ? { ...sprint, ...patch } : sprint) }
    if (!await flushBoard(next)) throw new Error('Sprint was not saved. Please retry.')
  }, [flushBoard])

  // Serialize saves. Merge new edits made while the request was in flight.
  useEffect(() => {
    if (store.loading) return
    if (!sameBoard(savedBoard.current.board, latest.current)) {
      if (!rememberPending(savedBoard.current.board, savedBoard.current.revision, latest.current)) setStore((s) => ({ ...s, localBackup: false }))
    }
    const timer = setTimeout(async () => {
      if (requestBusy.current || hasConflict.current) return
      if (sameBoard(savedBoard.current.board, latest.current)) {
        await reload()
        return
      }
      try { await flushBoard() } catch { /* status and draft are retained by the save path */ }
    }, 150)
    return () => clearTimeout(timer)
  }, [people, sprints, store.loading, syncTick, reload, flushBoard])

  /**
   * A card for somebody who may sign in. The board and the sign-in list are one
   * list of people joined by their address, so an invitation that already has a
   * card reuses it instead of making a second one under the same name.
   */
  const addPersonCard = ({ name = '', email = '' }) => {
    const address = String(email).trim().toLowerCase()
    const mail = (p) => String(p.email ?? '').trim().toLowerCase()
    const restore = (person) => {
      if (!person.deleted) return person
      const restored = { ...person, deleted: false }
      setPeople((list) => list.map((p) => p.id === restored.id ? restored : p))
      return restored
    }
    const removed = people.find((p) => p.deleted && p.name.trim().toLowerCase() === name.trim().toLowerCase()
      && (!address || !mail(p) || mail(p) === address))
    if (removed) return restore(removed)
    const known = address && people.find((p) => mail(p) === address)
    if (known) return restore(known)

    // The same rule the server reads addresses by: "Kishore S" was invited,
    // "Kishore" is on the board, and they are one person — so the card gains
    // the address rather than the board gaining a second Kishore.
    const first = (value) => String(value ?? '').trim().toLowerCase().split(/\s+/)[0]
    const free = people.filter((p) => !mail(p))
    const named = name.trim() ? free.filter((p) => first(p.name) === first(name)) : []
    if (named.length === 1) {
      const card = { ...named[0], email: address, deleted: false }
      setPeople((list) => list.map((p) => (p.id === card.id ? card : p)))
      return card
    }

    const person = {
      ...blankPerson(),
      id: newId('pp'),
      name: String(name).trim() || (address ? address.split('@')[0] : ''),
      email: address
    }
    setPeople((list) => [...list, person])
    return person
  }

  /**
   * Tasks from the Add tasks dialog, each carrying its assignee and sprint.
   * Lives here because both the board and the planning table offer that dialog.
   */
  const addTasks = (rows) =>
    setPeople((list) =>
      list.map((person) => {
        const mine = rows.filter((r) => r.personId === person.id)
        if (!mine.length) return person
        const created = mine.map((r) =>
          touchTask({
            ...blankTask(),
            id: newId('tk'),
            title: r.title,
            notes: r.notes || '',
            estimate: r.estimate || 0,
            featureId: r.featureId || '',
            sprintId: typeof r.sprintId === 'string' ? r.sprintId : BACKLOG
          })
        )
        return { ...person, tasks: [...person.tasks, ...created] }
      })
    )

  const value = {
    people: people.filter((person) => !person.deleted),
    setPeople,
    sprints,
    setSprints,
    view,
    setView,
    features,
    session,
    refreshFeatures,
    addPersonCard,
    addTasks,
    reload,
    discardAndReload,
    saveSprint,
    dismissDraftNotice: () => setStore((s) => ({ ...s, draftBackup: null })),
    activeTab: page,
    statsSlot,
    day,
    setDay,
    store: { ...store, pending: !sameBoard(savedBoard.current.board, { people, sprints }) }
  }

  // The Tasks button asks for the sprint it is about to open to exist in the tracker, and waits for that.
  useEffect(() => {
    const onAsk = (event) => {
      event.detail.promise = (async () => {
        while (syncing.current) await new Promise((r) => setTimeout(r, 100))
        await syncTracker(event.detail.name)
      })()
    }
    window.addEventListener('qa-sync-tracker', onAsk)
    return () => window.removeEventListener('qa-sync-tracker', onAsk)
  }, [syncTracker])

  return <ScrumContext.Provider value={value}>{children}</ScrumContext.Provider>
}

export function useScrum() {
  const value = useContext(ScrumContext)
  if (!value) throw new Error('useScrum must be used inside a ScrumProvider')
  return value
}
