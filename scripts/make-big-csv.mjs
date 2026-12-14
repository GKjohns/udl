// Write a synthetic CSV of about --gb gigabytes (default 1) for the large-upload
// check. Synthetic text only.   node scripts/make-big-csv.mjs --out data/big.csv
import { createWriteStream } from 'node:fs'
import { parseArgs } from 'node:util'

const { values: a } = parseArgs({ options: { out: { type: 'string', default: 'data/big.csv' }, gb: { type: 'string', default: '1' } } })
const target = Number(a.gb) * 1e9
const words = 'pineapple harbour berth shipment invoice delay supply contract fruit crate dock island ferry quota memo'.split(' ')
const out = createWriteStream(a.out)
out.write('id,date,author,region,amount,text\n')
let bytes = 0
let i = 0
let seed = 7
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
while (bytes < target) {
  const n = 20 + Math.floor(rnd() * 60)
  const text = Array.from({ length: n }, () => words[Math.floor(rnd() * words.length)]).join(' ')
  const line = `${i},2024-0${1 + (i % 9)}-1${i % 10},user${i % 997},r${i % 13},${(rnd() * 1000).toFixed(2)},"${text}"\n`
  bytes += line.length
  if (!out.write(line)) await new Promise(r => out.once('drain', r))
  i++
}
out.end()
console.log(`${i} rows, ${(bytes / 1e9).toFixed(2)} GB -> ${a.out}`)
