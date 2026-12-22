import { blankPerson, blankTask, estimateIn, hasEntriesIn, hours, hoursPatch, newId, spentIn } from './scrum.js'
import { toPlainText } from './richText.js'

/**
 * The Overview's sprint tracker (sprints and their tasks from the CSV import or
 * the Add task form) and the Scrum / Planning board are two stores. This keeps
 * them showing the same work for the tasks they share, so "Sprint 23 - Demo"
 * reads the same on both pages.
 *
 * A board task that came from the tracker carries `trackerId` and `trackerBase`,
 * a fingerprint of the shared fields as they were at the last sync. Comparing
 * it with both sides says who changed what:
 *   - only the board changed   → the change is sent to the tracker,
 *   - only the tracker changed → the board takes it,
 *   - both changed             → the tracker wins.
 */

const TO_BOARD = { completed: 'Done', closed: 'Closed', 'in progress': 'In Progress', blocked: 'Blocked' }
const TO_TRACKER = { Done: 'Completed', Closed: 'Closed', 'In Progress': 'In Progress', Blocked: 'Blocked', 'To Do': 'Not Started' }
const mapStatus = (status) => TO_BOARD[String(status || '').trim().toLowerCase()] || 'To Do'

const key = (text) => String(text || '').trim().toLowerCase()
const owner = (name) => String(name || '').trim() || 'Unassigned'

/** The fields both sides show, in the board's terms. */
const fieldsOfItem = (item) => ({
  title: String(item.task || '').trim(),
  status: mapStatus(item.status),
  estimate: hours(item.estimated_hours),
  spent: hours(item.actual_hours),
  issues: Math.max(0, Math.floor(Number(item.defects) || 0)),
  testCases: Math.max(0, Math.floor(Number(item.test_cases) || 0)),
  environment: String(item.release || '').trim(),
  tester: owner(item.tester)
})

/** The title on the board is "S23-01 · Task"; the tracker keeps the two apart. */
const bareTitle = (title) => String(title || '').replace(/^\S+ · /, '').trim()

// `sprintId` is the sprint the tracker row belongs to: a row carries that one sprint's hours,
// which are the task's own only while it is still in that sprint.
const fieldsOfTask = (task, person, sprintId = task.sprintId) => ({
  title: bareTitle(task.title),
  status: task.status,
  estimate: estimateIn(task, sprintId),
  spent: round(spentIn(task, sprintId)),
  issues: task.issues || 0,
  testCases: task.testCases || 0,
  environment: String(task.environment || '').trim(),
  tester: owner(person.name)
})

const round = (n) => Math.round((n || 0) * 100) / 100
const sig = (fields) => JSON.stringify([fields.title, fields.status, fields.estimate, fields.spent, fields.issues, fields.testCases, fields.environment, fields.tester])

/** Earliest and latest dates of a sprint's tasks, as the sprint's own dates. */
function sprintWindow(items) {
  const starts = items.map((i) => i.start_date).filter(Boolean).sort()
  const ends = items.map((i) => i.end_date).filter(Boolean).sort()
  return { start: starts[0] || '', end: ends[ends.length - 1] || starts[starts.length - 1] || '' }
}

const ITEM_KEYS = [
  'item_id', 'start_date', 'task', 'activity', 'tester', 'priority', 'estimated_hours', 'actual_hours',
  'completion_percent', 'end_date', 'status', 'impediment', 'release', 'unplanned_hours', 'test_cases', 'defects', 'comment'
]

/** The tracker row with the board's values laid over it, ready to PUT. */
function itemBody(item, fields) {
  const body = Object.fromEntries(ITEM_KEYS.map((k) => [k, item[k] ?? null]))
  body.task = fields.title
  body.tester = fields.tester === 'Unassigned' ? '' : fields.tester
  body.status = TO_TRACKER[fields.status] || 'Not Started'
  body.estimated_hours = fields.estimate || null
  body.actual_hours = fields.spent || null
  body.defects = fields.issues || null
  body.test_cases = fields.testCases || null
  body.release = fields.environment
  if (fields.status === 'Done' || fields.status === 'Closed') body.completion_percent = 100
  return body
}

