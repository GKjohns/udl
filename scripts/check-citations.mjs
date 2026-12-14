// Every finding opens to its cited units: for each corpus of a test user, fetch
// every finding and open each cited unit through the Evidence route.
//   node --env-file=.env scripts/check-citations.mjs [--user a]
import { api, signIn } from './api.mjs'

const user = process.argv.includes('--user') ? process.argv[process.argv.indexOf('--user') + 1] : 'a'
const token = await signIn(user)
const corpora = (await api(token, 'GET', '/api/corpora')).body
let findings = 0
let citations = 0
const broken = []
for (const c of corpora) {
  const list = (await api(token, 'GET', `/api/corpora/${c.id}/findings`)).body
  for (const f of list) {
    findings++
    if (!f.citations.length) broken.push({ corpus: c.name, finding: f.id, problem: 'no citations' })
    for (const cite of f.citations) {
      citations++
      const r = await api(token, 'GET', `/api/corpora/${c.id}/units/${cite.unit_id}`)
      const cited = r.status === 200 && (r.body.citations ?? []).some(x => x.finding_id === f.id && x.unit_id === cite.unit_id)
      if (!cited) broken.push({ corpus: c.name, finding: f.id, unit: cite.unit_id, status: r.status })
    }
  }
}
console.log(JSON.stringify({ corpora: corpora.length, findings, citations, broken: broken.length, examples: broken.slice(0, 5) }, null, 2))
if (broken.length) process.exit(1)
