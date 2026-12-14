// One question through the real chat route, printing each tool step and the
// cell's ops. Usage:
//   node --env-file=.env --experimental-strip-types evals/agent-smoke.ts <corpusId> "<question>" [approve|decline]
import { ask, chatState, newSession, textOf, toolParts } from './agent-client.ts'

const [corpusId, question, mode = 'approve'] = process.argv.slice(2)
if (!corpusId || !question) throw new Error('usage: agent-smoke.ts <corpusId> "<question>" [approve|decline]')
const s = await newSession(corpusId)
const t0 = Date.now()
const r = await ask(s, question, () => mode === 'approve')
const last = r.messages[r.messages.length - 1]!
for (const p of toolParts(last)) console.log(`- ${p.type.slice(5)} [${p.state}] ${JSON.stringify(p.input).slice(0, 200)}${p.errorText ? ` ERROR ${p.errorText}` : ''}`)
console.log('approvals:', JSON.stringify(r.approvals))
console.log('\n' + textOf(last).slice(0, 2000))
const st = await chatState(s)
console.log('\nops:')
for (const o of st.ops) console.log(`  ${o.op.padEnd(12)} ${o.status.padEnd(18)} rung=${o.rung ?? '-'} est=${o.est_cost_usd.toFixed(4)} cost=${o.cost_usd.toFixed(5)}${o.error ? ` err=${o.error.slice(0, 120)}` : ''}`)
console.log(`total $${st.ops.reduce((a, o) => a + o.cost_usd, 0).toFixed(4)}  ${Math.round((Date.now() - t0) / 1000)}s  chat=${s.chatId}`)