export function reconcileTracker(people, sprints, trackerSprints, itemsBySprint) {
  let nextPeople = people
  let nextSprints = sprints
  let changed = false
  const pushes = []
  const creates = []

  const itemsById = new Map()
  for (const sprint of trackerSprints)
    for (const item of itemsBySprint[sprint.id] || []) if (!item.archived) itemsById.set(`ri_${item.id}`, { item, sprint })

  const ensurePerson = (name) => {
    let person = nextPeople.find((p) => key(p.name) === key(name))
    if (!person) {
      person = { ...blankPerson(), id: `pp_tracker_${encodeURIComponent(key(name))}`, name }
      nextPeople = [...nextPeople, person]
    }
    return person
  }
  const patchTask = (personId, taskId, patch) => {
    nextPeople = nextPeople.map((p) =>
      p.id === personId ? { ...p, tasks: p.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) } : p
    )
  }

  // A tracker row made for a board task carries that task's id. If the board copy lost its
  // link (edit or reload while the row was being made), link them again instead of
  // importing the row as a second task.
  const rowOfBoardTask = new Map()
  for (const { item } of itemsById.values()) if (item.board_task_id) rowOfBoardTask.set(item.board_task_id, item)
  const adopted = new Set()

  // ---- tasks already on the board
  const onBoard = new Set()
  for (const person of people) {
    if (person.deleted) {
      for (const task of person.tasks) {
        if (task.trackerId) onBoard.add(task.trackerId)
        else if (rowOfBoardTask.has(task.id)) onBoard.add(`ri_${rowOfBoardTask.get(task.id).id}`)
      }
      continue
    }
    for (const task of person.tasks) {
      if (!task.trackerId && rowOfBoardTask.has(task.id)) {
        const item = rowOfBoardTask.get(task.id)
        onBoard.add(`ri_${item.id}`)
        adopted.add(task.id)
        patchTask(person.id, task.id, { trackerId: `ri_${item.id}`, trackerBase: sig(fieldsOfItem(item)) })
        changed = true
        continue
      }
      if (!task.trackerId) continue
      const entry = itemsById.get(task.trackerId)
      if (!entry) continue // removed or archived in the tracker: leave the board copy alone
      onBoard.add(task.trackerId)
      const { item } = entry
      const theirs = fieldsOfItem(item)
      // The row's hours are those of the row's own sprint, even once the task has moved on.
      const rowSprintId = nextSprints.find((s) => key(s.name) === key(entry.sprint.name))?.id ?? task.sprintId
      const mine = fieldsOfTask(task, person, rowSprintId)
      const base = task.trackerBase
      const tracker = sig(theirs)
      const board = sig(mine)
      if (tracker === board) {
        if (base !== board) {
          patchTask(person.id, task.id, { trackerBase: board })
          changed = true
        }
      } else if (base && board !== base && tracker === base) {
        pushes.push({ itemId: item.id, body: itemBody(item, mine), updatedAt: item.updated_at }) // only the board changed
        patchTask(person.id, task.id, { trackerBase: board })
        changed = true
      } else {
        // the tracker changed (or this is the first look): the board takes it
        const code = item.item_id ? `${item.item_id} · ` : ''
        const patch = {
          title: `${code}${theirs.title}`,
          status: theirs.status,
          issues: theirs.issues,
          testCases: theirs.testCases,
          environment: theirs.environment,
          trackerBase: tracker,
          ...hoursPatch(task, rowSprintId, {
            estimate: theirs.estimate,
            spent: hasEntriesIn(task, rowSprintId) ? undefined : theirs.spent
          })
        }
        if (key(theirs.tester) !== key(person.name)) {
          // a different tester: the task moves to their card
          const target = ensurePerson(theirs.tester)
          nextPeople = nextPeople.map((p) => (p.id === person.id ? { ...p, tasks: p.tasks.filter((t) => t.id !== task.id) } : p))
          nextPeople = nextPeople.map((p) => (p.id === target.id ? { ...p, tasks: [...p.tasks, { ...task, ...patch }] } : p))
        } else {
          patchTask(person.id, task.id, patch)
        }
        changed = true
      }
    }
  }

  // ---- board tasks added in a sprint the tracker also has: they need a tracker row,
  // otherwise Planning (which shows that sprint from the tracker) would never list them.
  const nextCode = new Map()
  for (const person of people) {
    if (person.deleted) continue
    for (const task of person.tasks) {
      if (task.trackerId || adopted.has(task.id) || !String(task.title || '').trim() || !task.sprintId) continue
      const boardSprint = sprints.find((s) => s.id === task.sprintId)
      const trackerSprint = boardSprint && trackerSprints.find((t) => key(t.name) === key(boardSprint.name))
      if (!trackerSprint) continue
      if (!nextCode.has(trackerSprint.id)) {
        const used = (itemsBySprint[trackerSprint.id] || []).map((i) => /^ITEM-(\d+)$/.exec(i.item_id || '')).filter(Boolean).map((m) => Number(m[1]))
        nextCode.set(trackerSprint.id, Math.max(0, ...used) + 1)
      }
      const n = nextCode.get(trackerSprint.id)
      nextCode.set(trackerSprint.id, n + 1)
      const itemId = `ITEM-${String(n).padStart(2, '0')}`
      const fields = fieldsOfTask(task, person)
      const body = itemBody({ item_id: itemId, priority: 'Medium', start_date: new Date().toISOString().slice(0, 10) }, fields)
      body.item_id = itemId
      body.priority = 'Medium'
      body.activity = body.activity || ''
      body.impediment = body.impediment || 'No'
      // what the tester wrote in the board task's notes travels with it
      const writtenNotes = toPlainText(task.notes).split(/\r?\n/).filter((line) => !/^\s*Impediment:/.test(line)).join('\n').trim()
      body.comment = writtenNotes || body.comment || ''
      creates.push({ sprintId: trackerSprint.id, taskId: task.id, itemId, fields, body })
    }
  }

  // ---- tracker tasks not on the board yet
  for (const trackerSprint of trackerSprints) {
    const items = (itemsBySprint[trackerSprint.id] || []).filter((item) => !item.archived)
    const fresh = items.filter((item) => !onBoard.has(`ri_${item.id}`))
    if (!fresh.length) continue

    let sprint = nextSprints.find((s) => key(s.name) === key(trackerSprint.name))
    if (!sprint) {
      const window = sprintWindow(items)
      sprint = { id: `sp_tracker_${trackerSprint.id}`, name: trackerSprint.name, start: window.start, end: window.end, goal: '' }
      nextSprints = [...nextSprints, sprint]
    }
    for (const item of fresh) {
      const fields = fieldsOfItem(item)
      const person = ensurePerson(fields.tester)
      if (person.deleted) continue
      const code = item.item_id ? `${item.item_id} · ` : ''
      const task = {
        ...blankTask(),
        id: `tk_tracker_${item.id}`,
        trackerId: `ri_${item.id}`,
        title: `${code}${fields.title}`,
        status: fields.status,
        notes: [item.comment, item.impediment && `Impediment: ${item.impediment}`].filter(Boolean).join('\n'),
        sprintId: sprint.id,
        estimate: fields.estimate,
        spent: fields.spent,
        issues: fields.issues,
        testCases: fields.testCases,
        environment: fields.environment,
        testResult: fields.status === 'Done' ? 'Passed' : fields.status === 'Blocked' ? 'Blocked' : 'Not Run',
        updatedAt: new Date().toISOString(),
        trackerBase: sig(fields)
      }
      nextPeople = nextPeople.map((p) => (p.id === person.id ? { ...p, tasks: [...p.tasks, task] } : p))
      changed = true
    }
  }
  return { people: nextPeople, sprints: nextSprints, changed, pushes, creates }
}

