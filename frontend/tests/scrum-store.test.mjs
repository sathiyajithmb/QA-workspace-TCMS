import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { fetchScrum, initScrum, mirrorScrum, rememberPending, normalizeBoard, persistScrum } from '../src/pm/lib/scrumStore.js'
import { mergeBoard, BoardConflict } from '../src/pm/lib/boardMerge.js'

const storage = () => {
  const values = new Map()
  return { getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,String(value)), removeItem: key => values.delete(key), keys: () => [...values.keys()] }
}
const board = () => ({ people: [{ id: 'p1', name: 'Person', tasks: [{ id: 't1', title: 'Task', status: 'To Do', history: [] }] }], sprints: [{ id: 's1', name: 'Sprint', start: '2026-11-01', end: '2026-11-15' }] })
const respond = (data) => { globalThis.fetch = async () => new Response(JSON.stringify(data), { status: 200 }) }
beforeEach(() => { globalThis.localStorage = storage(); globalThis.sessionStorage = storage() })

test('server baseline stays byte-for-byte independent of browser defaults', async () => {
  const raw = board(); respond({ ...raw, _revision: 3 })
  const loaded = await fetchScrum()
  assert.deepEqual(loaded.base, raw)
  assert.equal(loaded.people[0].tasks[0].estimate, 0)
  assert.equal(loaded.base.people[0].tasks[0].estimate, undefined)
})

test('deleting an unchanged legacy task does not falsely conflict with its missing defaults', async () => {
  const raw = board(); respond({ ...raw, _revision: 3 })
  const loaded = await fetchScrum()
  const edited = normalizeBoard(loaded)
  edited.people[0].tasks = []
  const merged = mergeBoard(loaded.base, edited, raw)
  assert.equal(merged.people[0].tasks.length, 0)
})

test('a real delete-versus-edit conflict is still protected', async () => {
  const raw = board(); respond({ ...raw, _revision: 3 })
  const loaded = await fetchScrum()
  const edited = normalizeBoard(loaded); edited.people[0].tasks = []
  const remote = structuredClone(raw); remote.people[0].tasks[0].title = 'Another user edited this'
  assert.throws(() => mergeBoard(loaded.base, edited, remote), BoardConflict)
})

test('read normalization never invents fresh events or note/entry IDs', async () => {
  const raw = board()
  raw.people[0].tasks[0].history = [{ at: '2026-11-01T00:00:00Z', event: 'Updated' }]
  raw.people[0].tasks[0].entries = [{ start: '2026-11-01T00:00:00Z', end: '2026-11-01T01:00:00Z' }]
  raw.people[0].log = [{ text: 'Existing note' }]
  const first = normalizeBoard(raw)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(normalizeBoard(raw), first)
  assert.deepEqual(normalizeBoard(board()).people[0].tasks[0].history, [])
})

test('different tabs recover their own atomic draft and baseline despite a shared cache', async () => {
  const raw = board(); respond({ ...raw, _revision: 4 })
  const tabA = storage(), tabB = storage()
  const a = normalizeBoard(raw), b = normalizeBoard(raw)
  a.people[0].tasks[0].title = 'Draft A'; b.people[0].tasks[0].title = 'Draft B'
  globalThis.sessionStorage = tabA
  rememberPending(raw, 3, a); mirrorScrum(a.people, a.sprints, {})
  globalThis.sessionStorage = tabB
  rememberPending(raw, 4, b); mirrorScrum(b.people, b.sprints, {})
  globalThis.sessionStorage = tabA
  let loaded = await initScrum()
  assert.equal(loaded.people[0].tasks[0].title, 'Draft A'); assert.equal(loaded.revision, 3); assert.deepEqual(loaded.base,raw)
  globalThis.sessionStorage = tabB
  loaded = await initScrum()
  assert.equal(loaded.people[0].tasks[0].title, 'Draft B'); assert.equal(loaded.revision, 4)
})

