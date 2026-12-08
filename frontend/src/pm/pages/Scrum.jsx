import BoardSaveStatus from '../components/BoardSaveStatus'
import React from 'react'
import { createPortal } from 'react-dom'
import TabStats from '../components/TabStats'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BACKLOG,
  SCRUM_STATUSES,
  blankEntry,
  blankNote,
  blankSprint,
  blankTask,
  boardStats,
  daysLeft,
  elapsedLabel,
  filterBoard,
  fromLocalInput,
  entryHours,
  isCurrentSprint,
  isRunning,
  moveTask,
  moveTaskTo,
  newId,
  nextSprintWindow,
  SPRINT_DAYS,
  addDays,
  noteDateLabel,
  personStats,
  pruneSprintIds,
  runningEntry,
  sortTasks,
  sortedLog,
  spentHours,
  startTaskFor,
  stopTimer,
  toLocalInput,
  trackedHours,
  sprintLabel,
  sprintNameFor,
  sprintRange,
  sprintStats,
  todayISO,
  touchTask
} from '../lib/scrum'
import { useScrum } from '../lib/scrumState'
import { isHtml, toPlainText } from '../lib/richText'
import AddTasks from '../components/AddTasks'
import AddPerson from '../components/AddPerson'
import PlanningSummaryDialog from '../components/PlanningSummaryDialog'

const pillClass = (status) => `pill ${status.toLowerCase().replace(/\s+/g, '-')}`

function Progress({ done, total }) {
  const share = total ? Math.round((done / total) * 100) : 0
  return (
    <span className="sprint-progress" title={`${done} of ${total} done`}>
      <span className="bar">
        <i style={{ width: `${share}%` }} />
      </span>
      <small>
        {done}/{total} done
      </small>
    </span>
  )
}

