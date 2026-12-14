// Sprint 0.7 (informational): does the AI Gateway pass PNG state through to Jev?
// Run: node --env-file=.env scripts/jev-png-probe.ts
import { createGateway, experimental_decide as decide } from 'ai'
import { deflateSync, crc32 } from 'node:zlib'

function png(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

const gateway = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY! })
for (const [name, color] of [['red', [220, 20, 20]], ['blue', [20, 20, 220]]] as const) {
  try {
    const r = await decide({
      model: gateway.decisionModel('typesafe-ai/jev'),
      state: [{ type: 'file', mediaType: 'image/png', data: png(512, 512, color as [number, number, number]) }],
      questions: { red: { type: 'boolean', instructions: 'Is this image mostly red?' } },
      maxRetries: 0
    })
    console.log(name, JSON.stringify(r.answers), 'tokens', r.usage.inputTokens)
  } catch (e) {
    console.log(name, 'ERROR', (e as Error).name, (e as Error).message.slice(0, 300))
  }
}