/** Reads the tracker through the QA API; any failure just means nothing to sync. */
export async function fetchTracker() {
  const get = async (path) => {
    const res = await fetch(`/api/resources${path}`, { credentials: 'include' })
    if (!res.ok) throw new Error(`Server answered ${res.status}`)
    return res.json()
  }
  const trackerSprints = await get('/sprints')
  const itemsBySprint = {}
  await Promise.all(
    trackerSprints.map(async (sprint) => {
      itemsBySprint[sprint.id] = await get(`/sprints/${sprint.id}/items`)
    })
  )
  return { trackerSprints, itemsBySprint }
}

export async function createItem(sprintId, body, boardTaskId) {
  const res = await fetch(`/api/resources/sprints/${sprintId}/items`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(boardTaskId ? { 'X-Board-Task-ID': boardTaskId } : {}) },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw new Error(`Server answered ${res.status}`)
  return res.json()
}

export const trackerSignature = sig

export async function pushItem(itemId, body, updatedAt) {
  const res = await fetch(`/api/resources/items/${itemId}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(updatedAt ? { 'X-Expected-Updated-At': updatedAt } : {}) },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw new Error(`Server answered ${res.status}`)
}

/**
 * Removes board tasks' tracker rows from the tracker. A task that came from (or
 * was sent to) the tracker has a `trackerId` like `ri_12`; deleting only the
 * board copy makes the next sync bring it straight back, because the tracker
 * still lists it. Archiving is the tracker's own way of removing a task, and
 * sync already skips archived rows. Tasks with no tracker row are ignored.
 * Throws if any row could not be archived, so the caller can keep the task.
 */
export async function archiveTrackerItems(trackerIds) {
  const ids = [...new Set((trackerIds || []).filter(Boolean))]
  await Promise.all(
    ids.map(async (trackerId) => {
      const itemId = /^ri_(\d+)$/.exec(String(trackerId))?.[1]
      if (!itemId) return
      const res = await fetch(`/api/resources/items/${itemId}/archive?archived=true`, {
        method: 'PATCH',
        credentials: 'include'
      })
      if (!res.ok) throw new Error(`Server answered ${res.status}`)
    })
  )
}

/** The tracker's own copy of a board sprint, so its tasks have a Tasks page too. */
export async function createTrackerSprint(name) {
  const res = await fetch('/api/resources/sprints', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name })
  })
  if (!res.ok) throw new Error(`Server answered ${res.status}`)
  return res.json()
}
