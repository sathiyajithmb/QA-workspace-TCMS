import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeTask, touchTask, startTimer, stopTimer, spentHours, spentIn, estimateIn, movedOnHours,
  timeTotals, planningRows, pruneSprintIds, BACKLOG
} from '../src/pm/lib/scrum.js'
import { reconcileTracker } from '../src/pm/lib/trackerSync.js'

const task = (extra = {}) => normalizeTask({ id: 't1', title: 'Login', sprintId: 's1', estimate: 8, spent: 3, ...extra })
const hour = (n) => new Date(Date.UTC(2026, 0, 5, 9 + n)).toISOString()
const person = (tasks) => ({ id: 'p1', name: 'Ann', email: '', role: '', deleted: false, tasks, log: [] })

test('an existing task keeps its hours as the hours of the sprint it is in', () => {
  const t = task()
  assert.equal(estimateIn(t, 's1'), 8)
  assert.equal(spentIn(t, 's1'), 3)
  assert.equal(spentHours(t), 3)
  assert.equal(estimateIn(t, 's2'), 0)
})

test('moving a task to another sprint keeps the old sprint hours and starts the new one clean', () => {
  const moved = touchTask(task(), { sprintId: 's2' })
  assert.equal(moved.estimate, 0)
  assert.equal(spentHours(moved), 0)
  assert.equal(estimateIn(moved, 's1'), 8)
  assert.equal(spentIn(moved, 's1'), 3)
  // estimating the new sprint leaves the old one alone
  const planned = touchTask(moved, { estimate: 5 })
  assert.equal(estimateIn(planned, 's2'), 5)
  assert.equal(estimateIn(planned, 's1'), 8)
  // and moving back finds the first sprint's hours again
  const back = touchTask(planned, { sprintId: 's1' })
  assert.equal(back.estimate, 8)
  assert.equal(spentHours(back), 3)
  assert.equal(estimateIn(back, 's2'), 5)
})

test('hours planned in the backlog travel into the first sprint', () => {
  const t = task({ sprintId: BACKLOG, estimate: 4, spent: 1 })
  const moved = touchTask(t, { sprintId: 's1' })
  assert.equal(moved.estimate, 4)
  assert.equal(spentHours(moved), 1)
  assert.deepEqual(moved.sprintHours, {})
})

test('logged time is counted in the sprint it was worked in', () => {
  let t = task({ spent: 0, estimate: 6 })
  t = startTimer(t, hour(0))
  t = stopTimer(t, hour(2))
  assert.equal(t.entries[0].sprintId, 's1')
  assert.equal(spentIn(t, 's1'), 2)
  t = touchTask(t, { sprintId: 's2' })
  assert.equal(spentHours(t), 0)
  assert.equal(spentIn(t, 's1'), 2)
  t = startTimer(t, hour(3))
  t = stopTimer(t, hour(4))
  assert.equal(spentHours(t), 1)
  assert.equal(spentIn(t, 's1'), 2)
})

test('time logged in the backlog moves with the task into its first sprint', () => {
  let t = task({ sprintId: BACKLOG, spent: 0 })
  t = startTimer(t, hour(0))
  t = stopTimer(t, hour(1))
  t = touchTask(t, { sprintId: 's1' })
  assert.equal(spentHours(t), 1)
})

test('entries saved before hours were per sprint belong to the task sprint', () => {
  const t = normalizeTask({ id: 'x', sprintId: 's9', entries: [{ id: 'e', start: hour(0), end: hour(2) }] })
  assert.equal(t.entries[0].sprintId, 's9')
  assert.equal(spentHours(t), 2)
})

test('planning totals are the sprint\'s own, and moved-on hours are counted apart', () => {
  const stays = task({ id: 'a', estimate: 5, spent: 2 })
  const left = touchTask(task({ id: 'b', estimate: 8, spent: 3 }), { sprintId: 's2', estimate: 6 })
  const people = [person([stays, left])]
  const s1 = timeTotals(planningRows(people, 's1'))
  assert.equal(s1.estimate, 5)
  assert.equal(s1.spent, 2)
  const s2 = timeTotals(planningRows(people, 's2'))
  assert.equal(s2.estimate, 6)
  assert.equal(s2.spent, 0)
  assert.deepEqual(movedOnHours(people, 's1'), { tasks: 1, estimate: 8, spent: 3 })
  assert.equal(movedOnHours(people, 's2').tasks, 0)
})

test('deleting a sprint turns its hours into the backlog\'s', () => {
  let t = task({ spent: 0 })
  t = startTimer(t, hour(0))
  t = stopTimer(t, hour(2))
  const [kept] = pruneSprintIds([person([t])], []).at(0).tasks
  assert.equal(kept.sprintId, BACKLOG)
  assert.equal(spentHours(kept), 2)
  assert.equal(kept.estimate, 8)
})

test('the tracker row keeps the hours of its own sprint after the task moves on', () => {
  const item = { id: 7, item_id: 'ITEM-01', task: 'Login', tester: 'Ann', status: 'In Progress', estimated_hours: 8, actual_hours: 3, defects: 0, test_cases: 0, release: '', archived: false, updated_at: 'x', board_task_id: 't1' }
  const trackerSprints = [{ id: 11, name: 'Sprint 1' }]
  const sprints = [{ id: 's1', name: 'Sprint 1' }, { id: 's2', name: 'Sprint 2' }]
  const linked = { ...task({ trackerId: 'ri_7' }), trackerBase: '' }
  const first = reconcileTracker([person([linked])], sprints, trackerSprints, { 11: [item] })
  const synced = first.people[0].tasks[0]
  const moved = touchTask(synced, { sprintId: 's2' })
  const second = reconcileTracker([person([moved])], sprints, trackerSprints, { 11: [item] })
  assert.equal(second.pushes.length, 0, 'moving to another sprint must not rewrite the old sprint\'s tracker row')
  const kept = second.people[0].tasks[0]
  assert.equal(estimateIn(kept, 's1'), 8)
  assert.equal(kept.estimate, 0)
})
