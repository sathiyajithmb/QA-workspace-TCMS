import React from 'react'
import { useEffect, useMemo, useState } from 'react'
import { BACKLOG, logEvent, isCurrentSprint, sprintLabel, sprintRange, todayISO } from '../lib/scrum'
import { useScrum } from '../lib/scrumState'
import RecipientPicker from './RecipientPicker'
import { renderBugChartPng } from '../lib/bugTrend'
import {
  defaultReviewPair,
  isValidEmail,
  parseAddresses,
  planningSummary,
  standupSummary
} from '../lib/planningMail'

const NONE = ''

/**
 * Planning summary email: what was finished in the sprint that just ended and
 * what is planned for the next one, previewed before anything is sent. The
 * preview is exactly what goes out; Send hands it to the QA backend's mail
 * settings, and the copy and mail-app buttons work without them.
 */
export default function PlanningSummaryDialog({ onClose, mode = 'planning' }) {
  const standup = mode === 'standup'
  const { people, setPeople, sprints, view, setView, day: boardDay } = useScrum()
  // Task links in the email point at the app's public address (QA_PUBLIC_URL), else this page's.
  const [baseUrl, setBaseUrl] = useState(window.location.origin)
  useEffect(() => {
    let live = true
    fetch('/api/resources/public-url', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d?.url && setBaseUrl(d.url))
      .catch(() => {})
    return () => { live = false }
  }, [])
  const [noteDay, setNoteDay] = useState(boardDay || todayISO())
  // null = every sprint, BACKLOG = tasks with no sprint, otherwise one sprint
  // The standup email is always about the sprint running today (the newest one if none is).
  const currentSprint = useMemo(
    () => sprints.find((s) => isCurrentSprint(s)) || [...sprints].sort((a, b) => (b.start || '').localeCompare(a.start || ''))[0] || null,
    [sprints]
  )
  const [scope, setScope] = useState(standup ? currentSprint?.id ?? '__all' : view.sprintId ?? '__all')
  const pair = useMemo(() => defaultReviewPair(sprints), [sprints])
  const [previousId, setPreviousId] = useState(pair.previous?.id ?? NONE)
  const [nextId, setNextId] = useState(pair.next?.id ?? NONE)
  const [recipients, setRecipients] = useState(() => {
    const saved = parseAddresses(view.emailTo)
    if (saved.length) return saved
    return parseAddresses(people.map((p) => p.email).join(' '))
  })
  const boardPeople = useMemo(() => people.map((p) => ({ name: p.name, email: p.email })), [people])
  const [signature, setSignature] = useState(view.emailSignature || '')
  const [subjectEdit, setSubjectEdit] = useState(null)
  const [tab, setTab] = useState('formatted')
  const [status, setStatus] = useState(null)
  const [sending, setSending] = useState(false)
  const [maxed, setMaxed] = useState(false)

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !sending && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, sending])

  const previous = sprints.find((s) => s.id === previousId) || null
  const next = sprints.find((s) => s.id === nextId) || null
  const scopeId = scope === '__all' ? null : scope
  const scopeName =
    scope === '__all' ? '' : scope === BACKLOG ? 'Backlog' : sprintLabel(sprints.find((s) => s.id === scope) || { name: '' }, sprints.findIndex((s) => s.id === scope))
  const summary = useMemo(
    () =>
      standup
        ? standupSummary({ people, sprintId: scopeId, sprintName: scopeName, day: noteDay, signature, baseUrl })
        : planningSummary({ people, previous, next, sprints, signature, baseUrl }),
    [standup, people, scopeId, scopeName, noteDay, previous, next, sprints, signature, baseUrl]
  )
  const subject = subjectEdit ?? summary.subject
  // The chart is drawn once here: the preview shows it inline, and Send attaches the same picture.
  const chartPng = useMemo(() => (summary.trend?.length ? renderBugChartPng(summary.trend) : ''), [summary.trend])
  const previewHtml = chartPng ? summary.html.replace('cid:bugtrend', chartPng) : summary.html

  const rememberChoices = () =>
    setView((v) => ({ ...v, emailTo: recipients.join(', '), emailSignature: signature }))

  const invalid = recipients.filter((a) => !isValidEmail(a))
  const canSend = recipients.length > 0 && invalid.length === 0 && (standup || previous || next) && !sending

  const send = async () => {
    setSending(true)
    setStatus(null)
    rememberChoices()
    try {
      const res = await fetch('/api/resources/email/summary', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          to: recipients,
          subject,
          text: summary.text,
          html: summary.html,
          images: chartPng ? [{ cid: 'bugtrend', data: chartPng.split(',')[1] }] : []
        })
      })
      if (!res.ok) {
        let detail = ''
        try {
          detail = (await res.json()).detail
        } catch {
          /* keep the generic message */
        }
        throw new Error(typeof detail === 'string' && detail ? detail : `The server answered ${res.status}`)
      }
      const sprintIds = standup ? (scopeId === null ? null : [scopeId]) : [previous?.id, next?.id].filter(Boolean)
      const ids = people.flatMap((p) => p.tasks.filter((t) => sprintIds === null || sprintIds.includes(t.sprintId)).map((t) => t.id))
      setPeople((list) => logEvent(list, ids, 'Emailed', `${standup ? 'Testers’ notes' : 'Planning summary'} sent to ${recipients.join(', ')}`))
      setStatus({ ok: true, text: `Sent to ${recipients.length} recipient(s).` })
    } catch (err) {
      setStatus({ ok: false, text: err.message || String(err) })
    } finally {
      setSending(false)
    }
  }

  const sprintOptions = sprints.map((s) => ({ id: s.id, label: `${sprintLabel(s, sprints.indexOf(s))} · ${sprintRange(s)}` }))

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !sending && onClose()}>
      <div className={`modal sheet mail-dialog${maxed ? ' maxed' : ''}`} role="dialog" aria-modal="true" aria-label={standup ? 'Testers notes email' : 'Planning summary email'}>
        <div className="modal-head">
          <div>
            <h2>{standup ? 'Send Email — testers’ notes' : 'Planning Summary Email'}</h2>
            <p>
              {standup ? (
                'Every tester’s note for the day, with the open tasks they are on. Check the preview, then send it.'
              ) : (
                <>
                  What was finished {previous ? <>in <strong>{sprintLabel(previous, sprints.indexOf(previous))}</strong></> : 'in the previous sprint'}, and what is
                  planned {next ? <>for <strong>{sprintLabel(next, sprints.indexOf(next))}</strong></> : 'for the next one'}. Check the preview, then send it.
                </>
              )}
            </p>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="close"
              onClick={() => setMaxed((v) => !v)}
              aria-pressed={maxed}
              title={maxed ? 'Restore size' : 'Maximize'}
              aria-label={maxed ? 'Restore size' : 'Maximize'}
            >
              {maxed ? '⤡' : '⤢'}
            </button>
            <button type="button" className="close" onClick={onClose} disabled={sending} title="Close">
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body mail-body">
          <div className="mail-field">
            <span className="mail-label">To</span>
            <RecipientPicker value={recipients} onChange={setRecipients} boardPeople={boardPeople} />
          </div>

          <div className="mail-row">
            {standup ? (
              <>
                <label>
                  Notes for
                  <input type="date" value={noteDay} onChange={(e) => { setNoteDay(e.target.value); setSubjectEdit(null) }} />
                </label>
                <label>
                  Sprint
                  <select value={scope} disabled>
                    {currentSprint
                      ? <option value={currentSprint.id}>{sprintLabel(currentSprint, sprints.indexOf(currentSprint))} · {sprintRange(currentSprint)}</option>
                      : <option value="__all">No sprint</option>}
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Done in
                  <select value={previousId} onChange={(e) => { setPreviousId(e.target.value); setSubjectEdit(null) }}>
                    <option value={NONE}>— none —</option>
                    {sprintOptions.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Planned for
                  <select value={nextId} onChange={(e) => { setNextId(e.target.value); setSubjectEdit(null) }}>
                    <option value={NONE}>— none —</option>
                    {sprintOptions.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              Signed
              <input value={signature} placeholder="your name" onChange={(e) => setSignature(e.target.value)} />
            </label>
            <label className="mail-subject-inline">
            Subject
            <input value={subject} onChange={(e) => setSubjectEdit(e.target.value)} />
            </label>
          </div>

          <div className="mail-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'formatted'} className={tab === 'formatted' ? 'on' : undefined} onClick={() => setTab('formatted')}>
              Formatted
            </button>
            <button type="button" role="tab" aria-selected={tab === 'plain'} className={tab === 'plain' ? 'on' : undefined} onClick={() => setTab('plain')}>
              Plain text
            </button>
            <span className="muted">
              {standup
                ? `${summary.counts.people} tester(s) · ${summary.counts.notes} note(s)`
                : `${summary.counts.done} done · ${summary.counts.planned} planned${summary.counts.plannedHours ? ` · ${summary.counts.plannedHours} h estimated` : ''}`}
            </span>
          </div>

          {tab === 'formatted' ? (
            <div className="mail-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
          ) : (
            <pre className="mail-preview plain">{summary.text}</pre>
          )}
        </div>

        <div className="modal-foot mail-foot">
          <span className={status ? (status.ok ? 'mail-ok' : 'mail-err') : 'muted'} role="status">
            {status ? status.text : invalid.length ? `Fix the address: ${invalid[0]}` : `${summary.text.split('\n').length} line(s) of plain text`}
          </span>
          <button type="button" className="primary" onClick={send} disabled={!canSend}>
            {sending ? 'Sending…' : `Send to ${recipients.length}`}
          </button>
        </div>
      </div>
    </div>
  )
}
