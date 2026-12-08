import {useEffect, useState} from 'react';
import {Field, SelectField, Table} from '../components/ui';

type Row = Record<string, any>;
type Api = (path:string, options?:RequestInit)=>Promise<any>;

function scheduledTime(value:string, timezone:string) {
  return new Intl.DateTimeFormat(undefined,{timeZone:timezone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
}

export default function AutomationSchedules({open,onClose,pipelines,api}: {
  open:boolean;onClose:()=>void;pipelines:Row[];api:Api;
}) {
  const [schedules,setSchedules]=useState<Row[]>([]);
  const [loading,setLoading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const blank=()=>({name:'',pipeline_id:pipelines[0]?.id??0,frequency:'once',timezone:'Asia/Kolkata',start_local:'',enabled:true});
  const [form,setForm]=useState(blank);
  const pipelineIds=pipelines.map(pipeline=>pipeline.id).join(',');

  useEffect(()=>{
    if(!open)return;
    let active=true;
    setLoading(true);setError('');setMessage('');setForm(blank());
    const refresh=()=>void api('/automation/pipeline-schedules').then(rows=>{if(active)setSchedules(rows);})
      .catch(reason=>{if(active)setError(reason instanceof Error?reason.message:String(reason));})
      .finally(()=>{if(active)setLoading(false);});
    refresh();
    const interval=window.setInterval(refresh,15000);
    return ()=>{active=false;window.clearInterval(interval);};
  },[open,pipelineIds,api]);

  const action=async(task:()=>Promise<void>)=>{
    setBusy(true);setError('');setMessage('');
    try{await task();setSchedules(await api('/automation/pipeline-schedules'));}
    catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
    finally{setBusy(false);}
  };

  if(!open)return null;
  return <section className="automation-schedules-page" aria-labelledby="automation-schedules-title">
    <div className="automation-schedule-page-header"><div><p className="eyebrow">AUTOMATIONS</p><h2 id="automation-schedules-title">Automation schedules</h2></div><button className="secondary" onClick={onClose}>Back to automations</button></div>
    <p>Schedule a saved local automation. The local runner must be online at the scheduled time. Run output and reports appear in Automation.</p>
    {error&&<p role="alert" className="warning">{error}</p>}{message&&<p role="status">{message}</p>}
    {loading?<p role="status">Loading schedules…</p>:schedules.length===0?<p>No schedules yet.</p>:<Table headers={['Schedule','Automation','Repeat','Next run','Status','Last run','Actions']}>
      {schedules.map(row=><tr key={row.id}>
        <td><b>{row.name}</b>{row.last_error&&<p className="warning">{row.last_error}</p>}</td>
        <td>{row.pipeline_name}</td><td>{row.frequency}</td>
        <td>{row.enabled?scheduledTime(row.next_run_at,row.timezone):'—'}</td>
        <td><span className={`automation-run-status ${row.enabled?'passed':row.last_error?'failed':'neutral'}`}>{row.enabled?'Enabled':row.last_error?'Needs attention':row.frequency==='once'&&row.last_run_id?'Completed':'Disabled'}</span></td>
        <td>{row.last_run_id?`#${row.last_run_id}`:'—'}</td>
        <td><div className="automation-schedule-actions">
          <button className="secondary" disabled={busy} onClick={()=>void action(async()=>{
            await api(`/automation/pipeline-schedules/${row.id}`,{method:'PATCH',body:JSON.stringify({enabled:!row.enabled})});
            setMessage(row.enabled?'Schedule disabled.':'Schedule enabled.');
          })}>{row.enabled?'Disable':'Enable'}</button>
          <button className="danger" disabled={busy} onClick={()=>void action(async()=>{
            await api(`/automation/pipeline-schedules/${row.id}`,{method:'DELETE'});setMessage('Schedule removed.');
          })}>Remove</button>
        </div></td>
      </tr>)}
    </Table>}
    <form className="automation-schedule-form" onSubmit={event=>{event.preventDefault();void action(async()=>{
      await api('/automation/pipeline-schedules',{method:'POST',body:JSON.stringify(form)});
      setMessage('Schedule created.');setForm(blank());
    });}}>
      <h3>Create schedule</h3>
      {!pipelines.length?<p>Create an automation before scheduling a run.</p>:<div className="grid">
        <Field name="scheduleName" label="Schedule name" value={form.name} required onChange={name=>setForm(f=>({...f,name}))}/>
        <SelectField label="Automation" value={form.pipeline_id} onChange={value=>setForm(f=>({...f,pipeline_id:Number(value)}))} items={pipelines.map(row=>({value:row.id,label:row.name}))}/>
        <SelectField label="Frequency" value={form.frequency} onChange={frequency=>setForm(f=>({...f,frequency}))} items={[{value:'once',label:'Once'},{value:'daily',label:'Daily'},{value:'weekly',label:'Weekly'}]}/>
        <Field name="scheduleStart" label="Start date and time" type="datetime-local" value={form.start_local} required onChange={start_local=>setForm(f=>({...f,start_local}))}/>
        <SelectField label="Timezone" value={form.timezone} onChange={timezone=>setForm(f=>({...f,timezone}))} items={[{value:'Asia/Kolkata',label:'IST (Asia/Kolkata)'},{value:'UTC',label:'UTC'}]}/>
      </div>}
      <p>Daily and weekly schedules repeat at the selected local time. One-time runs are disabled after they are queued.</p>
      <label><input type="checkbox" checked={form.enabled} onChange={event=>setForm(f=>({...f,enabled:event.target.checked}))}/> Schedule enabled</label>
      <div className="buttons"><button type="submit" disabled={busy||!pipelines.length||!form.pipeline_id||!form.name.trim()||!form.start_local}>{busy?'Saving…':'Create schedule'}</button></div>
    </form>
  </section>;
}
