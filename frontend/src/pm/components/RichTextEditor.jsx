import React from 'react'
import { useEffect, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import { TextStyle } from '@tiptap/extension-text-style'
import { Color } from '@tiptap/extension-color'
import Highlight from '@tiptap/extension-highlight'
import {
  Bold, Italic, Underline as UnderlineIcon, Strikethrough, List, ListOrdered, Quote, Link2, Link2Off,
  Table as TableIcon, Highlighter, RemoveFormatting, Undo2, Redo2
} from 'lucide-react'
import { isBlank, sanitizeHtml, toHtml } from '../lib/richText'

const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    link: { openOnClick: false, autolink: true, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' } }
  }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  TextStyle,
  Color,
  Highlight.configure({ multicolor: true })
]

const keepFocus = (e) => e.preventDefault()

function Btn({ label, active, disabled, onClick, children }) {
  return (
    <button
      type="button"
      className={`rte-btn${active ? ' active' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : !!active}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/**
 * Rich-text box for task descriptions and test write-ups. `value` may be legacy
 * plain text or HTML; `onChange` always receives sanitised HTML ('' when empty).
 * Nothing is reported until the person actually edits, so opening an old task
 * does not mark the board as changed.
 */
export default function RichTextEditor({ value, onChange, placeholder, minHeight = 120, label }) {
  const lastEmitted = useRef(value)
  const [linkForm, setLinkForm] = useState(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const editor = useEditor({
    extensions,
    content: toHtml(value),
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { class: 'rte-content', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label || 'Rich text' }
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.isEmpty ? '' : sanitizeHtml(ed.getHTML())
      const next = isBlank(html) ? '' : html
      lastEmitted.current = next
      onChangeRef.current(next)
    }
  })

  // Pick up changes that did not come from typing here (another user's edit merged in).
  useEffect(() => {
    if (!editor || value === lastEmitted.current) return
    lastEmitted.current = value
    editor.commands.setContent(toHtml(value), { emitUpdate: false })
  }, [editor, value])

  if (!editor) return <div className="rte" style={{ minHeight }} />

  const chain = () => editor.chain().focus()
  const inTable = editor.isActive('table')

  const openLink = () => {
    const { from, to } = editor.state.selection
    const onLink = editor.isActive('link')
    setLinkForm({
      href: editor.getAttributes('link').href || '',
      text: '',
      askText: from === to && !onLink,
      editing: onLink,
      error: ''
    })
  }

  const applyLink = (e) => {
    e.preventDefault()
    const raw = linkForm.href.trim()
    if (!raw) {
      if (linkForm.editing) chain().extendMarkRange('link').unsetLink().run()
      return setLinkForm(null)
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^(https?:|mailto:|tel:)/i.test(raw)) {
      return setLinkForm({ ...linkForm, error: 'Only http, https, mailto and tel links are allowed.' })
    }
    const href = /^(https?:|mailto:|tel:)/i.test(raw) ? raw : `https://${raw}`
    if (linkForm.askText) {
      const text = linkForm.text.trim() || raw
      chain().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run()
    } else {
      chain().extendMarkRange('link').setLink({ href }).run()
    }
    setLinkForm(null)
  }

  const closeLink = () => {
    setLinkForm(null)
    editor.commands.focus()
  }

  const textColor = editor.getAttributes('textStyle').color || '#e7edf2'
  const highlightColor = editor.getAttributes('highlight').color || '#facc15'

  return (
    <div className="rte">
      <div className="rte-toolbar" role="toolbar" aria-label="Formatting">
        <select
          className="rte-select"
          aria-label="Text style"
          value={editor.isActive('heading', { level: 2 }) ? '2' : editor.isActive('heading', { level: 3 }) ? '3' : '0'}
          onChange={(e) => {
            const level = Number(e.target.value)
            if (level) chain().setHeading({ level }).run()
            else chain().setParagraph().run()
          }}
        >
          <option value="0">Normal</option>
          <option value="2">Heading</option>
          <option value="3">Subheading</option>
        </select>
        <Btn label="Bold" active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}><Bold size={15} /></Btn>
        <Btn label="Italic" active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}><Italic size={15} /></Btn>
        <Btn label="Underline" active={editor.isActive('underline')} onClick={() => chain().toggleUnderline().run()}><UnderlineIcon size={15} /></Btn>
        <Btn label="Strikethrough" active={editor.isActive('strike')} onClick={() => chain().toggleStrike().run()}><Strikethrough size={15} /></Btn>
        <span className="rte-sep" />
        <label className="rte-color" title="Font colour" onMouseDown={keepFocus}>
          <span className="rte-color-a" style={{ borderBottomColor: textColor }}>A</span>
          <input type="color" aria-label="Font colour" value={textColor} onChange={(e) => chain().setColor(e.target.value).run()} />
        </label>
        <Btn label="Reset font colour" onClick={() => chain().unsetColor().run()}>
          <span className="rte-color-reset">A</span>
        </Btn>
        <label className="rte-color" title="Highlight colour" onMouseDown={keepFocus}>
          <Highlighter size={15} style={{ color: highlightColor }} />
          <input type="color" aria-label="Highlight colour" value={highlightColor} onChange={(e) => chain().setHighlight({ color: e.target.value }).run()} />
        </label>
        <Btn label="Remove highlight" active={editor.isActive('highlight')} onClick={() => chain().unsetHighlight().run()}>
          <span className="rte-color-reset rte-hl">ab</span>
        </Btn>
        <span className="rte-sep" />
        <Btn label="Bulleted list" active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}><List size={15} /></Btn>
        <Btn label="Numbered list" active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}><ListOrdered size={15} /></Btn>
        <Btn label="Quote" active={editor.isActive('blockquote')} onClick={() => chain().toggleBlockquote().run()}><Quote size={15} /></Btn>
        <span className="rte-sep" />
        <Btn label="Link" active={editor.isActive('link')} onClick={openLink}><Link2 size={15} /></Btn>
        <Btn label="Remove link" disabled={!editor.isActive('link')} onClick={() => chain().extendMarkRange('link').unsetLink().run()}><Link2Off size={15} /></Btn>
        <span className="rte-sep" />
        <Btn label="Insert table" disabled={inTable} onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={15} /></Btn>
        <Btn label="Clear formatting" onClick={() => chain().unsetAllMarks().clearNodes().run()}><RemoveFormatting size={15} /></Btn>
        <span className="rte-sep" />
        <Btn label="Undo" disabled={!editor.can().undo()} onClick={() => chain().undo().run()}><Undo2 size={15} /></Btn>
        <Btn label="Redo" disabled={!editor.can().redo()} onClick={() => chain().redo().run()}><Redo2 size={15} /></Btn>
      </div>
      {inTable && (
        <div className="rte-toolbar rte-table-bar" role="toolbar" aria-label="Table">
          <span className="rte-table-label">Table</span>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().addRowBefore().run()}>Row above</button>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().addRowAfter().run()}>Row below</button>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().addColumnBefore().run()}>Column left</button>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().addColumnAfter().run()}>Column right</button>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().toggleHeaderRow().run()}>Header row</button>
          <button type="button" className="rte-text-btn" onMouseDown={keepFocus} onClick={() => chain().mergeOrSplit().run()}>Merge / split</button>
          <button type="button" className="rte-text-btn danger" onMouseDown={keepFocus} onClick={() => chain().deleteRow().run()}>Delete row</button>
          <button type="button" className="rte-text-btn danger" onMouseDown={keepFocus} onClick={() => chain().deleteColumn().run()}>Delete column</button>
          <button type="button" className="rte-text-btn danger" onMouseDown={keepFocus} onClick={() => chain().deleteTable().run()}>Delete table</button>
        </div>
      )}
      {linkForm && (
        <div className="rte-pop-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeLink()}>
          <form
            className="rte-pop"
            role="dialog"
            aria-modal="true"
            aria-label={linkForm.editing ? 'Edit link' : 'Add link'}
            onSubmit={applyLink}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                closeLink()
              }
            }}
          >
            <h4>{linkForm.editing ? 'Edit link' : 'Add link'}</h4>
            {linkForm.askText && (
              <label>
                Text to show
                <input
                  value={linkForm.text}
                  placeholder="e.g. Login bug report"
                  onChange={(e) => setLinkForm({ ...linkForm, text: e.target.value })}
                />
              </label>
            )}
            <label>
              Link address
              <input
                autoFocus
                type="text"
                inputMode="url"
                value={linkForm.href}
                placeholder="https://example.com"
                onChange={(e) => setLinkForm({ ...linkForm, href: e.target.value, error: '' })}
              />
            </label>
            {linkForm.error && <p className="rte-pop-error" role="alert">{linkForm.error}</p>}
            <div className="rte-pop-actions">
              {linkForm.editing && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    chain().extendMarkRange('link').unsetLink().run()
                    setLinkForm(null)
                  }}
                >
                  Remove link
                </button>
              )}
              <span className="rte-pop-spacer" />
              <button type="button" onClick={closeLink}>Cancel</button>
              <button type="submit" className="primary">{linkForm.editing ? 'Update' : 'Add link'}</button>
            </div>
          </form>
        </div>
      )}
      <div className="rte-body" style={{ minHeight }} data-empty={editor.isEmpty ? placeholder || '' : ''}>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
