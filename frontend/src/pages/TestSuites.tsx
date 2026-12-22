import type React from 'react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Paperclip, Pencil, Plus, Trash2, X} from 'lucide-react';

type Row = Record<string, any>;
type Api = (path: string, options?: RequestInit) => Promise<any>;
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const STATES = ['Draft', 'Active', 'Deprecated'];
const SOURCES = ['Manual', 'Playwright', 'Excel import', 'API', 'Azure DevOps', 'Other'];
const ALL = 'all';
const UNSORTED = 'none';

/** Where a case came from: what was recorded, else Manual for hand-made cases. */
const sourceOf = (c: Row) => c.import_metadata?.test_source || (c.import_metadata?.source === 'automation' ? 'Automation' : c.import_metadata?.source_id ? 'Excel import' : 'Manual');
type Step = {id: string; action: string; expected: string; stored: boolean};
const stepId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const blankStep = (): Step => ({id: stepId(), action: '', expected: '', stored: false});
type Draft = {id: number; title: string; state: string; priority: string; folder_id: number | null; source: string; preconditions: string; steps: Step[]; custom_values: Row; import_metadata: Row};
const blankDraft = (folder: number | null): Draft => ({id: 0, title: '', state: 'Active', priority: 'Medium', folder_id: folder, source: 'Manual', preconditions: '', steps: [blankStep()], custom_values: {}, import_metadata: {}});

/**
 * Test suites and the test cases inside them, laid out like Azure DevOps Test Plans:
 * a suite tree on the left, the cases of the selected suite on the right, and a
 * work-item style form (title, state, steps grid) to create or edit a case.
 */