test('old shared draft is backed up instead of being endlessly replayed', async () => {
  const raw = board(); respond({ ...raw, _revision: 5 })
  const old = normalizeBoard(raw); old.people[0].tasks[0].title = 'Old unsaved draft'
  mirrorScrum(old.people, old.sprints, {})
  localStorage.setItem('spent-time.scrum.pending-base', JSON.stringify({ base: raw, revision: 1 }))
  const loaded = await initScrum()
  assert.equal(loaded.people[0].tasks[0].title, 'Task')
  assert.ok(loaded.draftBackup)
  const backup = JSON.parse(localStorage.getItem(loaded.draftBackup))
  assert.equal(backup.people[0].tasks[0].title,'Old unsaved draft')
  assert.equal(localStorage.getItem('spent-time.scrum.pending-base'), null)
  assert.equal((await initScrum()).draftBackup,null)
})

test('save sends the original baseline and returns the exact acknowledged baseline', async () => {
  const raw=board(), edited=normalizeBoard(raw); edited.sprints[0].end='2026-11-16'
  let sent
  globalThis.fetch=async (_url, options) => { sent=JSON.parse(options.body); return new Response(JSON.stringify({people:sent.people,sprints:sent.sprints,_revision:6}),{status:200}) }
  const result=await persistScrum(edited.people,edited.sprints,{},raw,5)
  assert.equal(result.online,true); assert.deepEqual(sent.base,raw)
  assert.deepEqual(result.base,{people:sent.people,sprints:sent.sprints})
  assert.equal(sessionStorage.getItem('spent-time.scrum.tab-draft.v2'),null)
})

test('failed save retains a paired draft for this tab', async () => {
  const raw=board(), edited=normalizeBoard(raw); edited.people[0].tasks[0].title='Draft'
  globalThis.fetch=async()=>{throw new Error('Offline')}
  assert.equal((await persistScrum(edited.people,edited.sprints,{},raw,5)).online,false)
  const pending=JSON.parse(sessionStorage.getItem('spent-time.scrum.tab-draft.v2'))
  assert.deepEqual(pending.base,raw); assert.equal(pending.board.people[0].tasks[0].title,'Draft')
})

test('removed person flag and tasks survive save and reload', async () => {
  const raw=board(); raw.people[0].deleted=true
  respond({...raw,_revision:7})
  const loaded=await fetchScrum()
  assert.equal(loaded.people[0].deleted,true)
  assert.equal(loaded.people[0].tasks.length,1)
  assert.equal(loaded.base.people[0].deleted,true)
})

test('tracker sync never recreates a removed person or imports new tasks for them', async () => {
  const {reconcileTracker}=await import('../src/pm/lib/trackerSync.js')
  const person={id:'solai',name:'Solai',deleted:true,tasks:[{id:'t1',trackerId:'ri_1',title:'Existing task'}],log:[]}
  const trackerSprints=[{id:1,name:'Sprint'}]
  const items={1:[
    {id:1,item_id:'ITEM-01',tester:'Solai',task:'Existing task',status:'Not Started'},
    {id:2,item_id:'ITEM-02',tester:'Solai',task:'New task',status:'Not Started'},
    {id:3,item_id:'ITEM-03',tester:'Alice',task:'Other person task',status:'Not Started'}
  ]}
  let state={people:[person],sprints:[]}
  for(let i=0;i<3;i++)state=reconcileTracker(state.people,state.sprints,trackerSprints,items)
  assert.equal(state.people.filter(p=>p.name==='Solai').length,1)
  assert.equal(state.people.find(p=>p.name==='Solai').deleted,true)
  assert.equal(state.people.find(p=>p.name==='Solai').tasks.length,1)
  assert.equal(state.people.filter(p=>!p.deleted).length,1)
  assert.equal(state.people.find(p=>p.name==='Alice').tasks.length,1)
})

test('an explicitly restored person receives new tracker tasks again', async () => {
  const {reconcileTracker}=await import('../src/pm/lib/trackerSync.js')
  const person={id:'solai',name:'Solai',deleted:false,tasks:[],log:[]}
  const result=reconcileTracker([person],[],[{id:1,name:'Sprint'}],{1:[{id:2,item_id:'ITEM-02',tester:'Solai',task:'Task',status:'Not Started'}]})
  assert.equal(result.people.length,1)
  assert.equal(result.people[0].tasks.length,1)
})

