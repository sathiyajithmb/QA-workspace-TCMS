import {useCallback, useEffect, useRef, useState} from 'react';
import {CalendarClock, ChevronRight, Folder, Play, Plus, X} from 'lucide-react';
import {Panel, Table} from '../components/ui';
import HtmlReportViewer from '../components/HtmlReportViewer';
import AutomationSchedules from './AutomationSchedules';

type Row = Record<string, any>;
type Api = (path:string, options?:RequestInit)=>Promise<any>;
type Section = 'Automations'|'Create automation'|'Schedules';

function moduleAndSubmodule(pipeline:Row) {
  const module=String(pipeline.module_name||'');
  const separator=pipeline.name.indexOf(' - ');
  if(separator>0)return {module:pipeline.name.slice(0,separator).trim(),submodule:pipeline.name.slice(separator+3).trim()};
  if(module){const legacyName=pipeline.name===module;const filename=String(pipeline.script_path||'').split('/').pop()?.replace(/\.sh$/i,'').replace(/^run[_-]?/i,'').replace(/[_-]+/g,' ').replace(/\b\w/g,char=>char.toUpperCase());return {module,submodule:legacyName?filename||pipeline.name:pipeline.name};}
  const filename=String(pipeline.script_path||'').split('/').pop()?.replace(/\.sh$/i,'').replace(/^run[_-]?/i,'').replace(/[_-]+/g,' ').replace(/\b\w/g,char=>char.toUpperCase());
  return {module:'Ic_automation',submodule:filename||pipeline.name};
}

function runOutcome(run:Row) {
  if(run.result==='SUCCESSFUL')return {label:'Passed',tone:'passed'};
  if(run.result==='FAILED'||run.result==='ERROR')return {label:'Failed',tone:'failed'};
  if(run.state==='IN_PROGRESS')return {label:'Running',tone:'running'};
  if(run.state==='PENDING'||run.state==='TRIGGERING')return {label:'Queued',tone:'neutral'};
  return {label:'Finished',tone:'neutral'};
}

function dateValue(value:string) {
  if(!value)return null;
  const date=new Date(/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)?value:value+'Z');
  return Number.isNaN(date.getTime())?null:date;
}

function runTime(value:string) {
  const date=dateValue(value);
  return date?date.toLocaleString():'—';
}

function relativeTime(value:string) {
  const date=dateValue(value);
  if(!date)return '—';
  const seconds=Math.max(0,Math.floor((Date.now()-date.getTime())/1000));
  if(seconds<60)return 'just now';
  const minutes=Math.floor(seconds/60);if(minutes<60)return `${minutes}m ago`;
  const hours=Math.floor(minutes/60);if(hours<24)return `${hours}h ago`;
  return `${Math.floor(hours/24)}d ago`;
}

function runDuration(run:Row) {
  const start=dateValue(run.started_at);
  if(!start)return run.state==='PENDING'?'—':'0s';
  const end=dateValue(run.finished_at)??new Date();
  const seconds=Math.max(0,Math.floor((end.getTime()-start.getTime())/1000));
  if(seconds<60)return `${seconds}s`;
  const minutes=Math.floor(seconds/60);
  return `${minutes}m ${seconds%60}s`;
}

