import React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isValidEmail } from '../lib/planningMail'

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()

/**
 * "To" field that picks people from a list instead of typing addresses: the
 * workspace's active users plus anyone on the board who has an email. Typing
 * only filters the list. An address that is already selected but not in the
 * list (saved from earlier) stays as a chip and can be removed.
 */
export default function RecipientPicker({ value, onChange, boardPeople = [] }) {
  const [directory, setDirectory] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef(null)

  useEffect(() => {
    let live = true
    fetch('/api/resources/email/recipients', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => live && setDirectory(Array.isArray(rows) ? rows : []))
      .catch(() => {})
      .finally(() => live && setLoaded(true))
    return () => { live = false }
  }, [])

  // Everyone who can be picked, one entry per address.
  const options = useMemo(() => {
    const byEmail = new Map()
    const add = (name, email) => {
      const address = String(email || '').trim()
      if (!isValidEmail(address)) return
      const key = address.toLowerCase()
      if (!byEmail.has(key)) byEmail.set(key, { name: String(name || '').trim(), email: address })
      else if (!byEmail.get(key).name && name) byEmail.get(key).name = String(name).trim()
    }
    directory.forEach((u) => add(u.name, u.email))
    boardPeople.forEach((p) => add(p.name, p.email))
    return [...byEmail.values()].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
  }, [directory, boardPeople])

  const nameOf = (email) => options.find((o) => same(o.email, email))?.name || ''
  const remaining = options.filter((o) => !value.some((v) => same(v, o.email)))
  const needle = query.trim().toLowerCase()
  const matches = needle ? remaining.filter((o) => `${o.name} ${o.email}`.toLowerCase().includes(needle)) : remaining

  useEffect(() => { setActive(0) }, [needle])
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const pick = (option) => {
    if (!option) return
    onChange([...value, option.email])
    setQuery('')
    setActive(0)
  }

  return (
    <div className="recipient-picker" ref={box}>
      <div className="mail-recipients" onClick={() => setOpen(true)}>
        {value.map((a) => {
          const name = nameOf(a)
          return (
            <span key={a} className={`mail-chip${isValidEmail(a) ? '' : ' bad'}`} title={a}>
              {name || a}
              <button type="button" aria-label={`Remove ${name || a}`} onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== a)) }}>
                ✕
              </button>
            </span>
          )
        })}
        <input
          value={query}
          role="combobox"
          aria-expanded={open}
          aria-label="Add recipients"
          placeholder={value.length ? 'add someone else…' : 'choose people to send to…'}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
              setActive((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (open && matches[active]) pick(matches[active])
            } else if (e.key === 'Escape' && open) {
              e.stopPropagation()
              setOpen(false)
            } else if (e.key === 'Backspace' && !query && value.length) {
              onChange(value.slice(0, -1))
            }
          }}
        />
      </div>
      {open && (
        <div className="recipient-menu" role="listbox">
          <div className="recipient-tools">
            <button type="button" disabled={!matches.length} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange([...value, ...matches.map((o) => o.email)]); setQuery('') }}>
              {needle ? `Add all ${matches.length} shown` : `Add everyone (${matches.length})`}
            </button>
            <button type="button" disabled={!value.length} onMouseDown={(e) => e.preventDefault()} onClick={() => onChange([])}>
              Clear
            </button>
          </div>
          {matches.length ? (
            matches.map((o, i) => (
              <button
                key={o.email}
                type="button"
                role="option"
                aria-selected={i === active}
                className={i === active ? 'on' : undefined}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
              >
                <strong>{o.name || o.email}</strong>
                {o.name && <small>{o.email}</small>}
              </button>
            ))
          ) : (
            <p className="muted">
              {!loaded ? 'Loading people…' : options.length === 0 ? 'No users with an email address were found.' : needle ? 'Nobody matches.' : 'Everyone is already selected.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