test('a board task deleted without archiving its tracker row is brought back by sync', async () => {
  const {reconcileTracker}=await import('../src/pm/lib/trackerSync.js')
  const person={id:'p1',name:'Alice',deleted:false,tasks:[],log:[]}
  const sprints=[{id:'sp_tracker_1',name:'Sprint'}]
  const active={1:[{id:7,item_id:'ITEM-07',tester:'Alice',task:'Deleted on board',status:'Not Started'}]}
  const archived={1:[]} // the tracker API leaves archived rows out of its item list
  const trackerSprints=[{id:1,name:'Sprint'}]
  assert.equal(reconcileTracker([person],sprints,trackerSprints,active).people[0].tasks.length,1)
  assert.equal(reconcileTracker([person],sprints,trackerSprints,archived).people[0].tasks.length,0)
})

test('a board task whose tracker row exists but lost its link is relinked, not imported twice', async () => {
  const {reconcileTracker}=await import('../src/pm/lib/trackerSync.js')
  const {normalizeTask}=await import('../src/pm/lib/scrum.js')
  const person={id:'p1',name:'Alice',deleted:false,tasks:[normalizeTask({id:'tk_new',title:'New task',sprintId:'sp1'})],log:[]}
  const sprints=[{id:'sp1',name:'Sprint'}]
  const trackerSprints=[{id:1,name:'Sprint'}]
  const items={1:[{id:9,item_id:'ITEM-09',tester:'Alice',task:'New task',status:'Not Started',board_task_id:'tk_new'}]}
  let state={people:[person],sprints}
  for(let i=0;i<3;i++){
    const result=reconcileTracker(state.people,state.sprints,trackerSprints,items)
    assert.equal(result.creates.length,0)
    state=result
  }
  const tasks=state.people.flatMap(p=>p.tasks)
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].id,'tk_new')
  assert.equal(tasks[0].trackerId,'ri_9')
})

test('archiveTrackerItems archives each distinct tracker row and fails loudly', async () => {
  const {archiveTrackerItems}=await import('../src/pm/lib/trackerSync.js')
  const calls=[]
  globalThis.fetch=async(url,init)=>{calls.push([url,init.method]);return new Response('{}',{status:200})}
  await archiveTrackerItems(['ri_7','ri_7','ri_9',undefined,'tk_local'])
  assert.deepEqual(calls.sort(),[
    ['/api/resources/items/7/archive?archived=true','PATCH'],
    ['/api/resources/items/9/archive?archived=true','PATCH']
  ])
  globalThis.fetch=async()=>new Response('{}',{status:500})
  await assert.rejects(()=>archiveTrackerItems(['ri_7']),/500/)
})

test('confirmLeave lets you go when nothing is unsaved, and asks when something is', async () => {
  const {confirmLeave,setUnsavedGuard,setLeavePrompt,isLeaving}=await import('../src/pm/lib/unsavedGuard.js')
  setUnsavedGuard(null)
  assert.equal(await confirmLeave(),true)
  let dirty=false,saved=0
  setUnsavedGuard({isDirty:()=>dirty,save:async()=>{saved++;dirty=false}})
  assert.equal(await confirmLeave(),true)
  assert.equal(isLeaving(),false)
  dirty=true
  setLeavePrompt(({resolve})=>resolve(false)) // user picks "Stay"
  assert.equal(await confirmLeave(),false)
  assert.equal(isLeaving(),false)
  setLeavePrompt(async({save,resolve})=>{await save();resolve(true)}) // "Save and leave"
  assert.equal(await confirmLeave(),true)
  assert.equal(saved,1)
  assert.equal(isLeaving(),true)
  setUnsavedGuard(null)
})

test('rich text helpers keep legacy plain text working', async () => {
  const { toHtml, toPlainText, isHtml, isBlank } = await import('../src/pm/lib/richText.js')
  assert.equal(isHtml('Fix <b> tags later'), false)
  assert.equal(toPlainText('line one\nline two'), 'line one\nline two')
  assert.equal(toHtml('a < b\n\nsecond'), '<p>a &lt; b</p><p>second</p>')
  assert.equal(toHtml(''), '')
  const html = '<p>Hello <strong>world</strong> &amp; co</p><ul><li>one</li><li>two</li></ul><table><tr><th>A</th><td>B</td></tr></table>'
  assert.equal(isHtml(html), true)
  assert.equal(toPlainText(html), 'Hello world & co\n• one\n• two\nA\tB')
  assert.equal(isBlank('<p></p>'), true)
  assert.equal(isBlank('<table><tr><td></td></tr></table>'), false)
})
