import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Search, X} from 'lucide-react';
// @ts-ignore -- plain JS modules
import {fetchScrum} from '../pm/lib/scrumStore';
// @ts-ignore -- plain JS modules
import {toPlainText} from '../pm/lib/richText';

type Row = Record<string, any>;
export type SearchTarget = {page: string; projectId?: number; params?: Record<string,string>};
type Entry = {key: string; group: string; title: string; subtitle: string; haystack: string; target: SearchTarget};

const GROUP_ORDER = ['Pages','Projects','Test cases','Plans','Cycles','Sprint tasks','Planning tasks','People'];
const PER_GROUP = 6;
const STALE_MS = 60_000;

const lower = (value: unknown) => String(value ?? '').toLowerCase();
const entry = (group: string, id: string|number, title: unknown, subtitle: unknown, extra: unknown, target: SearchTarget): Entry => ({
  key: `${group}:${id}`, group, title: String(title ?? '').trim() || '(untitled)', subtitle: String(subtitle ?? '').trim(),
  haystack: lower(`${title} ${subtitle} ${extra ?? ''}`), target
});

export default function GlobalSearch({api,pages,projectId,projects,cases,plans,cycles,users,canSeeBoard,isAdmin,onOpen}: {
  api: (path: string, options?: RequestInit) => Promise<any>;
  pages: string[]; projectId: number;
  projects: Row[]; cases: Row[]; plans: Row[]; cycles: Row[]; users: Row[];
  canSeeBoard: boolean; isAdmin: boolean;
  onOpen: (target: SearchTarget) => void;
}) {
  const [query,setQuery] = useState('');
  const [open,setOpen] = useState(false);
  const [active,setActive] = useState(0);
  const [loading,setLoading] = useState(false);
  const [remote,setRemote] = useState<Entry[]>([]);
  const loadedAt = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // Sources that live on other pages are fetched when the box is first used.
  const loadRemote = useCallback(async () => {
    if (Date.now() - loadedAt.current < STALE_MS) return;
    loadedAt.current = Date.now();
    setLoading(true);
    const found: Entry[] = [];
    const safe = async <T,>(job: () => Promise<T>, fallback: T): Promise<T> => { try { return await job(); } catch { return fallback; } };
    await Promise.all([
      Promise.all(projects.filter(p => !p.archived).map(async p => {
        const rows: Row[] = await safe(() => api(`/cases?project_id=${p.id}`), []);
        rows.forEach(c => found.push(entry('Test cases', `${p.id}-${c.id}`, `TC-${c.id}: ${c.title}`, p.name, `${c.preconditions ?? ''} ${c.description ?? ''} ${(c.tags ?? []).join?.(' ') ?? ''} ${c.priority ?? ''}`, {page:'Test Cases',projectId:p.id,params:{testcase:String(c.id),project:String(p.id)}})));
      })),
      canSeeBoard ? (async () => {
        const sprints: Row[] = await safe(() => api('/resources/sprints'), []);
        await Promise.all(sprints.map(async s => {
          const rows: Row[] = await safe(() => api(`/resources/sprints/${s.id}/items`), []);
          rows.filter(i => !i.archived).forEach(i => found.push(entry('Sprint tasks', i.id, i.task, `${s.name}${i.tester ? ` · ${i.tester}` : ''}`, `${i.item_id ?? ''} ${i.comment ?? ''} ${i.status ?? ''}`, {page:'SprintBoard',params:{task:String(i.id)}})));
        }));
      })() : Promise.resolve(),
      canSeeBoard ? (async () => {
        const board = await safe(() => fetchScrum(), null as any);
        (board?.people ?? []).forEach((person: Row) => {
          found.push(entry('People', person.id, person.name, person.role, '', {page:'SprintBoard',params:{tab:'planning'}}));
          (person.tasks ?? []).forEach((task: Row) => found.push(entry('Planning tasks', task.id, task.title, `${person.name} · ${task.status}`, toPlainText(task.notes), {page:'SprintBoard',params:{tab:'planning'}})));
        });
      })() : Promise.resolve()
    ]);
    setRemote(found);
    setLoading(false);
  }, [api, projects, canSeeBoard]);

  const local = useMemo<Entry[]>(() => [
    ...pages.map(p => entry('Pages', p, p, 'Go to page', '', {page:p})),
    ...projects.map(p => entry('Projects', p.id, p.name, p.key, p.description, {page:'Projects',projectId:p.id})),
    ...cases.map(c => { const pid = c.project_id ?? projectId; return entry('Test cases', `${pid}-${c.id}`, `TC-${c.id}: ${c.title}`, projects.find(p => p.id === pid)?.name ?? 'Current project', `${c.preconditions ?? ''} ${c.description ?? ''}`, {page:'Test Cases',projectId:pid,params:{testcase:String(c.id),project:String(pid)}}); }),
    ...plans.map(p => entry('Plans', p.id, p.name, p.release, p.scope, {page:'Plans & Cycles'})),
    ...cycles.map(c => entry('Cycles', c.id, c.name, c.environment, '', {page:'Plans & Cycles'})),
    ...(isAdmin ? users.map(u => entry('People', `u${u.id}`, u.name, u.email, '', {page:'Admin'})) : [])
  ], [pages, projects, projectId, cases, plans, cycles, users, isAdmin]);

  const results = useMemo(() => {
    const tokens = lower(query).split(/\s+/).filter(Boolean);
    if (!tokens.length) return [] as Entry[];
    // The loaded copy of a test case wins over the current-project copy.
    const seen = new Set<string>();
    const all = [...remote, ...local].filter(item => !seen.has(item.key) && seen.add(item.key));
    const hits = all.filter(item => tokens.every(token => item.haystack.includes(token)));
    const rank = (item: Entry) => lower(item.title).startsWith(tokens[0]) ? 0 : lower(item.title).includes(tokens[0]) ? 1 : 2;
    const grouped: Entry[] = [];
    GROUP_ORDER.forEach(group => grouped.push(...hits.filter(item => item.group === group).sort((a, b) => rank(a) - rank(b)).slice(0, PER_GROUP)));
    return grouped;
  }, [query, remote, local]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as HTMLElement)?.tagName) || (event.target as HTMLElement)?.isContentEditable;
      if ((event.key === 'k' && (event.ctrlKey || event.metaKey)) || (event.key === '/' && !typing)) {
        event.preventDefault(); input.current?.focus(); input.current?.select();
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  const choose = (item: Entry | undefined) => {
    if (!item) return;
    setOpen(false); setQuery(''); input.current?.blur();
    onOpen(item.target);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { setOpen(false); input.current?.blur(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(i + 1, Math.max(results.length - 1, 0))); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (event.key === 'Enter') { event.preventDefault(); choose(results[active]); }
  };

  let lastGroup = '';
  return <div className="global-search" ref={box} role="search">
    <Search size={15} className="global-search-icon" aria-hidden="true"/>
    <input ref={input} type="search" className="global-search-input" placeholder="Search everything…  ( / )" aria-label="Search everything"
      value={query} autoComplete="off" role="combobox" aria-expanded={open && !!query.trim()} aria-controls="global-search-results"
      onFocus={() => { setOpen(true); void loadRemote(); }} onChange={event => { setQuery(event.target.value); setOpen(true); }} onKeyDown={onKeyDown}/>
    {query&&<button type="button" className="global-search-clear" aria-label="Clear search" onMouseDown={event => event.preventDefault()} onClick={() => { setQuery(''); input.current?.focus(); }}><X size={14}/></button>}
    {open&&query.trim()&&<div className="global-search-results" id="global-search-results" role="listbox">
      {results.map((item, index) => {
        const heading = item.group !== lastGroup ? item.group : '';
        lastGroup = item.group;
        return <React.Fragment key={item.key}>
          {heading&&<div className="global-search-group">{heading}</div>}
          <button type="button" role="option" aria-selected={index === active} className={`global-search-option ${index === active ? 'active' : ''}`}
            onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
            <span className="global-search-title">{item.title}</span>{item.subtitle&&<small>{item.subtitle}</small>}
          </button>
        </React.Fragment>;
      })}
      {!results.length&&<p className="global-search-empty">{loading ? 'Searching…' : `No results for “${query.trim()}”`}</p>}
      {!!results.length&&loading&&<p className="global-search-empty">Loading more…</p>}
    </div>}
  </div>;
}
