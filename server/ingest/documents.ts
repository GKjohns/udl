// Loaders for document kinds: .eml, mbox, digital PDF, plain text and zip.
// Each turns raw bytes into drafts; ingest assigns unit ids and writes them.
import { simpleParser, type AddressObject } from 'mailparser'
import { unzipSync } from 'fflate'
import { extractText, getDocumentProxy } from 'unpdf'
import type { SourceKind } from '../../shared/types/udl'
import { TEXT_PAGE_CHARS, ZIP_MAX_ENTRIES, ZIP_MAX_EXPANDED_BYTES, ZIP_MAX_RATIO } from '../utils/limits'
import { kindFromFileName } from './raw'

export interface MessageDraft {
  kind: 'message'
  doc_id: string
  message_id: string | null
  in_reply_to: string | null
  references: string[]
  subject: string | null
  from: string | null
  to: string[]
  date: number | null
  text: string
  meta: Record<string, unknown>
}

export interface DocumentDraft {
  kind: 'document'
  doc_id: string
  title: string
  author: string | null
  date: number | null
  /** page texts; a document unit is built from them */
  pages: string[]
  /** pages with no text layer */
  needsOcr: number
  meta: Record<string, unknown>
}

export interface ParsedDocuments {
  messages: MessageDraft[]
  documents: DocumentDraft[]
  skipped: { name: string, reason: string }[]
}

function addressList(a: AddressObject | AddressObject[] | undefined): string[] {
  if (!a) return []
  const list = Array.isArray(a) ? a : [a]
  return list.flatMap(x => x.value.map(v => (v.address || v.name || '').toLowerCase())).filter(Boolean)
}

export async function parseEml(bytes: Buffer, name: string): Promise<MessageDraft> {
  const m = await simpleParser(bytes, { skipHtmlToText: false, skipImageLinks: true, skipTextToHtml: true })
  const refs = Array.isArray(m.references) ? m.references : m.references ? [m.references] : []
  const text = (m.text || (typeof m.html === 'string' ? m.html.replace(/<[^>]+>/g, ' ') : '') || '').trim()
  return {
    kind: 'message',
    doc_id: m.messageId || name,
    message_id: m.messageId ?? null,
    in_reply_to: m.inReplyTo ?? null,
    references: refs,
    subject: m.subject ?? null,
    from: addressList(m.from)[0] ?? null,
    to: [...addressList(m.to), ...addressList(m.cc)],
    date: m.date ? m.date.getTime() : null,
    text,
    meta: { file: name, attachments: m.attachments.map(a => a.filename).filter(Boolean) }
  }
}

/** Split an mbox into messages ("From " lines at the start of a line after a blank line or at the start). mailparser does not split. */
export function splitMbox(text: string): string[] {
  const out: string[] = []
  const lines = text.split(/\r?\n/)
  let cur: string[] = []
  let prevBlank = true
  for (const line of lines) {
    if (line.startsWith('From ') && prevBlank) {
      if (cur.length) out.push(cur.join('\n'))
      cur = []
    } else {
      // mboxrd: unescape ">From " lines
      cur.push(/^>+From /.test(line) ? line.slice(1) : line)
    }
    prevBlank = line.trim() === ''
  }
  if (cur.some(l => l.trim())) out.push(cur.join('\n'))
  return out.filter(m => m.trim())
}

export async function parsePdf(bytes: Buffer, name: string): Promise<DocumentDraft> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  const { totalPages, text } = await extractText(pdf, { mergePages: false })
  const pages = (text as string[]).map(t => t.replace(/[ \t]+\n/g, '\n').trim())
  let info: Record<string, unknown> = {}
  try {
    info = ((await pdf.getMetadata())?.info ?? {}) as Record<string, unknown>
  } catch {
    // no metadata
  }
  const created = typeof info.CreationDate === 'string' ? parsePdfDate(info.CreationDate) : null
  return {
    kind: 'document',
    doc_id: name,
    title: typeof info.Title === 'string' && info.Title.trim() ? info.Title.trim() : name,
    author: typeof info.Author === 'string' && info.Author.trim() ? info.Author.trim() : null,
    date: created,
    pages,
    needsOcr: pages.filter(p => p.length < 20).length,
    meta: { file: name, pages: totalPages }
  }
}

