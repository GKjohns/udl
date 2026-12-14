// Parse the CMU Enron maildir into JSON lines for UDL.
// Usage: node scripts/enron-to-jsonl.mjs data/raw/maildir data/enron.jsonl
// Output fields: message_id, in_reply_to, references, subject, from, to, cc, date, body, mailbox, folder.
// Enron files are plain RFC 822 with folded headers and (almost always) a single text/plain body.
import { createWriteStream, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const [root, outPath] = process.argv.slice(2)
if (!root || !outPath) throw new Error('usage: enron-to-jsonl.mjs <maildir> <out.jsonl>')

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const s = statSync(p)
    if (s.isDirectory()) yield* walk(p)
    else if (s.isFile()) yield p
  }
}

function parse(raw) {
  const cut = raw.search(/\r?\n\r?\n/)
  const head = cut === -1 ? raw : raw.slice(0, cut)
  const body = cut === -1 ? '' : raw.slice(cut).replace(/^\r?\n\r?\n/, '')
  const h = {}
  let last = null
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && last) {
      h[last] += ' ' + line.trim()
      continue
    }
    const i = line.indexOf(':')
    if (i <= 0) continue
    last = line.slice(0, i).trim().toLowerCase()
    h[last] = (h[last] ? h[last] + ' ' : '') + line.slice(i + 1).trim()
  }
  return { h, body }
}

const isoDate = (v) => {
  const d = v ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null
}
const list = v => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : [])
const out = createWriteStream(outPath)
let n = 0
for (const file of walk(root)) {
  const raw = readFileSync(file, 'latin1')
  const { h, body } = parse(raw)
  const parts = relative(root, file).split(sep)
  const rec = {
    message_id: h['message-id'] ?? null,
    in_reply_to: h['in-reply-to'] ?? null,
    references: h['references'] ? h['references'].split(/\s+/).filter(Boolean) : [],
    subject: h.subject ?? '',
    from: h.from ?? null,
    to: list(h.to),
    cc: list(h.cc),
    date: isoDate(h.date),
    body,
    mailbox: parts[0],
    folder: parts.slice(1, -1).join('/')
  }
  if (!out.write(JSON.stringify(rec) + '\n')) await new Promise(r => out.once('drain', r))
  if (++n % 50000 === 0) console.error(n)
}
out.end()
console.error('messages', n)
