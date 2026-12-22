import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {Plus, Upload, Download, Pencil, Archive, RotateCcw, Users, Clock, CheckCircle2, AlertCircle, ArrowLeft, List} from 'lucide-react';
import {Panel, Table} from '../components/ui';
import ResourceRoadmap from './ResourceRoadmap';
import ResourceRca from './ResourceRca';
import ResourceTaskDetails from './ResourceTaskDetails';
import {ScrumProvider,useScrum} from '../pm/lib/scrumState';
// @ts-ignore -- plain JS module
import {confirmLeave} from '../pm/lib/unsavedGuard';
import {sprintLabel,spentHours,isCurrentSprint} from '../pm/lib/scrum';
import {bugTrend,chartPoints} from '../pm/lib/bugTrend';
import Scrum from '../pm/pages/Scrum';
import Planning from '../pm/pages/Planning';
import SpentTime from '../pm/pages/SpentTime';
import '../pm/pm.css';

type Api = (path:string, options?:RequestInit)=>Promise<any>;
type Sprint = {id:number;name:string};
type Item = {id:number;sprint_id:number;archived:boolean} & Record<string,any>;
type Draft = Record<string,string>;
const numberFields=['estimated_hours','actual_hours','completion_percent','unplanned_hours','test_cases','defects'];
const fields=['item_id','start_date','task','activity','tester','priority','estimated_hours','actual_hours','completion_percent','end_date','status','impediment','release','unplanned_hours','test_cases','defects','comment','roadmap_id'];
const emptyDraft=():Draft=>Object.fromEntries(fields.map(key=>[key,key==='priority'?'Medium':key==='status'?'Not Started':'']));
const fmt=(value:number|null|undefined)=>value==null?'—':Number(value).toLocaleString(undefined,{maximumFractionDigits:2});
const tone=(status:string)=>['Completed','Closed'].includes(status)?'done':status==='Blocked'?'blocked':status==='In Progress'?'active':'pending';
const displayDate=(value:string)=>value?new Date(value+'T00:00:00').toLocaleDateString(undefined,{day:'2-digit',month:'short',year:'numeric'}):'—';

function RoundMetric({value,label,tone='tasks'}:{value:number;label:string;tone?:string}) {
  return <div className={`resource-round-metric ${tone}`}><div><strong title={fmt(value)}>{fmt(value)}</strong><span>{label}</span></div></div>;
}