export default function AutomationRunner({canManage,api}: {canManage:boolean;api:Api}) {
  const [section,setSection]=useState<Section>('Automations');
  const [selectedModuleId,setSelectedModuleId]=useState<number|null>(null);
  const [selectedPipelineId,setSelectedPipelineId]=useState<number|null>(null);
  const [modules,setModules]=useState<Row[]>([]);
  const [pipelines,setPipelines]=useState<Row[]>([]);
  const [runs,setRuns]=useState<Row[]>([]);
  const [activeRunCount,setActiveRunCount]=useState(0);
  const [runner,setRunner]=useState<{configured:boolean;online:boolean;scripts:string[]}>({configured:false,online:false,scripts:[]});
  const [moduleName,setModuleName]=useState('');
  const [name,setName]=useState('');
  const [scriptPath,setScriptPath]=useState('');
  const [busy,setBusy]=useState(false);
  const [runningId,setRunningId]=useState<number|null>(null);
  const [moduleRunProgress,setModuleRunProgress]=useState<{index:number;total:number;submodule:string}|null>(null);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [viewReport,setViewReport]=useState<Row|null>(null);
  const [reportRunId,setReportRunId]=useState<number|null>(null);
  const [consoleRunId,setConsoleRunId]=useState<number|null>(null);
  const [consoleText,setConsoleText]=useState('');
  const [consoleTruncated,setConsoleTruncated]=useState(false);
  const terminal=useRef<HTMLPreElement>(null);
  const seenReports=useRef(new Set<number>());
  const firstLoad=useRef(true);

  const load=useCallback(async()=>{
    const [moduleRows,pipelineRows,runRows,count]=await Promise.all([
      api('/automation/modules'),
      api('/automation/pipelines'),
      api('/automation/runs?offset=0&limit=100'),
      api('/automation/runs/count'),
    ]);
    setModules(moduleRows);
    setPipelines(pipelineRows);
    setRuns(runRows);
    setActiveRunCount(count.active);
    if(firstLoad.current){
      runRows.forEach((run:Row)=>{if(run.html_report_url)seenReports.current.add(run.id);});
      firstLoad.current=false;
    }else{
      const fresh=runRows.find((run:Row)=>run.html_report_url&&!seenReports.current.has(run.id));
      if(fresh){seenReports.current.add(fresh.id);setViewReport(fresh);setReportRunId(fresh.id);}
    }
  },[api]);

  useEffect(()=>{
    if(!canManage)return;
    let cancelled=false;
    const refresh=()=>{
      void api('/automation/local/status').then(result=>{if(!cancelled)setRunner(result);})
        .catch(reason=>{if(!cancelled)setError(reason instanceof Error?reason.message:String(reason));});
      void load().catch(reason=>{if(!cancelled)setError(reason instanceof Error?reason.message:String(reason));});
    };
    refresh();
    const interval=window.setInterval(refresh,5000);
    return ()=>{cancelled=true;window.clearInterval(interval);};
  },[api,canManage,load]);

  const selectedConsoleRun=runs.find(run=>run.id===consoleRunId);
  const consoleActive=!!selectedConsoleRun&&['PENDING','IN_PROGRESS'].includes(selectedConsoleRun.state);
  const selectedModule=modules.find(module=>module.id===selectedModuleId)||null;
  const modulePipelines=pipelines.filter(pipeline=>pipeline.module_id===selectedModuleId);
  useEffect(()=>{
    if(!consoleRunId)return;
    let cancelled=false;
    let offset=0;
    setConsoleText('');setConsoleTruncated(false);
    const refresh=async()=>{
      try{
        const result=await api(`/automation/runs/${consoleRunId}/logs?offset=${offset}`);
        if(cancelled)return;
        if(result.text)setConsoleText(current=>current+result.text);
        if(result.truncated)setConsoleTruncated(true);
        offset=result.next_offset;
      }catch(reason){if(!cancelled)setError(reason instanceof Error?reason.message:String(reason));}
    };
    void refresh();
    const interval=consoleActive?window.setInterval(()=>void refresh(),1000):undefined;
    return ()=>{cancelled=true;if(interval)window.clearInterval(interval);};
  },[api,consoleRunId,consoleActive]);
  useEffect(()=>{if(terminal.current)terminal.current.scrollTop=terminal.current.scrollHeight;},[consoleText]);
  useEffect(()=>{
    if(!viewReport)return;
    const closeOnEscape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setViewReport(null);setReportRunId(null);}};
    window.addEventListener('keydown',closeOnEscape);
    return ()=>window.removeEventListener('keydown',closeOnEscape);
  },[viewReport]);

  const task=async(action:()=>Promise<void>)=>{
    setBusy(true);setError('');setMessage('');
    try{await action();}catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
    finally{setBusy(false);setRunningId(null);}
  };

  if(!canManage)return <Panel title="Automation">Standalone automation is available to Admins and QA/Test Leads.</Panel>;

  const runPipeline=async(pipeline:Row)=>task(async()=>{
    setRunningId(pipeline.id);
    const run=await api(`/automation/pipelines/${pipeline.id}/run`,{method:'POST'});
    setConsoleRunId(run.id);setConsoleText('');setSection('Automations');setSelectedModuleId(pipeline.module_id);setSelectedPipelineId(pipeline.id);
    await load();
  });

  const runModule=async()=>task(async()=>{
    const sequence=[...modulePipelines];
    let passed=0;
    let failed=0;
    try{
      for(let index=0;index<sequence.length;index++){
        const pipeline=sequence[index];
        const submodule=moduleAndSubmodule(pipeline).submodule;
        setModuleRunProgress({index:index+1,total:sequence.length,submodule});
        setRunningId(pipeline.id);
        const run=await api(`/automation/pipelines/${pipeline.id}/run`,{method:'POST'});
        setConsoleRunId(run.id);setConsoleText('');setSelectedPipelineId(pipeline.id);
        let current=run;
        while(['PENDING','IN_PROGRESS'].includes(current.state)){
          await new Promise(resolve=>window.setTimeout(resolve,2000));
          const latest:Row[]=await api('/automation/runs?offset=0&limit=100');
          setRuns(latest);
          current=latest.find(item=>item.id===run.id)||current;
        }
        if(current.result==='SUCCESSFUL')passed++;else failed++;
      }
    }finally{
      setModuleRunProgress(null);
      setRunningId(null);
    }
    await load();
    setMessage(`Module run finished: ${passed} passed, ${failed} failed out of ${sequence.length} submodules.`);
  });

  const deletePipeline=async(pipeline:Row)=>{
    const {submodule}=moduleAndSubmodule(pipeline);
    if(!window.confirm(`Delete "${submodule}" and its schedules?`))return;
    await task(async()=>{
      await api(`/automation/pipelines/${pipeline.id}`,{method:'DELETE'});
      setSelectedPipelineId(null);
      setConsoleRunId(null);
      setViewReport(null);
      setReportRunId(null);
      await load();
      setMessage(`${submodule} deleted.`);
    });
  };

  return <div className="automation-workspace">
    <div className="automation-workspace-header">
      <div><span className="automation-workspace-kicker">WORKSPACE</span><h2>{section==='Automations'?(selectedPipelineId?'Builds':selectedModule?.name||'Modules'):section}</h2></div>
      <div className="automation-workspace-actions">
        <span className={`automation-runner-chip ${runner.online?'online':'offline'}`}><i/>{runner.online?'Runner online':'Runner offline'}</span>
        {!selectedModule&&<button onClick={()=>{setModuleName('');setName('');setScriptPath('');setSection('Create automation');}}><Plus size={16}/>Create automation</button>}
      </div>
    </div>
    <nav className="automation-subnav" aria-label="Automation sections">
      <button className={section==='Automations'?'active':''} onClick={()=>setSection('Automations')}>Modules</button>
      <button className={section==='Schedules'?'active':''} onClick={()=>setSection('Schedules')}><CalendarClock size={15}/>Schedules</button>
    </nav>

    {error&&<p role="alert" className="warning automation-flash">{error}</p>}
    {message&&<p role="status" className="automation-flash">{message}</p>}

    {section==='Create automation'&&<Panel title={selectedModule?'Create submodule':'Create automation'}>
      <div className="automation-pipeline-form">
        {!selectedModule&&<label>Module name<input value={moduleName} onChange={event=>setModuleName(event.target.value)} placeholder="e.g. Radiologist workflow" maxLength={100}/></label>}
        {selectedModule&&<label>Module<input value={selectedModule.name} readOnly/></label>}
        {selectedModule&&<label>Submodule name<input value={name} onChange={event=>setName(event.target.value)} placeholder="e.g. Worklist validation" maxLength={100}/></label>}
        {selectedModule&&<label>Code `.sh` file path<input list="automation-script-paths" value={scriptPath} onChange={event=>setScriptPath(event.target.value)} placeholder="/absolute/path/to/automation.sh" maxLength={1024}/></label>}
        {selectedModule&&<datalist id="automation-script-paths">{runner.scripts.map(path=><option key={path} value={path}/>)}</datalist>}
        {!selectedModule&&<button disabled={busy||!moduleName.trim()} onClick={()=>void task(async()=>{
          const created=await api('/automation/modules',{method:'POST',body:JSON.stringify({name:moduleName.trim()})});
          await load();setSelectedModuleId(created.id);setSelectedPipelineId(null);setModuleName('');setSection('Automations');setMessage('Module created. Add submodules inside it.');
        })}>{busy?'Creating…':'Create automation'}</button>}
        {selectedModule&&<button disabled={busy||!name.trim()||!scriptPath.trim().startsWith('/')||!scriptPath.trim().toLowerCase().endsWith('.sh')} onClick={()=>void task(async()=>{
          await api('/automation/pipelines',{method:'POST',body:JSON.stringify({name:name.trim(),module_id:selectedModule.id,script_path:scriptPath.trim()})});
          setName('');setScriptPath('');await load();setSection('Automations');setMessage('Submodule created. Open it to run a build.');
        })}>{busy?'Creating…':'Create submodule'}</button>}
      </div>
      {selectedModule&&!runner.configured&&<p className="warning">Local runner is not configured.</p>}
    </Panel>}

    {section==='Schedules'&&<AutomationSchedules open onClose={()=>setSection('Automations')} pipelines={pipelines} api={api}/>}

    {section==='Automations'&&<>
      <div className="automation-breadcrumb"><button onClick={()=>{setSelectedModuleId(null);setSelectedPipelineId(null);}}>Modules</button>{selectedModule&&<><ChevronRight size={14}/><button onClick={()=>setSelectedPipelineId(null)}>{selectedModule.name}</button></>}{selectedPipelineId&&<><ChevronRight size={14}/><span>{pipelines.find(item=>item.id===selectedPipelineId)?moduleAndSubmodule(pipelines.find(item=>item.id===selectedPipelineId)!).submodule:''}</span></>}</div>
      {!selectedModule&&<section className="automation-pipelines-section automation-browser">
        {!modules.length?<div className="automation-empty-state">No automations yet. Create one to get started.</div>:<div className="automation-module-cards">{modules.map(module=>{const ids=pipelines.filter(pipeline=>pipeline.module_id===module.id).map(pipeline=>pipeline.id);const latest=runs.find(run=>ids.includes(run.pipeline_id));return <button className="automation-module-card" key={module.id} onClick={()=>setSelectedModuleId(module.id)}><span className="automation-module-icon"><Folder size={22}/></span><span className="automation-module-info"><strong>{module.name}</strong><small>{module.submodule_count} submodule{module.submodule_count===1?'':'s'} · {latest?relativeTime(latest.started_at||latest.created_at):'No builds yet'}</small></span><ChevronRight size={18}/></button>})}</div>}
      </section>}
      {selectedModule&&!selectedPipelineId&&<section className="automation-pipelines-section automation-browser"><div className="automation-browser-heading"><div><h3>Submodules</h3>{moduleRunProgress&&<p role="status">Running {moduleRunProgress.index}/{moduleRunProgress.total}: {moduleRunProgress.submodule}</p>}</div><div className="automation-run-actions"><button disabled={busy||!runner.online||activeRunCount>0||!modulePipelines.length} onClick={()=>void runModule()}><Play size={15}/>{busy&&moduleRunProgress?'Running module…':'Run all'}</button><button onClick={()=>{setName('');setScriptPath('');setSection('Create automation');}}><Plus size={15}/>Create submodule</button></div></div>
        {!modulePipelines.length?<div className="automation-empty-state">No submodules yet. Add one to get started.</div>:<Table headers={['Submodule','Script','Last run','Status']}>{modulePipelines.map(pipeline=>{const submodule=moduleAndSubmodule(pipeline).submodule;const latest=runs.find(run=>run.pipeline_id===pipeline.id);const outcome=latest?runOutcome(latest):null;return <tr className="automation-browser-row" key={pipeline.id} onClick={()=>setSelectedPipelineId(pipeline.id)}><td><span className="automation-repo-name"><Folder size={18}/><strong>{submodule}</strong><ChevronRight size={15}/></span></td><td className="automation-script-path">{pipeline.script_path}</td><td>{latest?relativeTime(latest.started_at||latest.created_at):'—'}</td><td>{outcome?<span className={`automation-run-status ${outcome.tone}`}>{outcome.label}</span>:<span className="automation-build-none">No builds</span>}</td></tr>})}</Table>}
      </section>}
      {selectedModule&&selectedPipelineId&&(()=>{const selected=pipelines.find(item=>item.id===selectedPipelineId);if(!selected)return null;const submodule=moduleAndSubmodule(selected).submodule;const matchingRuns=runs.filter(run=>run.pipeline_id===selected.id);return <section className="automation-pipelines-section automation-browser">
        <div className="automation-browser-heading">
          <div><p className="automation-workspace-kicker">SUBMODULE</p><h3>{submodule}</h3><p className="automation-script-path">{selected.script_path}</p></div>
          <div className="automation-run-actions">
            <button disabled={busy||!runner.online||activeRunCount>0} onClick={()=>void runPipeline(selected)}><Play size={15}/>{busy&&runningId===selected.id?'Starting…':'Run'}</button>
            <button type="button" className="danger" disabled={busy} onClick={()=>void deletePipeline(selected)}>Delete submodule</button>
          </div>
        </div>
        {!runner.online&&<p className="warning">Local runner is offline.</p>}
        {matchingRuns.length===0?<div className="automation-empty-state">No builds yet. Select Run to start this submodule.</div>:<><h4 className="automation-builds-heading">Build history</h4><Table headers={['Build','Status','Started','Duration','Actions']}>{matchingRuns.map(run=>{const outcome=runOutcome(run);const started=run.started_at||run.created_at;return <tr key={run.id}><td><strong>#{run.id}</strong><small className="automation-run-id">{run.trigger_type==='scheduled'?'Scheduled':'Manual'} · {run.user_name||'—'}</small></td><td><span className={`automation-run-status ${outcome.tone}`}>{outcome.label}</span>{run.error&&<details className="automation-run-error"><summary>Details</summary><p>{run.error}</p></details>}</td><td><time title={runTime(started)}>{relativeTime(started)}</time></td><td>{runDuration(run)}</td><td><div className="automation-run-actions"><button className="secondary" onClick={()=>setConsoleRunId(run.id)}>Terminal</button>{run.html_report_url&&<button onClick={()=>{setViewReport(run);setReportRunId(run.id);}}>Report</button>}</div></td></tr>})}</Table></>}
        {selectedConsoleRun&&selectedConsoleRun.pipeline_id===selected.id&&<Panel title={`Build #${selectedConsoleRun.id} · ${submodule}`}><div className="automation-console-heading"><span className={`automation-run-status ${consoleActive?'running':runOutcome(selectedConsoleRun).tone}`}>{consoleActive?'In progress':runOutcome(selectedConsoleRun).label}</span></div><pre ref={terminal} className="automation-terminal" aria-live="polite">{consoleText||(consoleActive?'Waiting for runner output…':'No console output was recorded for this build.')}</pre>{consoleTruncated&&<p className="automation-history-note">Terminal output reached its 1,000,000 character storage limit.</p>}</Panel>}
      </section>})()}
    </>}
    {viewReport&&<div className="automation-report-modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget){setViewReport(null);setReportRunId(null);}}}>
      <section className="automation-report-modal" role="dialog" aria-modal="true" aria-labelledby="automation-report-title">
        <header className="automation-report-modal-header"><div><p className="automation-workspace-kicker">REPORT</p><h3 id="automation-report-title">Build #{reportRunId}</h3></div><button type="button" className="secondary" aria-label="Close report" title="Close report" autoFocus onClick={()=>{setViewReport(null);setReportRunId(null);}}><X size={16}/></button></header>
        <HtmlReportViewer key={viewReport.id} runId={viewReport.id} url={viewReport.html_report_url}/>
      </section>
    </div>}
  </div>;
}