function parsePdfDate(s: string): number | null {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s)
  if (!m) return null
  const t = Date.UTC(+m[1]!, (+(m[2] ?? 1)) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  return Number.isFinite(t) ? t : null
}

/** Page-sized pieces of plain text, split on paragraph boundaries. */
export function splitTextPages(text: string, pageChars = TEXT_PAGE_CHARS): string[] {
  const paras = text.replace(/\r\n/g, '\n').split(/\n{2,}/)
  const pages: string[] = []
  let cur = ''
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > pageChars) {
      pages.push(cur)
      cur = ''
    }
    if (p.length > pageChars) {
      for (let i = 0; i < p.length; i += pageChars) pages.push(p.slice(i, i + pageChars))
      continue
    }
    cur = cur ? `${cur}\n\n${p}` : p
  }
  if (cur.trim()) pages.push(cur)
  return pages.length ? pages : ['']
}

export function parseText(bytes: Buffer, name: string): DocumentDraft {
  const text = bytes.toString('utf8')
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
  return { kind: 'document', doc_id: name, title: heading || name, author: null, date: null, pages: splitTextPages(text), needsOcr: 0, meta: { file: name } }
}

/** Unzip with limits on entry count, total expansion and per-entry ratio. Tabular entries are skipped. */
export function unzipLimited(bytes: Buffer): { entries: { name: string, data: Uint8Array }[], skipped: { name: string, reason: string }[] } {
  const skipped: { name: string, reason: string }[] = []
  let count = 0
  let expanded = 0
  const files = unzipSync(new Uint8Array(bytes), {
    filter: (f) => {
      if (f.name.endsWith('/') || /(^|\/)(__MACOSX|\.DS_Store)/.test(f.name)) return false
      count++
      if (count > ZIP_MAX_ENTRIES) throw new Error(`zip has more than ${ZIP_MAX_ENTRIES} entries`)
      if (f.size > 0 && f.originalSize / f.size > ZIP_MAX_RATIO) throw new Error(`zip entry expands more than ${ZIP_MAX_RATIO}x`)
      expanded += f.originalSize
      if (expanded > ZIP_MAX_EXPANDED_BYTES) throw new Error('zip expands past the size limit')
      const kind = kindFromFileName(f.name)
      if (!kind || kind === 'zip' || ['csv', 'jsonl', 'json', 'xlsx'].includes(kind)) {
        skipped.push({ name: f.name, reason: kind ? 'upload tables directly, not inside a zip' : 'unsupported file type' })
        return false
      }
      return true
    }
  })
  return { entries: Object.entries(files).map(([name, data]) => ({ name, data })), skipped }
}

export async function parseDocuments(bytes: Buffer, name: string, kind: SourceKind): Promise<ParsedDocuments> {
  const out: ParsedDocuments = { messages: [], documents: [], skipped: [] }
  const one = async (data: Buffer, entryName: string, k: SourceKind) => {
    switch (k) {
      case 'eml':
        out.messages.push(await parseEml(data, entryName))
        break
      case 'mbox': {
        const parts = splitMbox(data.toString('utf8'))
        for (let i = 0; i < parts.length; i++) out.messages.push(await parseEml(Buffer.from(parts[i]!, 'utf8'), `${entryName}#${i + 1}`))
        break
      }
      case 'pdf':
        out.documents.push(await parsePdf(data, entryName))
        break
      case 'text':
        out.documents.push(parseText(data, entryName))
        break
      default:
        out.skipped.push({ name: entryName, reason: 'unsupported file type' })
    }
  }
  if (kind === 'zip') {
    const { entries, skipped } = unzipLimited(bytes)
    out.skipped.push(...skipped)
    for (const e of entries) await one(Buffer.from(e.data), e.name, kindFromFileName(e.name)!)
  } else {
    await one(bytes, name, kind)
  }
  return out
}