type BoardTask={status:string;sprintId:string;issues:number;testResult:string};
type TrendRow={id:string;name:string;bugs:number;testCases:number;automated:number;tasks:number;done:number;completion:number};
type Series={key:'bugs'|'testCases'|'automated';label:string;className:string};
type Dot=TrendRow&{value:number;x:number;y:number};
function TrendChart({trend,series,label}:{trend:TrendRow[];series:Series[];label:string}) {
  const width=640,height=240;
  const geo=chartPoints(trend,width,height,series.map(s=>s.key));
  const short=(text:string)=>text.length>14?`${text.slice(0,13)}…`:text;
  const dots=(s:Series)=>geo.series[s.key] as Dot[];
  return <div className="trend-chart">
    {series.length>1&&<div className="trend-legend">{series.map(s=><span key={s.key} className={s.className}><i/>{s.label}</span>)}</div>}
    <svg className="bug-trend" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${trend.map(row=>`${row.name} ${series.map(s=>`${s.label} ${row[s.key]}`).join(', ')}`).join('; ')}`}>
      {geo.ticks.map((tick:{value:number;y:number})=><g key={tick.value}><line x1={geo.pad.left} x2={width-geo.pad.right} y1={tick.y} y2={tick.y} className="bug-trend-grid"/><text x={geo.pad.left-8} y={tick.y} className="bug-trend-axis" textAnchor="end" dominantBaseline="middle">{tick.value}</text></g>)}
      {series.map(s=>dots(s).length>1&&<polyline key={s.key} points={dots(s).map(point=>`${point.x},${point.y}`).join(' ')} className={`trend-line ${s.className}`}/>)}
      {series.map((s,index)=>dots(s).map(point=><g key={`${s.key}-${point.id}`}>
        <title>{`${point.name}: ${s.label} ${point.value}`}</title>
        <circle cx={point.x} cy={point.y} r={5} className={`trend-dot ${s.className}`}/>
        <text x={point.x} y={point.y+(index===0?-13:19)} className="bug-trend-value" textAnchor="middle">{point.value}</text>
      </g>))}
      {dots(series[0]).map(point=><text key={point.id} x={point.x} y={height-geo.pad.bottom+20} className="bug-trend-axis" textAnchor="middle">{short(point.name)}</text>)}
    </svg>
  </div>;
}

function BoardSummary() {
  const {people,sprints}=useScrum() as {people:{tasks:BoardTask[]}[];sprints:{id:string;name:string}[]};
  const tasks=people.flatMap(person=>person.tasks);
  const stat=(list:BoardTask[])=>{const done=list.filter(task=>task.status==='Done').length;return{tasks:list.length,done,percent:list.length?Math.round(done/list.length*100):0,issues:list.reduce((sum,task)=>sum+(task.issues||0),0),failed:list.filter(task=>task.testResult==='Failed').length};};
  const overall=stat(tasks);
  const sortedSprints=[...sprints].sort((a,b)=>((b as {start?:string}).start||'').localeCompare((a as {start?:string}).start||''));
  // The sprint running today; with none running, the newest one.
  const [pickedId,setPickedId]=useState('');
  const latest=sortedSprints.find(item=>item.id===pickedId)??sortedSprints.find(item=>isCurrentSprint(item as never))??sortedSprints[0];
  const latestName=latest?sprintLabel(latest,sprints.indexOf(latest)):'';
  const current=latest?stat(tasks.filter(task=>task.sprintId===latest.id)):overall;
  const trend=bugTrend(people as never,sprints as never) as TrendRow[];
  return <Panel title={latestName?`Sprint board summary · ${latestName}`:'Sprint board summary'}>
    {sortedSprints.length>1&&<label className="resource-summary-picker">Sprint<select aria-label="Summary sprint" value={latest?.id??''} onChange={e=>setPickedId(e.target.value)}>{sortedSprints.map(item=><option key={item.id} value={item.id}>{sprintLabel(item as never,sprints.indexOf(item))}{isCurrentSprint(item as never)?' (current)':''}</option>)}</select></label>}
    <div className="resource-stats">
      <div className="resource-summary-stat"><CheckCircle2 size={18}/><span>Task completion</span><div className="resource-round-metrics"><RoundMetric value={current.percent} label="% done"/><RoundMetric value={current.tasks} label="Tasks" tone="tested"/></div><small>{current.done} of {current.tasks} tasks done</small></div>
      <div className="resource-summary-stat"><AlertCircle size={18}/><span>Issues entered</span><div className="resource-round-metrics"><RoundMetric value={current.issues} label="Issues" tone="defects"/><RoundMetric value={current.failed} label="Failed" tone="effort"/></div><small>{latestName?(latest&&isCurrentSprint(latest as never)?'Current sprint':latestName):'Across all sprints'}</small></div>
      {trend.length>0&&<div className="resource-summary-stat resource-trend"><AlertCircle size={18}/><span>Bugs entered per sprint</span><TrendChart trend={trend} label="Bugs entered per sprint" series={[{key:'bugs',label:'Bugs entered',className:'s-bugs'}]}/></div>}
      {trend.length>0&&<div className="resource-summary-stat resource-trend wide"><CheckCircle2 size={18}/><span>Test cases per sprint</span><TrendChart trend={trend} label="Test cases per sprint" series={[{key:'testCases',label:'Total test cases',className:'s-total'},{key:'automated',label:'Automated',className:'s-auto'}]}/></div>}
    </div>
  </Panel>;
}

type KpiTask={status:string;sprintId:string;issues:number;testCases:number;estimate:number};
// The four sprint cards: every figure is the board's current sprint, the same one the summary and the team workload use.
function SprintKpis() {
  const {people,sprints}=useScrum() as {people:{name:string;tasks:KpiTask[]}[];sprints:{id:string;name:string;start?:string;end?:string}[]};
  const ordered=[...sprints].sort((a,b)=>(b.start||'').localeCompare(a.start||''));
  const sprint=ordered.find(item=>isCurrentSprint(item as never))??ordered[0];
  const round=(value:number)=>Math.round(value*100)/100;
  const rows=people.map(person=>({name:person.name,tasks:person.tasks.filter(task=>sprint&&task.sprintId===sprint.id)})).filter(row=>row.tasks.length);
  const tasks=rows.flatMap(row=>row.tasks.map(task=>task as KpiTask&{spent?:number}));
  const spent=(task:KpiTask)=>round(spentHours(task as never));
  const estimated=round(tasks.reduce((sum,task)=>sum+(task.estimate||0),0));
  const actual=round(tasks.reduce((sum,task)=>sum+spent(task),0));
  const unplanned=round(tasks.filter(task=>!task.estimate).reduce((sum,task)=>sum+spent(task),0));
  const done=tasks.filter(task=>task.status==='Done').length;
  const blocked=tasks.filter(task=>task.status==='Blocked').length;
  const testCases=tasks.reduce((sum,task)=>sum+(task.testCases||0),0);
  const defects=tasks.reduce((sum,task)=>sum+(task.issues||0),0);
  return <>
    <div className="resource-summary-stat"><Users size={18}/><span>Tasks / testers</span><div className="resource-round-metrics"><RoundMetric value={tasks.length} label="Tasks"/><RoundMetric value={rows.filter(row=>row.name!=='Unassigned').length} label="Testers" tone="testers"/></div><small>{done} completed</small></div>
    <div className="resource-summary-stat"><Clock size={18}/><span>Estimated / actual hours</span><div className="resource-round-metrics"><RoundMetric value={estimated} label="Estimated"/><RoundMetric value={actual} label="Actual" tone="testers"/></div><small>Hours · {fmt(round(actual-estimated))}h variance</small></div>
    <div className="resource-summary-stat"><AlertCircle size={18}/><span>Unplanned effort</span><div className="resource-round-metrics"><RoundMetric value={unplanned} label="Hours" tone="effort"/><RoundMetric value={blocked} label="Blocked" tone="defects"/></div><small>Hours worked without an estimate / blocked tasks</small></div>
    <div className="resource-summary-stat"><CheckCircle2 size={18}/><span>Test cases / defects</span><div className="resource-round-metrics"><RoundMetric value={testCases} label="Test cases"/><RoundMetric value={defects} label="Defects" tone="defects"/></div><small>Recorded for this sprint</small></div>
  </>;
}

type PivotTask={status:string;sprintId:string;issues:number;estimate:number};
function TeamPivot() {
  const {people,sprints}=useScrum() as {people:{id:string;name:string;tasks:PivotTask[]}[];sprints:{id:string;name:string;start?:string;end?:string}[]};
  // The sprint running today; with none running, the newest one.
  const ordered=[...sprints].sort((a,b)=>(b.start||'').localeCompare(a.start||''));
  const sprint=ordered.find(item=>isCurrentSprint(item as never))??ordered[0];
  const sprintName=sprint?sprintLabel(sprint as never,sprints.indexOf(sprint)):'';
  const round=(value:number)=>Math.round(value*100)/100;
  const rows=sprint?people.map(person=>{
    const own=person.tasks.filter(task=>task.sprintId===sprint.id);
    const done=own.filter(task=>task.status==='Done').length;
    return{id:person.id,name:person.name.trim()||'Unnamed',tasks:own.length,done,estimated:own.reduce((n,task)=>n+(task.estimate||0),0),spent:own.reduce((n,task)=>n+spentHours(task as never),0),issues:own.reduce((n,task)=>n+(task.issues||0),0),percent:own.length?Math.round(done/own.length*100):0};
  }).filter(row=>row.tasks>0):[];
  const total=rows.reduce((sum,row)=>({tasks:sum.tasks+row.tasks,done:sum.done+row.done,estimated:sum.estimated+row.estimated,spent:sum.spent+row.spent,issues:sum.issues+row.issues}),{tasks:0,done:0,estimated:0,spent:0,issues:0});
  const totalPercent=total.tasks?Math.round(total.done/total.tasks*100):0;
  return <Panel title={sprintName?`Team workload · ${sprintName}`:'Team workload'} className="resource-workload">
    {rows.length===0?<p className="resource-hint">{sprint?'No tasks in this sprint yet. Add tasks on the Scrum tab.':'Add a sprint on the Scrum tab to see the team workload.'}</p>:<Table headers={['Person','Estimated hours','Spent hours','Issues logged','Task completion']}>
      {rows.map(row=><tr key={row.id}><td>{row.name}</td><td>{fmt(round(row.estimated))}</td><td className={row.spent>row.estimated&&row.estimated>0?'over-estimate':undefined}>{fmt(round(row.spent))}</td><td>{row.issues}</td><td><div className="progress-cell"><span className="progress-bar"><span style={{width:`${row.percent}%`}}/></span>{row.percent}%<small className="muted">{row.done}/{row.tasks}</small></div></td></tr>)}
      <tr className="resource-total"><td><strong>Total</strong></td><td><strong>{fmt(round(total.estimated))}</strong></td><td><strong>{fmt(round(total.spent))}</strong></td><td><strong>{total.issues}</strong></td><td><strong>{totalPercent}%</strong> <small className="muted">{total.done}/{total.tasks}</small></td></tr>
    </Table>}
  </Panel>;
}

// `embeddedSprint` shows this sprint's task tracker table inside another page (Planning), exactly as the tracker's own Tasks page does.
function ResourceOverview({api,embeddedSprint,sharedSprint,onSharedSprint,actionsSlot,barSlot}:{api:Api;embeddedSprint?:string;sharedSprint?:string;onSharedSprint?:(name:string)=>void;actionsSlot?:HTMLElement|null;barSlot?:HTMLElement|null}) {
  const embedded=embeddedSprint!==undefined;
  const taskTab=embedded||new URLSearchParams(window.location.search).get('view')==='sprint-tasks';
  const [sprints,setSprints]=useState<Sprint[]>([]);
  const [sprintId,setSprintId]=useState(0);
  const [items,setItems]=useState<Item[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [search,setSearch]=useState('');
  const [tester,setTester]=useState('');
  const [status,setStatus]=useState('');
  const [activity,setActivity]=useState('');
  const [priority,setPriority]=useState('');
  const [showArchived,setShowArchived]=useState(false);
  const [newSprint,setNewSprint]=useState(false);
  const [sprintName,setSprintName]=useState('');
  const [editor,setEditor]=useState<{id:number|null;draft:Draft}|null>(null);
  const [detailId,setDetailId]=useState<number|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const fileInput=useRef<HTMLInputElement>(null);
  const [importIntoCurrent,setImportIntoCurrent]=useState(false);
  const selected=sprints.find(s=>s.id===sprintId);
  const detailItem=items.find(item=>item.id===detailId);
  useEffect(()=>{const t=Number(new URLSearchParams(window.location.search).get('task'));if(embedded||!t||!items.some(i=>i.id===t)||detailId===t)return;setDetailId(t);},[items,embedded]);
  const loadSprints=useCallback(async()=>{const rows=await api('/resources/sprints') as Sprint[];setSprints(rows);return rows;},[api]);
  const loadItems=useCallback(async(id:number)=>{setItems(await api(`/resources/sprints/${id}/items?include_archived=true`));},[api]);
  useEffect(()=>{let active=true;void api('/resources/sprints').then((rows:Sprint[])=>{if(active){setSprints(rows);const requested=Number(new URLSearchParams(window.location.search).get('sprint'));const shared=rows.find(row=>row.name.toLowerCase()===String(sharedSprint||'').toLowerCase());const chosen=embedded?(rows.find(row=>row.name.toLowerCase()===String(embeddedSprint).toLowerCase())?.id??0):rows.some(row=>row.id===requested)?requested:shared?.id??rows[0]?.id??0;setSprintId(chosen);}}).catch(e=>{if(active)setError(String(e));}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[api]);
  // Another tab picked a sprint: follow it so every tab shows the same one.
  useEffect(()=>{if(embedded||!sharedSprint)return;const match=sprints.find(row=>row.name.toLowerCase()===sharedSprint.toLowerCase());if(match)setSprintId(match.id);},[embedded,sharedSprint,sprints]);
  // Planning picked another tracker sprint: show that one.
  useEffect(()=>{if(!embedded)return;const match=sprints.find(row=>row.name.toLowerCase()===String(embeddedSprint).toLowerCase());if(match)setSprintId(match.id);},[embedded,embeddedSprint,sprints]);
  useEffect(()=>{
    if(!sprintId||embedded)return;
    const url=new URL(window.location.href);url.searchParams.set('sprint',String(sprintId));window.history.replaceState(null,'',url);
    if(!taskTab)return;
    const previous=document.title;document.title=`${selected?.name??'Sprint'} · Tasks | Docpanel QA`;
    return()=>{document.title=previous;};
  },[taskTab,sprintId,selected?.name,embedded]);
  useEffect(()=>{
    if(!sprintId)return;
    const refresh=()=>{void loadItems(sprintId).catch(e=>setError(String(e)));};
    window.addEventListener('focus',refresh);
    return()=>window.removeEventListener('focus',refresh);
  },[sprintId,loadItems]);
  useEffect(()=>{
    setTester('');setStatus('');setActivity('');setPriority('');setSearch('');setItems([]);setDetailId(null);
    if(!sprintId)return;
    let active=true;setLoading(true);
    void api(`/resources/sprints/${sprintId}/items?include_archived=true`).then(rows=>{if(active)setItems(rows);}).catch(e=>{if(active)setError(String(e));}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[api,sprintId]);
  useEffect(()=>{
    if(editor&&!dialog.current?.open)dialog.current?.showModal();
    if(!editor&&dialog.current?.open)dialog.current.close();
  },[editor]);
  const visible=useMemo(()=>items.filter(item=>(showArchived||!item.archived)&&(!tester||(item.tester||'Unassigned')===tester)&&(!status||item.status===status)&&(!activity||item.activity===activity)&&(!priority||item.priority===priority)&&(!search||[item.item_id,item.task,item.tester,item.comment].join(' ').toLowerCase().includes(search.toLowerCase()))),[items,showArchived,tester,status,activity,priority,search]);
  const options=(key:string,defaults:string[]=[])=>Array.from(new Set([...defaults,...items.map(item=>String(item[key]??'')).filter(Boolean)])).sort();
  // A second submit while one is running (double click, Enter twice) must not create the task twice.
  const working=useRef(false);
  const work=async(action:()=>Promise<void>)=>{if(working.current)return;working.current=true;setBusy(true);setError('');setMessage('');try{await action();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{working.current=false;setBusy(false);}};
  const [roadmap,setRoadmap]=useState<{code:string;title:string}[]>([]);
  useEffect(()=>{let active=true;api('/resources/roadmap').then((d:any)=>{if(active&&Array.isArray(d?.features))setRoadmap(d.features.filter((f:any)=>f.code).map((f:any)=>({code:f.code,title:f.title})));}).catch(()=>{});return()=>{active=false;};},[api,editor?.id]);
  const startAdd=()=>{
    const draft=emptyDraft();const numbers=items.map(item=>/^ITEM-(\d+)$/.exec(item.item_id)).filter(Boolean).map(match=>Number(match![1]));
    draft.item_id=`ITEM-${String(Math.max(0,...numbers)+1).padStart(2,'0')}`;
    setEditor({id:null,draft});setError('');
  };
  const saveItem=(event:FormEvent)=>{event.preventDefault();if(!editor)return;
    void work(async()=>{
      const body:Record<string,unknown>={...editor.draft};
      numberFields.forEach(key=>{body[key]=editor.draft[key]===''?null:Number(editor.draft[key]);});
      body.start_date=editor.draft.start_date||null;body.end_date=editor.draft.end_date||null;
      await api(editor.id?`/resources/items/${editor.id}`:`/resources/sprints/${sprintId}/items`,{method:editor.id?'PUT':'POST',body:JSON.stringify(body)});
      await loadItems(sprintId);setEditor(null);setMessage('Task saved.');
    });
  };
  const importFile=(file:File)=>void work(async()=>{
    const form=new FormData();form.append('file',file);
    const result=await api(`/resources/import${importIntoCurrent&&sprintId?`?sprint_id=${sprintId}`:''}`,{method:'POST',body:form});
    await loadSprints();setSprintId(result.sprint_id);await loadItems(result.sprint_id);
    setMessage(`${result.imported} tasks imported into ${result.sprint_name}.`);
  });
  const exportFile=()=>void work(async()=>{
    const blob=await api(`/resources/sprints/${sprintId}/export.csv`);
    const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`${selected?.name??'sprint'}-tracker.csv`;link.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  const input=(key:string,label:string,type='text',list?:string)=><label key={key}>{label}<input type={type} list={list} value={editor?.draft[key]??''} required={['item_id','task','status'].includes(key)} min={type==='number'?0:undefined} step={['test_cases','defects'].includes(key)?1:type==='number'?'any':undefined} maxLength={type==='text'?key==='task'?10000:200:undefined} onChange={e=>setEditor(prev=>prev?{...prev,draft:{...prev.draft,[key]:e.target.value}}:null)}/></label>;
  // Tasks (from Planning) opens the tracker for the sprint chosen there: it makes sure the tracker has that sprint and its tasks first.
  const openPlanningTasks=async()=>{
    if(!await confirmLeave())return;
    setBusy(true);setError('');
    try{
      if(sharedSprint){const ask=new CustomEvent('qa-sync-tracker',{detail:{name:sharedSprint,promise:undefined as Promise<void>|undefined}});window.dispatchEvent(ask);await ask.detail.promise;}
      const rows:Sprint[]=await api('/resources/sprints');
      const match=rows.find(row=>row.name.trim().toLowerCase()===String(sharedSprint||'').trim().toLowerCase())??rows.find(row=>row.id===sprintId)??rows[0];
      const link=new URL(window.location.pathname,window.location.origin);link.searchParams.set('view','sprint-tasks');if(match)link.searchParams.set('sprint',String(match.id));
      window.location.assign(link.href);
    }catch(e){setError(String(e));setBusy(false);}
  };
  const taskUrl=new URL(window.location.pathname,window.location.origin);taskUrl.searchParams.set('view','sprint-tasks');taskUrl.searchParams.set('sprint',String(sprintId));
  const overviewUrl=new URL(window.location.pathname,window.location.origin);overviewUrl.searchParams.set('sprint',String(sprintId));overviewUrl.searchParams.set('tab','planning');
  return <div className="resource-page">
    {!taskTab&&(()=>{const actions=<div className="resource-actions"><button className="secondary" disabled={busy} onClick={()=>setNewSprint(v=>!v)}><Plus size={15}/>New sprint</button><button disabled={!sprintId||busy||loading} onClick={startAdd}><Plus size={15}/>Add task</button></div>;return actionsSlot===undefined?<div className="resource-toolbar">{actions}</div>:actionsSlot?createPortal(actions,actionsSlot):null;})()}
    {error&&!editor&&<p className="error" role="alert">{error}</p>}{message&&<p className="resource-message" role="status">{message}</p>}
    {!taskTab&&<BoardSummary/>}
    {!taskTab&&newSprint&&<Panel title="New sprint"><form className="resource-new-sprint" onSubmit={e=>{e.preventDefault();void work(async()=>{const sprint=await api('/resources/sprints',{method:'POST',body:JSON.stringify({name:sprintName})});await loadSprints();setSprintId(sprint.id);setSprintName('');setNewSprint(false);setMessage('Sprint created.');});}}><label>Sprint name<input required maxLength={120} value={sprintName} onChange={e=>setSprintName(e.target.value)} placeholder="Sprint_11A"/></label><button disabled={busy}>Create sprint</button><button type="button" className="secondary" disabled={busy} onClick={()=>setNewSprint(false)}>Cancel</button></form></Panel>}
    {!taskTab&&barSlot!==undefined&&(barSlot?createPortal(<><button className="resource-open-tasks" disabled={loading||busy} onClick={()=>void openPlanningTasks()}><List size={16}/>Tasks</button><label className="resource-checkbox" title="CSV imports append tasks and preserve repeated Item IDs. The same file can only be imported once per sprint. By default, the CSV title selects or creates the sprint."><input type="checkbox" checked={importIntoCurrent} disabled={!sprintId||busy} onChange={e=>setImportIntoCurrent(e.target.checked)}/>Import into selected sprint</label><button className="secondary" disabled={busy||loading} onClick={()=>fileInput.current?.click()}><Upload size={15}/>Import CSV</button><button className="secondary" disabled={!sprintId||busy||loading} onClick={exportFile}><Download size={15}/>Export CSV</button><input hidden ref={fileInput} type="file" accept=".csv,text/csv" onChange={e=>{const file=e.target.files?.[0];if(file)importFile(file);e.target.value='';}}/></>,barSlot):null)}
    {!taskTab&&barSlot===undefined&&<><div className="resource-sprint-bar"><div className="resource-sprint-selection"><label>Sprint<select aria-label="Sprint" value={sprintId} disabled={loading||busy} onChange={e=>{const id=Number(e.target.value);setSprintId(id);const row=sprints.find(r=>r.id===id);if(row)onSharedSprint?.(row.name);setMessage('');setError('');}}><option value={0} disabled>Select a sprint</option>{sprints.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{!taskTab&&(sprintId&&!loading?<a className="resource-open-tasks" href={taskUrl.href}><List size={16}/>Tasks</a>:<button disabled><List size={16}/>Tasks</button>)}</div><div className="resource-import"><label className="resource-checkbox"><input type="checkbox" checked={importIntoCurrent} disabled={!sprintId||busy} onChange={e=>setImportIntoCurrent(e.target.checked)}/>Import into selected sprint</label><div className="resource-actions"><button className="secondary" disabled={busy||loading} onClick={()=>fileInput.current?.click()}><Upload size={15}/>Import CSV</button><button className="secondary" disabled={!sprintId||busy||loading} onClick={exportFile}><Download size={15}/>Export CSV</button></div></div><input hidden ref={fileInput} type="file" accept=".csv,text/csv" onChange={e=>{const file=e.target.files?.[0];if(file)importFile(file);e.target.value='';}}/></div>
    <p className="resource-hint">CSV imports append tasks and preserve repeated Item IDs. The same file can only be imported once per sprint. By default, the CSV title selects or creates the sprint.</p></>}
    {loading?<p role="status">Loading sprint tracker…</p>:!sprintId?<Panel title="Start tracking your team"><p>Create a sprint or import your Sprint Testing Tracker CSV to get started.</p></Panel>:<>
      {!taskTab&&<><div className="resource-stats">
        <SprintKpis/>
      </div>
      <TeamPivot/>
</>}
      {taskTab&&<section className="resource-tracker"><div className="resource-tracker-heading"><h3>{selected?.name??'Sprint'} · Task tracker</h3>{embedded?<button disabled={busy||!sprintId} onClick={startAdd}><Plus size={16}/>Add task</button>:<a className="resource-back" href={overviewUrl.href}><ArrowLeft size={16}/>Back</a>}</div>
        <div className="resource-filters"><label>Search<input placeholder="Item, task, tester or comment" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Tester<select value={tester} onChange={e=>setTester(e.target.value)}><option value="">All testers</option>{Array.from(new Set(items.map(i=>i.tester||'Unassigned'))).sort().map(t=><option key={t}>{t}</option>)}</select></label>{[['status','Status',status,setStatus],['activity','Activity',activity,setActivity],['priority','Priority',priority,setPriority]].map(([key,label,value,setter])=><label key={String(key)}>{String(label)}<select value={value as string} onChange={e=>(setter as (v:string)=>void)(e.target.value)}><option value="">All {String(label).toLowerCase()}</option>{options(String(key)).map(v=><option key={v}>{v}</option>)}</select></label>)}<button className="secondary" onClick={()=>{setSearch('');setTester('');setStatus('');setActivity('');setPriority('');}}>Clear filters</button></div>
        <div className="resource-table-meta"><span>{visible.length} of {items.filter(i=>showArchived||!i.archived).length} tasks</span><label className="resource-checkbox"><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/>Show archived</label></div>
        <Table headers={['Item / Task','Tester','Activity','Priority','Start date','End date','Est. hrs','Actual hrs','Completion %','Status','Impediment','Release','Roadmap','Unplanned hrs','Test cases','Defects','Comment','Actions']}>
          {visible.map(item=><tr key={item.id} className={item.archived?'resource-archived':''}><td className="resource-task-cell"><button className="resource-task-link" onClick={()=>{setError('');setDetailId(item.id);}} aria-label={`Open task ${item.item_id}: ${item.task}`}><strong>{item.item_id}</strong><span>{item.task}</span></button>{item.archived&&<small>Archived</small>}</td><td>{item.tester||'Unassigned'}</td><td>{item.activity||'—'}</td><td><span className={`resource-priority ${item.priority.toLowerCase()}`}>{item.priority||'—'}</span></td><td>{displayDate(item.start_date)}</td><td>{displayDate(item.end_date)}</td><td>{fmt(item.estimated_hours)}</td><td>{fmt(item.actual_hours)}</td><td>{item.completion_percent==null?'—':`${fmt(item.completion_percent)}%`}</td><td><span className={`resource-status ${tone(item.status)}`}>{item.status}</span></td><td>{item.impediment||'—'}</td><td>{item.release||'—'}</td><td>{item.roadmap_id?<code title={roadmap.find(f=>f.code===item.roadmap_id)?.title}>{item.roadmap_id}</code>:'—'}</td><td>{fmt(item.unplanned_hours)}</td><td>{fmt(item.test_cases)}</td><td>{fmt(item.defects)}</td><td className="resource-comment-cell">{item.comment||'—'}</td><td><div className="resource-row-actions"><button className="secondary" disabled={busy} onClick={()=>{setError('');setEditor({id:item.id,draft:Object.fromEntries(fields.map(key=>[key,item[key]==null?'':String(item[key])]))});}}><Pencil size={14}/>Edit</button><button className="secondary" disabled={busy} onClick={()=>void work(async()=>{await api(`/resources/items/${item.id}/archive?archived=${!item.archived}`,{method:'PATCH'});await loadItems(sprintId);setMessage(item.archived?'Task restored.':'Task archived. Use Show archived to restore it.');})}>{item.archived?<RotateCcw size={14}/>:<Archive size={14}/>}{item.archived?'Restore':'Archive'}</button></div></td></tr>)}
        </Table>{visible.length===0&&<p>No tasks match these filters.</p>}
        <p className="resource-hint">Completion % is entered independently, as in your sheet; values above 100% are preserved. Test case and defect counts are tracker entries.</p>
      </section>}
    </>}
    {detailItem&&<ResourceTaskDetails key={detailItem.id} item={detailItem} sprint={selected?.name??'Sprint'} api={api} related={items.filter(row=>!row.archived)} onOpen={id=>setDetailId(id)} members={Array.from(new Set(items.map(row=>row.tester).filter(Boolean))).sort() as string[]} onClose={()=>setDetailId(null)} onChanged={()=>loadItems(sprintId)}/>}
    <dialog ref={dialog} className="resource-editor" aria-labelledby="resource-editor-title" onCancel={event=>{if(busy)event.preventDefault();else setEditor(null);}}>
      <form onSubmit={saveItem}><div className="resource-editor-heading"><h2 id="resource-editor-title">{editor?.id?'Edit task':'Add task'}</h2><button type="button" className="secondary" disabled={busy} onClick={()=>setEditor(null)}>Close</button></div>
        {error&&editor&&<p className="error" role="alert">{error}</p>}
        <fieldset disabled={busy}><div className="resource-form-grid">{input('item_id','Item ID')}{input('tester','Tester','text','resource-testers')}{input('activity','Test activity','text','resource-activities')}<label key="priority">Priority<select value={editor?.draft.priority||'Medium'} onChange={e=>setEditor(prev=>prev?{...prev,draft:{...prev.draft,priority:e.target.value}}:prev)}>{['Low','Medium','High'].concat(['Low','Medium','High'].includes(editor?.draft.priority??'')||!editor?.draft.priority?[]:[editor?.draft.priority??'']).map(v=><option key={v}>{v}</option>)}</select></label><label className="resource-form-wide">Sprint item / task<textarea required maxLength={10000} rows={3} value={editor?.draft.task??''} onChange={e=>setEditor(prev=>prev?{...prev,draft:{...prev.draft,task:e.target.value}}:null)}/></label>{input('start_date','Start date','date')}{input('end_date','End date','date')}{input('status','Status','text','resource-statuses')}{input('completion_percent','Completion %','number')}{input('estimated_hours','Estimated hours','number')}{input('actual_hours','Actual hours','number')}{input('unplanned_hours','Unplanned hours','number')}{input('test_cases','Test cases','number')}{input('defects','Defects','number')}{input('impediment','Impediment','text','resource-flags')}{input('release','Release','text','resource-flags')}<label key="roadmap_id" className="resource-form-wide">Roadmap item<select value={editor?.draft.roadmap_id??''} onChange={e=>setEditor(prev=>prev?{...prev,draft:{...prev.draft,roadmap_id:e.target.value}}:null)}><option value="">— Not linked —</option>{roadmap.map(f=><option key={f.code} value={f.code}>{f.code} · {f.title}</option>)}{editor?.draft.roadmap_id&&!roadmap.some(f=>f.code===editor.draft.roadmap_id)&&<option value={editor.draft.roadmap_id}>{editor.draft.roadmap_id}</option>}</select></label><label className="resource-form-wide">Comment<textarea maxLength={20000} rows={4} value={editor?.draft.comment??''} onChange={e=>setEditor(prev=>prev?{...prev,draft:{...prev.draft,comment:e.target.value}}:null)}/></label></div></fieldset>
        <div className="resource-editor-footer"><span>Completion % is saved exactly as entered.</span><button type="button" className="secondary" disabled={busy} onClick={()=>setEditor(null)}>Cancel</button><button disabled={busy}>{busy?'Saving…':'Save task'}</button></div>
      </form>
      {[['resource-testers',options('tester')],['resource-activities',options('activity',['RT','ATSD','ATSE','TCE','TCD','PBA','Prod Deploy'])],['resource-priorities',options('priority',['Low','Medium','High'])],['resource-statuses',options('status',['Not Started','In Progress','Blocked','Completed','Closed'])],['resource-flags',['Yes','No']]].map(([id,values])=><datalist key={id as string} id={id as string}>{(values as string[]).map(value=><option key={value} value={value}/>)}</datalist>)}
    </dialog>
  </div>;
}

const resourceTabs=[['overview','Overview'],['roadmap','Roadmap'],['scrum','Scrum'],['planning','Planning'],['spent-time','Spent Time'],['rca','RCA']] as const;
type ResourceTab=typeof resourceTabs[number][0];

export default function ResourceManagement({api}:{api:Api}) {
  const [,forceRender]=useState(0);
  useEffect(()=>{
    const q=new URLSearchParams(window.location.search);const t=q.get('task');
    if(!t||q.get('view')==='sprint-tasks')return;
    api(`/resources/items/${t}`).then((item:any)=>{const u=new URL(window.location.href);u.searchParams.set('view','sprint-tasks');u.searchParams.set('sprint',String(item.sprint_id));window.history.replaceState(null,'',u);forceRender(n=>n+1);}).catch(()=>{});
  },[api]);
  const taskView=new URLSearchParams(window.location.search).get('view')==='sprint-tasks';
  const initial=new URLSearchParams(window.location.search).get('tab');
  const [statsSlot,setStatsSlot]=useState<HTMLElement|null>(null);
  const [actionsSlot,setActionsSlot]=useState<HTMLElement|null>(null);
  const [barSlot,setBarSlot]=useState<HTMLElement|null>(null);
  // One sprint choice for the Overview, Planning and RCA tabs.
  const [sharedSprint,setSharedSprint]=useState('');
  const [tab,setTab]=useState<ResourceTab>(resourceTabs.some(([id])=>id===initial)?initial as ResourceTab:'overview');
  const choose=(next:ResourceTab)=>{
    setTab(next);
    const url=new URL(window.location.href);
    if(next==='overview')url.searchParams.delete('tab');else url.searchParams.set('tab',next);
    window.history.replaceState(null,'',url);
  };
  if(taskView)return <ResourceOverview api={api}/>;
  return <div className="resource-tabbed">
    <div className="resource-tabs-row">
      <nav className="resource-tabs" role="tablist" aria-label="SprintBoard sections">
        {resourceTabs.map(([id,label])=><button key={id} role="tab" type="button" aria-selected={tab===id} className={`resource-tab${tab===id?' active':''}`} onClick={()=>choose(id)}>{label}</button>)}
      </nav>
      <div className="resource-tab-stats" ref={setStatsSlot}/>
      <div className="resource-tab-actions" ref={setActionsSlot}/>
    </div>
    <ScrumProvider page={tab} statsSlot={statsSlot}>
      <div hidden={tab!=='overview'}><ResourceOverview api={api} sharedSprint={sharedSprint} onSharedSprint={setSharedSprint} actionsSlot={tab==='overview'?actionsSlot:null} barSlot={tab==='planning'?barSlot:null}/> </div>
      <div hidden={tab!=='roadmap'}><ResourceRoadmap api={api} statsSlot={tab==='roadmap'?statsSlot:null}/></div>
      <div className="pm-root" hidden={tab!=='scrum'}><Scrum/></div>
      <div className="pm-root" hidden={tab!=='planning'}><Planning toolsRef={setBarSlot} sharedSprint={sharedSprint} onSharedSprint={setSharedSprint}/></div>
      <div className="pm-root" hidden={tab!=='spent-time'}><SpentTime sharedSprint={sharedSprint} onSharedSprint={setSharedSprint}/></div>
      <div hidden={tab!=='rca'}><ResourceRca api={api} sharedSprint={sharedSprint} onSharedSprint={setSharedSprint}/></div>
    </ScrumProvider>
  </div>;
}