export default function TestSuites({projectId, canWrite, api, onChanged, onSelectSuite, reloadSignal = 0}: {projectId: number; canWrite: boolean; api: Api; onChanged: () => Promise<void>; onSelectSuite?: (suite: {id: number | null; name: string}) => void; reloadSignal?: number}) {
  const [folders, setFolders] = useState<Row[]>([]);
  const [cases, setCases] = useState<Row[]>([]);
  const [selected, setSelected] = useState<string | number>(ALL);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState('');
  const [state, setState] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [quick, setQuick] = useState('');
  const [suiteName, setSuiteName] = useState<string | null>(null); // non-null = naming a new suite
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openFiles, setOpenFiles] = useState('');
  const [files, setFiles] = useState<Row[]>([]); // attachments of the case being edited

  const load = useCallback(async () => {
    const rows: Row[] = [];
    for (let offset = 0; ; offset += 500) {
      const batch: Row[] = await api(`/cases?project_id=${projectId}&limit=500&offset=${offset}`);
      rows.push(...batch);
      if (batch.length < 500) break;
    }
    const suites: Row[] = await api(`/folders?project_id=${projectId}`);
    setCases(rows);
    setFolders(suites);
  }, [api, projectId]);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    load().catch(reason => live && setError(String(reason instanceof Error ? reason.message : reason)));
    return () => { live = false; };
  }, [load, projectId, reloadSignal]); // reloadSignal: the page imported cases behind this view's back

  const linkedCase = useRef(false);
  const wantedCase = useRef(Number(new URLSearchParams(window.location.search).get('testcase')) || 0);
  // The open test case is the browser address: copy it from the address bar to share the case.
  useEffect(() => {
    if (!draft?.id && wantedCase.current && !linkedCase.current) return;
    const url = new URL(window.location.href);
    if (draft?.id) { url.searchParams.set('testcase', String(draft.id)); url.searchParams.set('project', String(projectId)); }
    else { url.searchParams.delete('testcase'); url.searchParams.delete('project'); }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [draft?.id, projectId]);
  useEffect(() => {
    if (linkedCase.current || !cases.length) return;
    const wanted = wantedCase.current;
    if (!wanted) return;
    linkedCase.current = true;
    void openEditor(wanted);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cases]);

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try { await task(); await load(); await onChanged(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };

  const children = useMemo(() => {
    const map = new Map<number | null, Row[]>();
    for (const f of folders) {
      const key = f.parent_id ?? null;
      map.set(key, [...(map.get(key) ?? []), f]);
    }
    return map;
  }, [folders]);
  const countIn = useMemo(() => {
    const direct = new Map<number | null, number>();
    for (const c of cases) if (!c.archived) direct.set(c.folder_id ?? null, (direct.get(c.folder_id ?? null) ?? 0) + 1);
    return direct;
  }, [cases]);
  const suiteNameOf = (id: number | null) => (id ? folders.find(f => f.id === id)?.name ?? '' : '');
  const current = typeof selected === 'number' ? folders.find(f => f.id === selected) : undefined;
  // Tell the page which suite is open, so an Excel import lands in it.
  const suiteId = current ? current.id as number : null;
  const suiteLabel = current ? String(current.name) : '';
  useEffect(() => { onSelectSuite?.({id: suiteId, name: suiteLabel}); }, [onSelectSuite, suiteId, suiteLabel]);

  const shown = cases.filter(c => {
    if (c.archived) return false;
    if (selected === UNSORTED && c.folder_id) return false;
    if (typeof selected === 'number' && c.folder_id !== selected) return false;
    if (priority && c.priority !== priority) return false;
    if (state && c.status !== state) return false;
    if (search.trim() && !`${c.title} TC-${c.id}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });
  const shownIds = shown.map(c => c.id);
  const allPicked = shownIds.length > 0 && shownIds.every(id => picked.includes(id));

  const addSuite = () => {
    const name = (suiteName ?? '').trim();
    if (!name) { setSuiteName(null); return; }
    const parent = typeof selected === 'number' ? `&parent_id=${selected}` : '';
    setSuiteName(null);
    void run(() => api(`/folders?project_id=${projectId}&name=${encodeURIComponent(name)}${parent}`, {method: 'POST'}));
  };
  const renameSuite = () => {
    const name = (renaming ?? '').trim();
    setRenaming(null);
    if (!name || !current || name === current.name) return;
    void run(() => api(`/folders/${current.id}`, {method: 'PUT', body: JSON.stringify({name})}));
  };
  const deleteSuite = () => {
    if (!current) return;
    if (!window.confirm(`Delete the suite "${current.name}"? Its test cases and sub-suites are kept and move up one level.`)) return;
    const parent = current.parent_id ?? ALL;
    void run(async () => { await api(`/folders/${current.id}`, {method: 'DELETE'}); setSelected(parent); });
  };

  const quickAdd = () => {
    const title = quick.trim();
    if (!title) return;
    setQuick('');
    void run(() => api('/cases', {method: 'POST', body: JSON.stringify({project_id: projectId, title, priority: 'Medium', kind: 'Manual', status: 'Active', folder_id: typeof selected === 'number' ? selected : null, steps: [], import_metadata: {test_source: 'Manual'}})}));
  };

  const openEditor = async (id: number) => {
    try {
      const c = await api(`/cases/${id}`);
      const steps: Row[] = c.steps ?? [];
      setDraft({
        id, title: c.title, state: c.status, priority: c.priority, folder_id: c.folder_id ?? null, source: sourceOf(c),
        preconditions: c.preconditions ?? '', steps: steps.length ? steps.map(s => ({id: s.id || stepId(), action: s.action ?? '', expected: s.expected ?? '', stored: Boolean(s.id)})) : [blankStep()],
        custom_values: c.custom_values ?? {}, import_metadata: c.import_metadata ?? {},
      });
      setFiles(await api(`/cases/${id}/attachments`));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const draftBody = (draft: Draft) => ({
      project_id: projectId, title: draft.title.trim(), priority: draft.priority, kind: draft.source === 'Manual' ? 'Manual' : 'Automated', status: draft.state,
      folder_id: draft.folder_id, preconditions: draft.preconditions,
      steps: draft.steps.filter(s => s.action.trim() || s.expected.trim() || files.some(f => f.step_id === s.id)).map(s => ({id: s.id, action: s.action.trim(), expected: s.expected.trim()})),
      custom_values: draft.custom_values, import_metadata: {...draft.import_metadata, test_source: draft.source},
    });
  /** Saves the form; every step now has its stored id, so files can hang on it. */
  const persist = async (draft: Draft): Promise<Draft> => {
    const saved = await api(draft.id ? `/cases/${draft.id}` : '/cases', {method: draft.id ? 'PUT' : 'POST', body: JSON.stringify(draftBody(draft))});
    return {...draft, id: saved.id, steps: draft.steps.map(st => ({...st, stored: true}))};
  };
  const saveDraft = (close: boolean) => {
    if (!draft) return;
    if (!draft.title.trim()) { setError('A test case needs a title.'); return; }
    void run(async () => {
      const next = await persist(draft);
      if (close) { setDraft(null); setFiles([]); } else setDraft(next);
    });
  };
  const attach = (step: Step, list: FileList | null) => {
    if (!draft || !list?.length) return;
    if (!draft.title.trim()) { setError('Give the test case a title before attaching files.'); return; }
    const chosen = Array.from(list);
    void run(async () => {
      // The case and this step must exist on the server before a file can belong to them.
      let current = draft;
      if (!current.id || !current.steps.find(x => x.id === step.id)?.stored) { current = await persist(current); setDraft(current); }
      for (const file of chosen) {
        const body = new FormData();
        body.append('file', file);
        await api(`/cases/${current.id}/attachments?step_id=${encodeURIComponent(step.id)}`, {method: 'POST', body});
      }
      setFiles(await api(`/cases/${current.id}/attachments`));
    });
  };
  const removeFile = (file: Row) => {
    if (!window.confirm(`Remove ${file.filename}?`)) return;
    void run(async () => { await api(`/attachments/${file.id}`, {method: 'DELETE'}); setFiles(cur => cur.filter(x => x.id !== file.id)); });
  };
  const setStep = (index: number, patch: Partial<{action: string; expected: string}>) =>
    setDraft(d => d && ({...d, steps: d.steps.map((s, i) => (i === index ? {...s, ...patch} : s))}));

  const moveTo = (value: string) => {
    if (!picked.length || value === '') return;
    const folder_id = value === UNSORTED ? null : Number(value);
    void run(async () => { await api(`/cases/move?project_id=${projectId}`, {method: 'POST', body: JSON.stringify({case_ids: picked, folder_id})}); setPicked([]); });
  };
  const archivePicked = () => {
    if (!picked.length || !window.confirm(`Archive ${picked.length} test case(s)?`)) return;
    void run(async () => { await api(`/cases/bulk-archive?project_id=${projectId}`, {method: 'POST', body: JSON.stringify(picked)}); setPicked([]); });
  };

  const node = (f: Row, depth: number): React.ReactElement => {
    const kids = children.get(f.id) ?? [];
    const open = !collapsed.has(f.id);
    return <li key={f.id}>
      <div className={`suite-row${selected === f.id ? ' on' : ''}`} style={{paddingLeft: 8 + depth * 16}}>
        <button type="button" className="suite-twist" aria-label={open ? 'Collapse' : 'Expand'} disabled={!kids.length} onClick={() => setCollapsed(cur => { const next = new Set(cur); if (next.has(f.id)) next.delete(f.id); else next.add(f.id); return next; })}>
          {kids.length ? (open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>) : <span style={{width: 14}}/>}
        </button>
        <button type="button" className="suite-name" onClick={() => setSelected(f.id)}>
          {selected === f.id ? <FolderOpen size={15}/> : <Folder size={15}/>}<span>{f.name}</span><small>{countIn.get(f.id) ?? 0}</small>
        </button>
      </div>
      {kids.length > 0 && open && <ul>{kids.map(k => node(k, depth + 1))}</ul>}
    </li>;
  };

  if (!projectId) return null;
  return <section className="suites" aria-label="Test suites and test cases">
    {error && <div className="error" role="alert">{error}</div>}
    <div className="suites-layout">
      <aside className="suites-tree" aria-label="Test suites">
        <div className="suites-tree-head">
          <strong>Test suites</strong>
          {canWrite && <button type="button" className="secondary" title={current ? `New suite inside ${current.name}` : 'New suite'} onClick={() => setSuiteName('')}><FolderPlus size={15}/>New suite</button>}
        </div>
        {suiteName !== null && <form className="suite-new" onSubmit={e => { e.preventDefault(); addSuite(); }}>
          <input autoFocus aria-label="New suite name" placeholder={current ? `New suite in ${current.name}` : 'New suite name'} value={suiteName} onChange={e => setSuiteName(e.target.value)} onKeyDown={e => e.key === 'Escape' && setSuiteName(null)}/>
          <button type="submit" disabled={!suiteName.trim()}>Add</button>
        </form>}
        <ul className="suite-list">
          <li><div className={`suite-row${selected === ALL ? ' on' : ''}`}><button type="button" className="suite-name" onClick={() => setSelected(ALL)}><Folder size={15}/><span>All test cases</span><small>{cases.filter(c => !c.archived).length}</small></button></div></li>
          {(children.get(null) ?? []).map(f => node(f, 0))}
          <li><div className={`suite-row${selected === UNSORTED ? ' on' : ''}`}><button type="button" className="suite-name" onClick={() => setSelected(UNSORTED)}><Folder size={15}/><span>No suite</span><small>{countIn.get(null) ?? 0}</small></button></div></li>
        </ul>
      </aside>

      <div className="suites-cases">
        <div className="suites-head">
          {renaming !== null && current
            ? <form onSubmit={e => { e.preventDefault(); renameSuite(); }}><input autoFocus aria-label="Suite name" value={renaming} onChange={e => setRenaming(e.target.value)} onBlur={renameSuite} onKeyDown={e => e.key === 'Escape' && setRenaming(null)}/></form>
            : <h3>{selected === ALL ? 'All test cases' : selected === UNSORTED ? 'Test cases with no suite' : current?.name ?? ''}</h3>}
          {current && canWrite && <>
            <button type="button" className="secondary" title="Rename this suite" onClick={() => setRenaming(current.name)}><Pencil size={14}/></button>
            <button type="button" className="secondary" title="Delete this suite" onClick={deleteSuite}><Trash2 size={14}/></button>
          </>}
          <span className="suites-count">{shown.length} test case(s)</span>
          <div className="spacer"/>
          <input type="search" aria-label="Search test cases" placeholder="Search title or ID" value={search} onChange={e => setSearch(e.target.value)}/>
          <select aria-label="Priority" value={priority} onChange={e => setPriority(e.target.value)}><option value="">Any priority</option>{PRIORITIES.map(p => <option key={p}>{p}</option>)}</select>
          <select aria-label="State" value={state} onChange={e => setState(e.target.value)}><option value="">Any state</option>{STATES.map(p => <option key={p}>{p}</option>)}</select>
          {canWrite && <button type="button" onClick={() => { setFiles([]); setDraft(blankDraft(typeof selected === 'number' ? selected : null)); }}><Plus size={15}/>New test case</button>}
        </div>

        {picked.length > 0 && <div className="suites-bulk">
          <strong>{picked.length} selected</strong>
          <select aria-label="Move to suite" value="" onChange={e => moveTo(e.target.value)}>
            <option value="">Move to suite…</option><option value={UNSORTED}>No suite</option>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <button type="button" className="secondary" onClick={archivePicked}>Archive</button>
          <button type="button" className="link" onClick={() => setPicked([])}>Clear</button>
        </div>}

        <div className="table-wrap suites-table">
          <table>
            <thead><tr>
              <th><input type="checkbox" aria-label="Select all" checked={allPicked} onChange={e => setPicked(e.target.checked ? shownIds : [])}/></th>
              <th>ID</th><th>Title</th><th>State</th><th>Priority</th><th>Steps</th><th>Test source</th>{selected === ALL && <th>Suite</th>}<th>Version</th>
            </tr></thead>
            <tbody>
              {canWrite && <tr className="suite-quick"><td/><td/><td colSpan={selected === ALL ? 7 : 6}>
                <input aria-label="Quick add test case" placeholder={`Click and type a title, then press Enter to add a test case${current ? ` to ${current.name}` : ''}`} value={quick} disabled={busy} onChange={e => setQuick(e.target.value)} onKeyDown={e => e.key === 'Enter' && quickAdd()}/>
              </td></tr>}
              {shown.map(c => <tr key={c.id} className={picked.includes(c.id) ? 'picked' : undefined}>
                <td><input type="checkbox" aria-label={`Select TC-${c.id}`} checked={picked.includes(c.id)} onChange={e => setPicked(cur => e.target.checked ? [...cur, c.id] : cur.filter(x => x !== c.id))}/></td>
                <td><button type="button" className="link" title="Open this test case" onClick={() => void openEditor(c.id)}>{c.import_metadata?.source_id || `TC-${c.id}`}</button></td>
                <td><button type="button" className="link" onClick={() => void openEditor(c.id)}>{c.title}</button></td>
                <td><span className={`suite-state s-${String(c.status).toLowerCase()}`}>{c.status}</span></td>
                <td>{c.priority}</td>
                <td>{(c.steps ?? []).length}</td>
                <td>{sourceOf(c)}</td>
                {selected === ALL && <td>{suiteNameOf(c.folder_id) || '—'}</td>}
                <td>v{c.version}</td>
              </tr>)}
              {!shown.length && <tr><td colSpan={selected === ALL ? 9 : 8} className="task-empty">{cases.length ? 'No test cases match here.' : 'No test cases yet. Type a title above or choose New test case.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    {draft && <div className="suite-modal-backdrop" onMouseDown={e => e.target === e.currentTarget && (setDraft(null), setFiles([]))}>
      <div className="suite-modal" role="dialog" aria-modal="true" aria-label={draft.id ? `Test case TC-${draft.id}` : 'New test case'}>
        <header>
          <span className="suite-modal-kind">🧪 {draft.id ? `Test Case TC-${draft.id}` : 'New Test Case'}</span>
          <button type="button" className="secondary" aria-label="Close" onClick={() => { setDraft(null); setFiles([]); }}><X size={15}/></button>
        </header>
        <div className="suite-modal-body">
          <input className="suite-title" aria-label="Title" autoFocus placeholder="Enter title" value={draft.title} onChange={e => setDraft({...draft, title: e.target.value})}/>
          <div className="suite-fields">
            <label>State<select value={draft.state} onChange={e => setDraft({...draft, state: e.target.value})}>{STATES.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Priority<select value={draft.priority} onChange={e => setDraft({...draft, priority: e.target.value})}>{PRIORITIES.map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Test suite<select value={draft.folder_id ?? ''} onChange={e => setDraft({...draft, folder_id: e.target.value ? Number(e.target.value) : null})}><option value="">No suite</option>{folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
            <label>Test source<select value={draft.source} onChange={e => setDraft({...draft, source: e.target.value})}>{[...new Set([...SOURCES, draft.source])].map(s => <option key={s}>{s}</option>)}</select></label>
          </div>
          <label className="suite-summary">Summary / preconditions<textarea rows={2} value={draft.preconditions} onChange={e => setDraft({...draft, preconditions: e.target.value})}/></label>
          <h4>Steps</h4>
          <table className="suite-steps">
            <thead><tr><th>#</th><th>Action</th><th>Expected result</th><th>Attachments</th><th/></tr></thead>
            <tbody>
              {draft.steps.map((s, i) => <tr key={i}>
                <td>{i + 1}</td>
                <td><textarea rows={1} aria-label={`Step ${i + 1} action`} value={s.action} onChange={e => setStep(i, {action: e.target.value})}/></td>
                <td><textarea rows={1} aria-label={`Step ${i + 1} expected result`} value={s.expected} onChange={e => setStep(i, {expected: e.target.value})}/></td>
                <td className="step-files">
                  {canWrite && <label className="step-attach" title="Attach files to this step (PNG, JPG, WEBP, TXT, LOG)" aria-label={`Attach files to step ${i + 1}`}><Paperclip size={15}/><input type="file" multiple style={{display: 'none'}} accept=".png,.jpg,.jpeg,.webp,.txt,.log" disabled={busy} onChange={e => { attach(s, e.target.files); e.target.value = ''; }}/></label>}
                  {files.filter(f => f.step_id === s.id).length > 0 && <button type="button" className="step-count" title="Show the attachments of this step" aria-expanded={openFiles === s.id} onClick={() => setOpenFiles(cur => cur === s.id ? '' : s.id)}>{files.filter(f => f.step_id === s.id).length}</button>}
                  {openFiles === s.id && <ul className="step-file-list">{files.filter(f => f.step_id === s.id).map(f => <li key={f.id}><a href={`/api/attachments/${f.id}`} title={`Download ${f.filename}`}>{f.filename}</a><button type="button" aria-label={`Remove ${f.filename}`} onClick={() => removeFile(f)}>×</button></li>)}</ul>}
                </td>
                <td><button type="button" className="secondary" aria-label={`Remove step ${i + 1}`} onClick={() => setDraft({...draft, steps: draft.steps.length > 1 ? draft.steps.filter((_, j) => j !== i) : [blankStep()]})}><X size={13}/></button></td>
              </tr>)}
            </tbody>
          </table>
          <button type="button" className="link" onClick={() => setDraft({...draft, steps: [...draft.steps, blankStep()]})}>+ Add a step</button>
        </div>
        <footer>
          {draft.id > 0 && <small className="muted">Saving stores a new version of this case.</small>}
          <div className="spacer"/>
          <button type="button" className="secondary" onClick={() => { setDraft(null); setFiles([]); }}>Cancel</button>
          <button type="button" className="secondary" disabled={busy || !canWrite} onClick={() => saveDraft(false)}>Save</button>
          <button type="button" disabled={busy || !canWrite} onClick={() => saveDraft(true)}>Save &amp; Close</button>
        </footer>
      </div>
    </div>}
  </section>;
}