export default function Scrum() {
  const {
    people,
    setPeople,
    sprints,
    setSprints,
    saveSprint,
    view,
    setView,
    addPersonCard,
    addTasks,
    day,
    setDay,
    store,
    activeTab
  } = useScrum()
  const [query, setQuery] = useState('')
    const [adding, setAdding] = useState(false)
  const [mailing, setMailing] = useState(false)
  const [seating, setSeating] = useState(false)
  const [focusId, setFocusId] = useState(null)
  const [expanded, setExpanded] = useState(() => new Set())
  const [drag, setDrag] = useState(null)
  const [mine, setMine] = useState(false)
  const [openTimes, setOpenTimes] = useState(() => new Set())
  const [now, setNow] = useState(() => Date.now())

  // A running clock has to look like one; nothing ticks when nothing is running.
  const anyRunning = useMemo(
    () => people.some((person) => person.tasks.some(isRunning)),
    [people]
  )
  useEffect(() => {
    if (!anyRunning) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [anyRunning])

  const displayPeople = useMemo(() => people
    .filter((person) => String(person.name || '').trim().toLowerCase() !== 'administrator')
    .slice()
    .sort((a, b) => String(a.name || '').trim().localeCompare(String(b.name || '').trim(), 'en', { sensitivity: 'base', numeric: true })), [people])

  const statuses = useMemo(() => new Set(view.statuses), [view.statuses])
  const setSprintId = (sprintId) => setView((v) => ({ ...v, sprintId }))

  // The header counts the sprint in view, but not the search or the chips —
  // those are about what is on screen, not about how much work there is.
  const inScope = useMemo(
    () =>
      displayPeople.map((p) => ({
        ...p,
        tasks: view.sprintId === null ? p.tasks : p.tasks.filter((t) => t.sprintId === view.sprintId)
      })),
    [displayPeople, view.sprintId]
  )
  const stats = useMemo(() => boardStats(inScope), [inScope])

  // Whoever is signed in, as a card on the board — nobody, if they have none.
  const me = null

  const visible = useMemo(() => {
    const rows = filterBoard(displayPeople, {
      query,
      statuses,
      hideDone: view.hideDone,
      sprintId: view.sprintId
    })
    return mine && me ? rows.filter(({ person }) => person.id === me.id) : rows
  }, [displayPeople, query, statuses, view.hideDone, view.sprintId, mine, me])

  const selected = sprints.find((s) => s.id === view.sprintId) || null
  const selectedIndex = sprints.findIndex((s) => s.id === view.sprintId)

  const updatePerson = (id, patch) =>
    setPeople((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  const updateTask = (personId, taskId, patch) =>
    setPeople((list) =>
      list.map((p) =>
        p.id === personId
          ? { ...p, tasks: p.tasks.map((t) => (t.id === taskId ? touchTask(t, patch) : t)) }
          : p
      )
    )

  /**
   * Adding a person is choosing one of the people who can sign in: the board
   * and that list are the same list, so a card is never made for somebody the
   * app has never heard of.
   */
  const seatPerson = (who) => {
    const person = addPersonCard(who)
    setQuery('')
    requestAnimationFrame(() => {
      document.querySelector(`[data-person-input="${person.id}"]`)?.focus()
    })
  }

  const removePerson = (person) => {
    const label = person.name.trim() || 'this person'
    if (!window.confirm(`Remove ${label} from the shared board? Their card and tasks will be hidden. Tracker records and their user account are kept. Add the same person again to restore their card.`)) {
      return
    }
    setPeople((list) => list.map((p) => p.id === person.id ? { ...p, deleted: true } : p))
  }

  /** A task added while one sprint is in view belongs to that sprint. */
  const addTask = (person) => {
    const task = {
      ...blankTask(),
      id: newId('tk'),
      sprintId: view.sprintId === null ? BACKLOG : view.sprintId
    }
    setPeople((list) =>
      list.map((p) => (p.id === person.id ? { ...p, tasks: [...p.tasks, task] } : p))
    )
    requestAnimationFrame(() => {
      document.querySelector(`[data-task-input="${task.id}"]`)?.focus()
    })
  }

  const removeTask = (personId, task) => {
    if (task.title.trim() && !window.confirm(`Delete "${task.title.trim()}"?`)) return
    setPeople((list) =>
      list.map((p) => (p.id === personId ? { ...p, tasks: p.tasks.filter((t) => t.id !== task.id) } : p))
    )
  }

  const reassign = (taskId, toPersonId) => setPeople((list) => moveTask(list, taskId, toPersonId))

  /**
   * One note per day per person: asking for today's note twice focuses the one
   * that is already there instead of stacking up empty duplicates.
   */
  const addNote = (person, date = day) => {
    const existing = (person.log || []).find((n) => n.date === date)
    const note = existing || { ...blankNote(), id: newId('nt'), date }
    if (!existing) {
      updatePerson(person.id, { log: [...(person.log || []), note] })
    }
    requestAnimationFrame(() => {
      document.querySelector(`[data-note-input="${note.id}"]`)?.focus()
    })
  }

  const updateNote = (personId, noteId, patch) =>
    setPeople((list) =>
      list.map((p) =>
        p.id === personId
          ? { ...p, log: (p.log || []).map((n) => (n.id === noteId ? { ...n, ...patch } : n)) }
          : p
      )
    )

  const removeNote = (personId, note) => {
    if (note.text.trim() && !window.confirm(`Delete the note from ${note.date}?`)) return
    setPeople((list) =>
      list.map((p) => (p.id === personId ? { ...p, log: (p.log || []).filter((n) => n.id !== note.id) } : p))
    )
  }

  const start = (person, task) =>
    setPeople((list) => startTaskFor(list, person.id, task.id))

  const stop = (person, task) =>
    setPeople((list) =>
      list.map((p) =>
        p.id === person.id
          ? { ...p, tasks: p.tasks.map((t) => (t.id === task.id ? stopTimer(t) : t)) }
          : p
      )
    )

  const toggleTimes = (taskId) =>
    setOpenTimes((prev) => {
      const next = new Set(prev)
      next.has(taskId) ? next.delete(taskId) : next.add(taskId)
      return next
    })

  /** A row typed in by hand, for work done away from the keyboard. */
  const addEntry = (person, task) =>
    updateTask(person.id, task.id, {
      entries: [...task.entries, { ...blankEntry(), id: newId('en'), start: new Date().toISOString() }]
    })

  const updateEntry = (person, task, entryId, patch) =>
    updateTask(person.id, task.id, {
      entries: task.entries.map((e) => (e.id === entryId ? { ...e, ...patch } : e))
    })

  const removeEntry = (person, task, entryId) =>
    updateTask(person.id, task.id, { entries: task.entries.filter((e) => e.id !== entryId) })

  /** Drag and drop: onto another task to place it, onto a card to reassign. */
  const dropOnTask = (toPersonId, targetTaskId, after) => {
    if (!drag) return
    setPeople((list) => moveTaskTo(list, drag.taskId, toPersonId, targetTaskId, after))
    setDrag(null)
  }

  const dropOnPerson = (toPersonId) => {
    if (!drag) return
    setPeople((list) => moveTaskTo(list, drag.taskId, toPersonId))
    setDrag(null)
  }

  /** Alt+↑ / Alt+↓ on the handle, for moving a task without a mouse. */
  const nudgeTask = (person, task, delta) => {
    const order = sortTasks(person.tasks)
    const at = order.findIndex((t) => t.id === task.id)
    const target = order[at + delta]
    if (!target) return
    setPeople((list) => moveTaskTo(list, task.id, person.id, target.id, delta > 0))
  }

  const toggleLog = (personId) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      next.has(personId) ? next.delete(personId) : next.add(personId)
      return next
    })


  /**
   * A new sprint comes pre-filled with the next window — Thursday to the
   * following Wednesday — and the name that matches its month, so the usual case
   * needs no typing at all. Everything stays editable.
   */
  // "+ Add sprint" opens a small form for the name and dates before anything is created.
  const [newSprint, setNewSprint] = useState(null)
  const [sprintSaving, setSprintSaving] = useState(false)
  const [sprintSaveError, setSprintSaveError] = useState('')
  const addSprint = () => { setSprintSaveError(''); setNewSprint(nextSprintWindow(sprints)) }
  const createSprint = async (e) => {
    e.preventDefault()
    if (sprintSaving || !newSprint || !newSprint.name.trim() || (newSprint.start && newSprint.end && newSprint.end < newSprint.start)) return
    if (newSprint.id) {
      setSprintSaving(true)
      setSprintSaveError('')
      try {
        await saveSprint(newSprint.id, { name: newSprint.name.trim(), start: newSprint.start, end: newSprint.end })
        setNewSprint(null)
      } catch (error) {
        setSprintSaveError(error.message || 'Could not save sprint dates. Please retry.')
      } finally { setSprintSaving(false) }
      return
    }
    const sprint = { ...blankSprint(), id: newId('sp'), name: newSprint.name.trim(), start: newSprint.start, end: newSprint.end }
    setSprints((list) => [...list, sprint])
    setSprintId(sprint.id)
    setNewSprint(null)
  }
  useEffect(() => {
    if (!newSprint) return undefined
    const onKey = (e) => e.key === 'Escape' && !sprintSaving && setNewSprint(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [newSprint !== null, sprintSaving])


  /** Deleting a sprint keeps its tasks: they drop back into the backlog. */
  // Delete sprint opens a list of every sprint to tick; the open sprint starts ticked.
  const [deletingIds, setDeletingIds] = useState(null)
  const [deleteMenu, setDeleteMenu] = useState(false)
  const removeSprint = (sprint) => {
    setDeleteMenu(false)
    setDeletingIds(new Set([sprint.id]))
  }
  const toggleDeleting = (id) =>
    setDeletingIds((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const confirmRemoveSprints = () => {
    const ids = deletingIds
    setDeletingIds(null)
    if (!ids || !ids.size) return
    const left = sprints.filter((s) => !ids.has(s.id))
    setSprints(left)
    setPeople((list) => pruneSprintIds(list, left))
    setSprintId(null)
  }
  useEffect(() => {
    if (!deletingIds) return undefined
    const onKey = (e) => e.key === 'Escape' && setDeletingIds(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deletingIds !== null])

  const toggleStatus = (status) =>
    setView((v) => ({
      ...v,
      statuses: v.statuses.includes(status)
        ? v.statuses.filter((s) => s !== status)
        : [...v.statuses, status]
    }))

  const today = todayISO()
  const backlogCount = useMemo(() => sprintStats(displayPeople, BACKLOG), [displayPeople])
  const [sprintMenu, setSprintMenu] = useState(false)
  const sprintMenuButton = useRef(null)
  const sprintMenuList = useRef(null)
  const [sprintMenuPosition, setSprintMenuPosition] = useState(null)
  useLayoutEffect(() => {
    if (!sprintMenu) return
    const position = () => {
      const rect = sprintMenuButton.current?.getBoundingClientRect()
      if (!rect) return
      const below = window.innerHeight - rect.bottom - 14
      const above = rect.top - 14
      const opensUp = below < 240 && above > below
      const width = Math.min(280, window.innerWidth - 16)
      setSprintMenuPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        width,
        minWidth: 0,
        maxHeight: Math.max(0, Math.min(340, opensUp ? above : below)),
        top: opensUp ? 'auto' : rect.bottom + 6,
        bottom: opensUp ? window.innerHeight - rect.top + 6 : 'auto'
      })
    }
    const onScroll = (event) => {
      if (!sprintMenuList.current?.contains(event.target)) position()
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setSprintMenu(false)
        sprintMenuButton.current?.focus()
      }
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [sprintMenu])
  // Newest first; the latest one gets its own chip, the rest live in the list.
  const sortedSprints = useMemo(
    () => [...sprints].sort((a, b) => (b.start || '').localeCompare(a.start || '')),
    [sprints]
  )
  const currentSprint = sortedSprints.find((s) => isCurrentSprint(s)) || null
  const latestSprint = currentSprint || sortedSprints[0] || null
  // The chip follows the selection; All sprints remains the picker label.
  const pinnedSprint = selected || latestSprint
  const defaultSprintChosen = useRef(false)
  useEffect(() => {
    if (store.loading || activeTab !== 'scrum' || !sprints.length || defaultSprintChosen.current) return
    defaultSprintChosen.current = true
    setView((v) => ({ ...v, sprintId: latestSprint?.id ?? null }))
  }, [store.loading, activeTab, sprints.length, latestSprint?.id, setView])
  const allCount = useMemo(() => displayPeople.reduce((n, person) => n + person.tasks.length, 0), [displayPeople])
  const menuLabel = {
    text: view.sprintId === BACKLOG ? 'Backlog' : 'All sprints',
    active: view.sprintId === null || view.sprintId === BACKLOG
  }
  const left = selected ? daysLeft(selected) : null

  return (
    <>
      <TabStats id="scrum">
        {(displayPeople.length > 0 || sprints.length > 0) && (
          <div className="stats">
            <div>
              <span>{stats.people}</span>
              <small>people</small>
            </div>
            {SCRUM_STATUSES.map((status) => (
              <div key={status} className={`stat-${status.toLowerCase().replace(/\s+/g, '-')}`}>
                <span>{stats[status]}</span>
                <small>{status.toLowerCase()}</small>
              </div>
            ))}
          </div>
        )}

      </TabStats>

      <div className="scrum-toolbar">
      <section className="sprint-bar">
        <span className="filter-caption">Sprint</span>
        <div className="chips">
          {pinnedSprint && (
            <button
              type="button"
              className={`chip${view.sprintId === pinnedSprint.id ? ' on' : ''}${isCurrentSprint(pinnedSprint) ? ' current' : ''}`}
              onClick={() => setSprintId(pinnedSprint.id)}
              title={`${isCurrentSprint(pinnedSprint) ? 'Current' : 'Selected'} sprint · ${sprintRange(pinnedSprint)}`}
            >
              {sprintLabel(pinnedSprint, sprints.indexOf(pinnedSprint))}
            </button>
          )}
          <div className="sprint-menu">
            <button
              type="button"
              ref={sprintMenuButton}
              className={`chip sprint-menu-button${menuLabel.active ? ' on' : ''}`}
              aria-haspopup="listbox"
              aria-expanded={sprintMenu}
              onClick={() => setSprintMenu((open) => !open)}
              title="Choose any sprint, all sprints or the backlog"
            >
              {menuLabel.text} ▾
            </button>
            {sprintMenu && sprintMenuPosition && createPortal(
              <div className="pm-root sprint-menu-layer">
                <div className="sprint-menu-backdrop" onClick={() => setSprintMenu(false)} />
                <ul ref={sprintMenuList} className="sprint-menu-list sprint-menu-floating" style={sprintMenuPosition} role="listbox" aria-label="Sprints">
                  {[
                    { id: null, label: 'All sprints', count: allCount, hint: 'Every sprint and the backlog' },
                    ...sortedSprints.map((sprint) => ({
                      id: sprint.id,
                      label: sprintLabel(sprint, sprints.indexOf(sprint)),
                      count: sprintStats(people, sprint.id).total,
                      hint: sprintRange(sprint),
                      current: isCurrentSprint(sprint)
                    })),
                    { id: BACKLOG, label: 'Backlog', count: backlogCount.total, hint: 'Tasks that are not in a sprint yet' }
                  ].map((option) => (
                    <li key={String(option.id)} role="option" aria-selected={view.sprintId === option.id}>
                      <button
                        type="button"
                        className={view.sprintId === option.id ? 'on' : undefined}
                        title={option.hint}
                        onClick={() => {
                          setSprintId(option.id)
                          setSprintMenu(false)
                        }}
                      >
                        <span>
                          {option.current && <span className="dot" aria-hidden="true">● </span>}
                          {option.label}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>, document.body
            )}
          </div>
        </div>
        <div className="spacer" />
        <button type="button" onClick={addSprint}>
          + Add sprint
        </button>
        <button
          type="button"
          disabled={!selected}
          title={selected ? 'Change the selected sprint name and dates' : 'Select a sprint to edit its dates'}
          onClick={() => {
            setSprintSaveError('')
            if (selected) setNewSprint({
            id: selected.id,
            name: selected.name || '',
            start: selected.start || '',
            end: selected.end || ''
          })
          }}
        >
          Edit sprint dates
        </button>
        <button type="button" className="danger-text" disabled={!sprints.length} onClick={() => (selected ? removeSprint(selected) : (setDeleteMenu(false), setDeletingIds(new Set())))}>
          Delete sprint
        </button>
        {selected && selected.start && selected.end && (
          <span className="sprint-info muted" title="Sprint start and end">
            {sprintRange(selected)}
          </span>
        )}
      </section>

      <section className="controls board-controls">
        <label className="grow-input">
          Search
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="filter people or tasks"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={view.hideDone}
            onChange={(e) => setView((v) => ({ ...v, hideDone: e.target.checked }))}
          />
          Hide done
        </label>
        <label className="note-day">
          Notes for
          <span>
            <input
              type="date"
              value={day}
              max={todayISO()}
              onChange={(e) => setDay(e.target.value || todayISO())}
            />
            {day !== todayISO() && (
              <button type="button" className="link" onClick={() => setDay(todayISO())}>
                today
              </button>
            )}
          </span>
        </label>
        <div className="spacer" />
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={!displayPeople.length}
          title="Add one task, or paste a list of them"
        >
          + Add task
        </button>
        <button
          type="button"
          onClick={() => setMailing(true)}
          disabled={!displayPeople.length}
          title="Preview and email every tester's notes for the day"
        >
          ✉ Send Email
        </button>
        <button type="button" className="primary" onClick={() => setSeating(true)}>
          + Add person
        </button>
      </section>
      </div>

      <BoardSaveStatus />
      {store.migrated > 0 && (
        <p className="warn">
          Moved {store.migrated} person(s) that were stored in this browser into the database.
        </p>
      )}

      {!displayPeople.length ? (
        <p className="empty">
          No one on the board yet — <strong>+ Add person</strong> starts it off, and{' '}
          <strong>+ Add sprint</strong> gives their tasks a sprint to sit in.
        </p>
      ) : !visible.length ? (
        <p className="empty">No people or tasks match the current sprint, status filter or search.</p>
      ) : (
        <div className={`scrum-board${focusId ? ' focused' : ''}`}>
          {(focusId ? visible.filter(({ person }) => person.id === focusId) : visible).map(
            ({ person, tasks }) => {
            const s = personStats(person)
            // Collapsed, a card shows the one task that is actually moving; the
            // expand button opens the rest.
            const cardOpen = focusId === person.id
            // In Progress first, then the order tasks were dragged into; a
            // collapsed card shows whichever task that puts on top.
            const order = sortTasks(tasks)
            const shownTasks = cardOpen ? order : order.slice(0, 1)
            const hidden = order.length - shownTasks.length
            return (
              <section
                className={`person-card${drag && drag.overPersonId === person.id ? ' drop-target' : ''}${
                  me && me.id === person.id ? ' is-me' : ''
                }`}
                key={person.id}
                onDragOver={(e) => {
                  if (!drag) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setDrag((d) => (d ? { ...d, overPersonId: person.id, overTaskId: null } : d))
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  dropOnPerson(person.id)
                }}
              >
                <div className="person-head">
                  <input
                    className="cell-input person-name"
                    data-person-input={person.id}
                    value={person.name}
                    placeholder="Name"
                    onChange={(e) => updatePerson(person.id, { name: e.target.value })}
                  />
                  <span className="person-head-actions">
                    <button
                      type="button"
                      className={`icon${focusId === person.id ? ' on' : ''}`}
                      title={
                        focusId === person.id
                          ? 'Back to the whole board'
                          : `Show only ${person.name.trim() || 'this person'} and all their tasks`
                      }
                      onClick={() => setFocusId(focusId === person.id ? null : person.id)}
                    >
                      {focusId === person.id ? '⤡' : '⤢'}
                    </button>
                    <button
                      type="button"
                      className="danger"
                      title="Remove this person"
                      onClick={() => removePerson(person)}
                    >
                      ✕
                    </button>
                  </span>
                  <span className="person-tally">
                    {s.open} ongoing
                    {s['In Progress'] > 0 ? ` · ${s['In Progress']} in progress` : ''}
                    {s.Blocked > 0 ? ` · ${s.Blocked} blocked` : ''}
                    {s.done > 0 ? ` · ${s.done} done` : ''}
                  </span>
                </div>

                {(() => {
                  // The board is about the day being looked at, so that is the
                  // note on the card. The rest is history: a click away rather
                  // than three lines down every card, and nothing is deleted.
                  const all = sortedLog(person)
                  const onDay = all.filter((n) => n.date === day)
                  const earlier = all.filter((n) => n.date !== day)
                  const logOpen = expanded.has(person.id)
                  const shown = logOpen ? [...onDay, ...earlier] : onDay
                  const hasToday = onDay.length > 0
                  return (
                    <div className="daily-log">
                      <div className="log-head">
                        <span>Daily notes</span>
                        <button
                          type="button"
                          className="link"
                          onClick={() => addNote(person)}
                          title={`Write the note for ${noteDateLabel(day, today)}`}
                        >
                          {hasToday ? 'edit' : '+'} {noteDateLabel(day, today)}
                        </button>
                      </div>
                      {!shown.length ? (
                        <p className="person-empty">
                          {earlier.length
                            ? `Nothing noted ${noteDateLabel(day, today)}.`
                            : 'No notes yet.'}
                        </p>
                      ) : (
                        <ul className="log-list">
                          {shown.map((note) => (
                            <li
                              key={note.id}
                              className={`note${note.date === day ? ' today' : ''}`}
                            >
                              <input
                                className="note-date"
                                type="date"
                                value={note.date}
                                max={todayISO()}
                                title={noteDateLabel(note.date, today)}
                                onChange={(e) =>
                                  updateNote(person.id, note.id, { date: e.target.value || day })
                                }
                              />
                              <input
                                className="cell-input note-text"
                                data-note-input={note.id}
                                value={note.text}
                                placeholder={`what happened ${noteDateLabel(note.date, today)}`}
                                onChange={(e) => updateNote(person.id, note.id, { text: e.target.value })}
                              />
                              <button
                                type="button"
                                className="danger"
                                title="Delete this note"
                                onClick={() => removeNote(person.id, note)}
                              >
                                ✕
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {earlier.length > 0 && (
                        <button type="button" className="link" onClick={() => toggleLog(person.id)}>
                          {logOpen
                            ? `show only ${noteDateLabel(day, today)}`
                            : `${earlier.length} earlier note(s)`}
                        </button>
                      )}
                    </div>
                  )
                })()}

                {!tasks.length ? (
                  <p className="person-empty">
                    {person.tasks.length
                      ? 'Nothing here in this view.'
                      : 'No tasks yet.'}
                  </p>
                ) : (
                  <ul className="task-list">
                    {shownTasks.map((task) => (
                      <li
                        key={task.id}
                        draggable={drag?.armed === task.id}
                        className={[
                          'task',
                          task.status.toLowerCase().replace(/\s+/g, '-'),
                          task.featureId ? 'linked' : '',
                          drag?.taskId === task.id ? 'dragging' : '',
                          drag?.overTaskId === task.id && drag?.taskId !== task.id
                            ? `drop-target ${drag.after ? 'after' : 'before'}`
                            : ''
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', task.id)
                          setDrag({
                            taskId: task.id,
                            armed: task.id,
                            overTaskId: null,
                            overPersonId: null,
                            after: false
                          })
                        }}
                        onDragOver={(e) => {
                          if (!drag) return
                          e.preventDefault()
                          e.stopPropagation()
                          e.dataTransfer.dropEffect = 'move'
                          const box = e.currentTarget.getBoundingClientRect()
                          const after = e.clientY > box.top + box.height / 2
                          setDrag((d) =>
                            d ? { ...d, overTaskId: task.id, overPersonId: null, after } : d
                          )
                        }}
                        onDrop={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          dropOnTask(person.id, task.id, drag?.after)
                        }}
                        onDragEnd={() => setDrag(null)}
                      >
                        <div className="task-row">
                          <button
                            type="button"
                            className="drag-handle"
                            title="Drag to reorder or move to someone else — or Alt+↑ / Alt+↓"
                            aria-label={`Move ${task.title || 'task'}`}
                            onMouseDown={() =>
                              setDrag({
                                taskId: null,
                                armed: task.id,
                                overTaskId: null,
                                overPersonId: null,
                                after: false
                              })
                            }
                            onMouseUp={() => setDrag((d) => (d?.taskId ? d : null))}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowUp' && e.altKey) {
                                e.preventDefault()
                                nudgeTask(person, task, -1)
                              }
                              if (e.key === 'ArrowDown' && e.altKey) {
                                e.preventDefault()
                                nudgeTask(person, task, 1)
                              }
                            }}
                          >
                            ⠿
                          </button>
                          <select
                            className={pillClass(task.status)}
                            value={task.status}
                            title="Status"
                            onChange={(e) => updateTask(person.id, task.id, { status: e.target.value })}
                          >
                            {SCRUM_STATUSES.map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                          <input
                            className="cell-input task-title"
                            data-task-input={task.id}
                            value={task.title}
                            placeholder="What is being worked on"
                            onChange={(e) => updateTask(person.id, task.id, { title: e.target.value })}
                          />
                          {(() => {
                            const running = isRunning(task)
                            const logged = spentHours(task, now)
                            return (
                              <>
                                <button
                                  type="button"
                                  className={`timer${running ? ' on' : ''}`}
                                  title={
                                    running
                                      ? 'Stop the clock and record the end time'
                                      : 'Start the clock on this task'
                                  }
                                  onClick={() => (running ? stop(person, task) : start(person, task))}
                                >
                                  {running ? `⏹ ${elapsedLabel(runningEntry(task), now)}` : '▶'}
                                </button>
                                <button
                                  type="button"
                                  className={`logged${task.entries.length ? ' has' : ''}`}
                                  title={`${task.entries.length} time entr(y/ies) — click to list them`}
                                  onClick={() => toggleTimes(task.id)}
                                >
                                  ⏱ {logged ? `${logged}h` : '—'}
                                </button>
                              </>
                            )
                          })()}
                          <button
                            type="button"
                            className="danger"
                            title="Delete task"
                            onClick={() => removeTask(person.id, task)}
                          >
                            ✕
                          </button>
                        </div>
                        <div className="task-row">
                          <select
                            className="task-select"
                            value={task.sprintId}
                            title="Sprint"
                            onChange={(e) => updateTask(person.id, task.id, { sprintId: e.target.value })}
                          >
                            <option value={BACKLOG}>Backlog</option>
                            {sprints.map((sprint, i) => (
                              <option key={sprint.id} value={sprint.id}>
                                {sprintLabel(sprint, i)}
                              </option>
                            ))}
                          </select>
                          <select
                            className="task-select"
                            value={person.id}
                            title="Assigned to"
                            onChange={(e) => reassign(task.id, e.target.value)}
                          >
                            {displayPeople.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name.trim() || 'unnamed'}
                              </option>
                            ))}
                          </select>
                          <input
                            className="cell-input task-notes"
                            value={toPlainText(task.notes)}
                            readOnly={isHtml(task.notes)}
                            title={isHtml(task.notes) ? 'Formatted description. Open the task to edit it.' : undefined}
                            placeholder="notes — blockers, links, next step"
                            onChange={(e) => updateTask(person.id, task.id, { notes: e.target.value })}
                          />
                        </div>
                        {openTimes.has(task.id) && (
                          <div className="time-entries">
                            {task.entries.map((entry) => (
                              <div className="time-entry" key={entry.id}>
                                <input
                                  type="datetime-local"
                                  value={toLocalInput(entry.start)}
                                  title="Started"
                                  onChange={(e) =>
                                    updateEntry(person, task, entry.id, {
                                      start: fromLocalInput(e.target.value)
                                    })
                                  }
                                />
                                <input
                                  type="datetime-local"
                                  value={toLocalInput(entry.end)}
                                  title={entry.end ? 'Finished' : 'Still running'}
                                  onChange={(e) =>
                                    updateEntry(person, task, entry.id, {
                                      end: fromLocalInput(e.target.value)
                                    })
                                  }
                                />
                                <input
                                  className="cell-input"
                                  value={entry.note}
                                  placeholder="what this stretch was"
                                  onChange={(e) =>
                                    updateEntry(person, task, entry.id, { note: e.target.value })
                                  }
                                />
                                <span className="entry-hours">
                                  {entry.end ? `${entryHours(entry)}h` : 'running'}
                                </span>
                                <button
                                  type="button"
                                  className="danger"
                                  title="Delete this time entry"
                                  onClick={() => removeEntry(person, task, entry.id)}
                                >
                                  ✕
                                </button>
                              </div>
                            ))}
                            <div className="time-entry-foot">
                              <button type="button" className="add-task" onClick={() => addEntry(person, task)}>
                                + Add time entry
                              </button>
                              <span className="muted">
                                {task.entries.length} entr{task.entries.length === 1 ? 'y' : 'ies'} ·{' '}
                                {trackedHours(task, now)}h logged
                              </span>
                            </div>
                          </div>
                        )}

                      </li>
                    ))}
                  </ul>
                )}

                {hidden > 0 && (
                  <button
                    type="button"
                    className="more-tasks"
                    onClick={() => setFocusId(person.id)}
                    title={`Show all ${tasks.length} of their tasks`}
                  >
                    ⤢ {hidden} more task(s) — expand
                  </button>
                )}

                <button type="button" className="add-task" onClick={() => addTask(person)}>
                  + Add task
                  {selected ? ` to ${sprintLabel(selected, selectedIndex)}` : ''}
                </button>
              </section>
            )
            }
          )}
        </div>
      )}

      {seating && (
        <AddPerson
          people={people}
          onAdd={seatPerson}
          onClose={() => setSeating(false)}
        />
      )}

      {newSprint && (
        <div className="confirm-backdrop" onMouseDown={(e) => !sprintSaving && e.target === e.currentTarget && setNewSprint(null)}>
          <form className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="new-sprint-title" onSubmit={createSprint}>
            <h2 id="new-sprint-title">{newSprint.id ? 'Edit sprint' : 'Add sprint'}</h2>
            <fieldset className="sprint-form" disabled={sprintSaving} style={{border:0, padding:0, margin:0, minWidth:0}}>
              <label>
                Sprint name
                <input autoFocus required value={newSprint.name} onChange={(e) => setNewSprint((n) => ({ ...n, name: e.target.value }))} />
              </label>
              <div className="sprint-form-dates">
                <label>
                  Starts
                  <input
                    type="date"
                    required
                    value={newSprint.start}
                    onChange={(e) => {
                      const start = e.target.value
                      setNewSprint((n) => ({
                        ...n,
                        name: !n.id && start && n.start && n.name === sprintNameFor(n.start) ? sprintNameFor(start) : n.name,
                        start,
                        end: start && (!n.end || n.end < start) ? addDays(start, SPRINT_DAYS - 1) : n.end
                      }))
                    }}
                  />
                </label>
                <label>
                  Ends
                  <input type="date" required min={newSprint.start || undefined} max="2999-12-31" value={newSprint.end} onChange={(e) => setNewSprint((n) => ({ ...n, end: e.target.value }))} />
                </label>
              </div>
              {newSprint.start && newSprint.end && newSprint.end < newSprint.start && <p className="confirm-warn">The end date must be on or after the start date.</p>}
            </fieldset>
            {sprintSaveError && <p className="confirm-warn" role="alert">{sprintSaveError}</p>}
            <div className="confirm-actions">
              <button type="button" disabled={sprintSaving} onClick={() => setNewSprint(null)}>Cancel</button>
              <button type="submit" className="primary" disabled={sprintSaving}>{sprintSaving ? 'Saving…' : newSprint.id ? 'Save' : 'Create sprint'}</button>
            </div>
          </form>
        </div>
      )}
      {deletingIds && (() => {
        const rows = sortedSprints.map((sprint) => ({ sprint, stats: sprintStats(people, sprint.id) }))
        const chosen = rows.filter((r) => deletingIds.has(r.sprint.id))
        const tasks = chosen.reduce((n, r) => n + r.stats.total, 0)
        return (
          <div className="confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDeletingIds(null)}>
            <div className="confirm-dialog sprint-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="del-sprint-title">
              <div className="confirm-icon" aria-hidden="true">!</div>
              <h2 id="del-sprint-title">Delete sprints</h2>
              <div className="sprint-delete-picker">
                <button
                  type="button"
                  className="sprint-delete-toggle"
                  aria-haspopup="listbox"
                  aria-expanded={deleteMenu}
                  onClick={() => setDeleteMenu((open) => !open)}
                >
                  <span>
                    {chosen.length
                      ? chosen.length === 1
                        ? sprintLabel(chosen[0].sprint, sprints.indexOf(chosen[0].sprint))
                        : `${chosen.length} sprints selected`
                      : 'Select sprints to delete'}
                  </span>
                  <span aria-hidden="true">▾</span>
                </button>
                {deleteMenu && (
                  <ul className="sprint-delete-list" role="listbox" aria-multiselectable="true" aria-label="Sprints">
                    {rows.length > 1 && (
                      <li>
                        <label>
                          <input
                            type="checkbox"
                            checked={chosen.length === rows.length}
                            onChange={(e) => setDeletingIds(new Set(e.target.checked ? rows.map((r) => r.sprint.id) : []))}
                          />
                          <span className="sprint-delete-name">Select all</span>
                          <span className="muted" />
                          <span className="muted">{rows.length} sprints</span>
                        </label>
                      </li>
                    )}
                    {rows.map(({ sprint, stats }) => (
                      <li key={sprint.id} role="option" aria-selected={deletingIds.has(sprint.id)}>
                        <label>
                          <input type="checkbox" checked={deletingIds.has(sprint.id)} onChange={() => toggleDeleting(sprint.id)} />
                          <span className="sprint-delete-name">
                            {sprintLabel(sprint, sprints.indexOf(sprint))}
                            {isCurrentSprint(sprint) && <span className="ck-flag">current</span>}
                          </span>
                          <span className="muted">{sprintRange(sprint)}</span>
                          <span className="muted">{stats.total} task(s)</span>
                        </label>
                      </li>
                    ))}
                    {!rows.length && <li className="muted">There are no sprints.</li>}
                  </ul>
                )}
              </div>
              {chosen.length > 0 && (
                <p className="confirm-warn">
                  {chosen.length} sprint(s) will be deleted.{tasks > 0 ? <> Their <strong>{tasks} task(s)</strong> will move to the backlog and lose their sprint.</> : ' They have no tasks.'} This cannot be undone.
                </p>
              )}
              <div className="confirm-actions">
                <button type="button" autoFocus onClick={() => setDeletingIds(null)}>Cancel</button>
                <button type="button" className="danger-solid" disabled={!chosen.length} onClick={confirmRemoveSprints}>
                  {chosen.length ? `Delete ${chosen.length} sprint${chosen.length === 1 ? '' : 's'}` : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}
      {mailing && <PlanningSummaryDialog mode="standup" onClose={() => setMailing(false)} />}

      {adding && (
        <AddTasks
          people={displayPeople}
          sprints={sprints}
          sprintId={view.sprintId === null ? BACKLOG : view.sprintId}
          onAdd={addTasks}
          onClose={() => setAdding(false)}
        />
      )}


      {displayPeople.length > 0 && (
        <div className="grid-footer">
          <button type="button" onClick={() => setSeating(true)}>
            + Add person
          </button>
          <span className="muted">
            {view.sprintId === null
              ? 'Every sprint'
              : selected
                ? `${sprintLabel(selected, selectedIndex)} · ${sprintRange(selected)}`
                : 'Backlog'}{' '}
            · {visible.reduce((n, v) => n + v.tasks.length, 0)} of {stats.tasks} task(s) ·{' '}
            {visible.length} of {displayPeople.length} people
            {focusId && (
              <>
                {' · '}
                <button type="button" className="link" onClick={() => setFocusId(null)}>
                  back to the whole board
                </button>
              </>
            )}
          </span>
        </div>
      )}
    </>
  )
}
