import DOMPurify from 'dompurify'

/**
 * Task descriptions and test write-ups are stored as a small, sanitised subset of
 * HTML. Older tasks hold plain text, so every reader goes through these helpers
 * and both shapes keep working.
 */

const HTML_START = /^\s*<(p|h[1-6]|ul|ol|table|blockquote|pre|div)[\s>/]/i

export const isHtml = (value) => HTML_START.test(String(value ?? ''))

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Plain text or HTML in, editor-ready HTML out. */
export function toHtml(value) {
  const text = String(value ?? '')
  if (!text.trim()) return ''
  if (isHtml(text)) return text
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" }

/** Readable plain text for emails, search, tracker comments and one-line inputs. */
export function toPlainText(value) {
  const text = String(value ?? '')
  if (!isHtml(text)) return text
  return text
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|tr|blockquote|pre|div)\s*>/gi, '\n')
    .replace(/<\/(td|th)\s*>/gi, '\t')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** True when the editor holds nothing a person would call content. */
export const isBlank = (value) => !toPlainText(value).trim() && !/<(table|img|hr)\b/i.test(String(value ?? ''))

const TAGS = [
  'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'code', 'pre', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'mark', 'span',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col'
]
const ATTRS = ['href', 'target', 'rel', 'style', 'colspan', 'rowspan', 'colwidth', 'data-color']
// Only colour styling survives; anything else in `style` could restyle or overlay the page.
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*(,\s*[\d.]+\s*){2,3}\)|hsla?\([^)]{1,40}\)|[a-z]{3,20})$/i

function cleanStyle(style) {
  const kept = []
  for (const part of String(style).split(';')) {
    const [prop, ...rest] = part.split(':')
    const name = prop?.trim().toLowerCase()
    const val = rest.join(':').trim()
    if ((name === 'color' || name === 'background-color') && SAFE_COLOR.test(val)) kept.push(`${name}: ${val}`)
  }
  return kept.join('; ')
}

let hooked = false
function installHooks() {
  if (hooked || !DOMPurify.isSupported) return
  hooked = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.hasAttribute?.('style')) {
      const style = cleanStyle(node.getAttribute('style'))
      if (style) node.setAttribute('style', style)
      else node.removeAttribute('style')
    }
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer nofollow')
    }
  })
}

/** Strip everything but the formatting the editor offers. */
export function sanitizeHtml(html) {
  const text = String(html ?? '')
  if (!DOMPurify.isSupported) return escapeHtml(toPlainText(text))
  installHooks()
  return DOMPurify.sanitize(text, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRS,
    ADD_URI_SAFE_ATTR: ['colspan', 'rowspan', 'colwidth'],
    ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel):/i
  })
}
