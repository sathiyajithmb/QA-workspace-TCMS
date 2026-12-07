import {useEffect,useState} from 'react';
// @ts-ignore -- plain JS module
import {setLeavePrompt} from '../pm/lib/unsavedGuard';

type Request={save:()=>Promise<unknown>;resolve:(leave:boolean)=>void};

/** Shown when the user tries to leave the board while edits are not yet saved to the database. */
export default function UnsavedChangesDialog() {
  const [request,setRequest]=useState<Request|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>setLeavePrompt((next:Request)=>{
    // A second request while one is open must not leave the first hanging.
    setRequest(prev=>{prev?.resolve(false);return next;});
    setBusy(false);setError('');
  }),[]);
  useEffect(()=>{
    if(!request)return undefined;
    const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!busy)finish(false);};
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
  });
  if(!request)return null;
  const finish=(leave:boolean)=>{request.resolve(leave);setRequest(null);setError('');};
  const saveAndLeave=async()=>{
    setBusy(true);setError('');
    try{await request.save();finish(true);}
    catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}
  };
  return <div className="unsaved-backdrop" role="presentation" style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',display:'grid',placeItems:'center',zIndex:2000}}>
    <div role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title" aria-describedby="unsaved-text" className="panel" style={{maxWidth:440,width:'calc(100% - 32px)'}}>
      <h2 id="unsaved-title" style={{marginTop:0}}>Unsaved changes</h2>
      <p id="unsaved-text">Your latest edits have not been saved to the database yet. Save them before leaving?</p>
      {error&&<p className="warn" role="alert">Could not save: {error}</p>}
      <div className="resource-actions" style={{display:'flex',gap:8,justifyContent:'flex-end',flexWrap:'wrap'}}>
        <button type="button" className="secondary" disabled={busy} onClick={()=>finish(false)}>Stay on page</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>finish(true)}>Leave without saving</button>
        <button type="button" autoFocus disabled={busy} onClick={()=>void saveAndLeave()}>{busy?'Saving…':'Save and leave'}</button>
      </div>
    </div>
  </div>;
}
