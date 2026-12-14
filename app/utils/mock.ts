// All mock data for the UDL screen mocks. Nothing here is fetched or computed by a model.
// The corpus, people and companies are fictional.

export type Rung = 0 | 1 | 2 | 3 | 4
export type UnitKind = 'page' | 'document' | 'message' | 'thread' | 'image'
export type FindingStatus = 'lead' | 'corroborated' | 'refuted'

export const RUNGS: Record<Rung, { label: string, runs: string }> = {
  0: { label: 'Free', runs: 'SQL, regex, existing columns' },
  1: { label: 'Embeddings', runs: 'Vector search, clustering' },
  2: { label: 'Sweep', runs: 'Jev over every unit in a set' },
  3: { label: 'Read', runs: 'Small LLM extracts facts' },
  4: { label: 'Investigate', runs: 'Agent works a hypothesis' }
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export const PRICING = {
  jevPerMTok: 0.042,
  tokensPerUnit: 600,
  embedPerMTok: 0.02,
  readerPerMTok: 0.8,
  readerTokensPerUnit: 1500,
  jevP50Seconds: 0.175
}

export const MODELS = {
  jev: 'typesafe-ai/jev',
  embed: 'embed-s',
  reader: 'reader-mini',
  agent: 'agent-large',
  ocr: 'ocr (local)',
  none: '–'
}

/** One Jev question over n units, in dollars. About $26 per 1M units. */
export function sweepCost(units: number, tokensPerUnit = PRICING.tokensPerUnit): number {
  return units * tokensPerUnit * PRICING.jevPerMTok / 1e6
}

// ---------------------------------------------------------------------------
// Corpus
// ---------------------------------------------------------------------------

export const INVESTIGATOR = { name: 'Inés Varga', initials: 'IV' }

export interface Source {
  id: string
  name: string
  kind: string
  icon: string
  documents: number
  units: number
  status: 'complete' | 'ingesting' | 'queued'
  progress: number
  ocr: 'yes' | 'n/a' | 'in progress'
  note?: string
}

export const sources: Source[] = [
  { id: 'src_mail', name: 'Calder Bay Resort Group mail archive', kind: 'Email', icon: 'i-lucide-mail', documents: 612480, units: 754410, status: 'complete', progress: 100, ocr: 'n/a', note: '612,480 messages + 141,930 attachment pages' },
  { id: 'src_harbour', name: 'Port Lumen Harbour Authority productions', kind: 'Scanned PDF', icon: 'i-lucide-scan-text', documents: 3184, units: 171640, status: 'complete', progress: 100, ocr: 'yes' },
  { id: 'src_memos', name: 'Board and operations memos', kind: 'Memo', icon: 'i-lucide-file-text', documents: 18266, units: 74640, status: 'complete', progress: 100, ocr: 'n/a' },
  { id: 'src_chat', name: 'Palmline staff chat export', kind: 'Chat export', icon: 'i-lucide-messages-square', documents: 1942, units: 159466, status: 'complete', progress: 100, ocr: 'n/a' },
  { id: 'src_photos', name: 'Site photos and phone dumps', kind: 'Photo', icon: 'i-lucide-image', documents: 52324, units: 52324, status: 'complete', progress: 100, ocr: 'n/a' },
  { id: 'src_kestrel2', name: 'Kestrel Agronomics second production', kind: 'Scanned PDF', icon: 'i-lucide-scan-text', documents: 2410, units: 41200, status: 'ingesting', progress: 38, ocr: 'in progress', note: 'Estimated; not yet counted in corpus totals' }
]

const ingested = sources.filter(s => s.status === 'complete')

export const unitTables: { kind: UnitKind, icon: string, count: number, note: string }[] = [
  { kind: 'page', icon: 'i-lucide-file', count: 388210, note: 'Scans, memos, attachments' },
  { kind: 'document', icon: 'i-lucide-files', count: ingested.reduce((n, s) => n + s.documents, 0), note: 'One file or one email' },
  { kind: 'message', icon: 'i-lucide-mail', count: 771946, note: 'Email and chat messages' },
  { kind: 'thread', icon: 'i-lucide-git-branch', count: 96412, note: 'Messages lifted to conversations' },
  { kind: 'image', icon: 'i-lucide-image', count: 52324, note: 'Photos, asked of the pixels' }
]

export const corpus = {
  name: 'Tropicana Island Papers',
  description: 'Email, memos, scans, chat and photos from a resort island whose pineapple supply collapsed.',
  /** Base units: pages + messages + images. Documents and threads are lifted views over the same content. */
  units: ingested.reduce((n, s) => n + s.units, 0),
  documents: ingested.reduce((n, s) => n + s.documents, 0),
  sourcesComplete: ingested.length,
  sourcesTotal: sources.length,
  budget: 400,
  notBoilerplateOrDuplicate: 804120
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

export interface Column {
  name: string
  question: string
  origin: 'ingest' | 'investigator'
  answer: 'boolean' | 'choice' | 'score' | 'extract' | 'derived'
  unit: UnitKind | 'all'
  rung: Rung
  model: string
  /** Units answered. */
  units: number
  /** Share of the column's unit table that has an answer. */
  coverage: number
  threshold: number | null
  precision: number | null
  recall: number | null
  calibrationN: number | null
  cost: number
  built: string
  status: 'built' | 'building'
}

export const columns: Column[] = [
  { name: 'doc_type', question: 'Which of 14 document types is this?', origin: 'ingest', answer: 'choice', unit: 'all', rung: 2, model: MODELS.jev, units: 1212480, coverage: 1, threshold: null, precision: 0.94, recall: 0.94, calibrationN: 200, cost: sweepCost(1212480), built: '30 Nov', status: 'built' },
  { name: 'language', question: 'What language is this written in?', origin: 'ingest', answer: 'choice', unit: 'all', rung: 2, model: MODELS.jev, units: 1212480, coverage: 1, threshold: null, precision: 0.99, recall: 0.99, calibrationN: 200, cost: sweepCost(1212480), built: '30 Nov', status: 'built' },
  { name: 'is_boilerplate', question: 'Is this a disclaimer, auto-reply, newsletter or other boilerplate?', origin: 'ingest', answer: 'boolean', unit: 'all', rung: 2, model: MODELS.jev, units: 1212480, coverage: 1, threshold: 0.7, precision: 0.97, recall: 0.9, calibrationN: 200, cost: sweepCost(1212480), built: '30 Nov', status: 'built' },
  { name: 'near_duplicate', question: 'Is this a near copy of an earlier unit?', origin: 'ingest', answer: 'derived', unit: 'all', rung: 1, model: MODELS.embed, units: 1212480, coverage: 1, threshold: 0.92, precision: 0.98, recall: 0.95, calibrationN: 150, cost: 0, built: '30 Nov', status: 'built' },
  { name: 'mentions_supply_shortage', question: 'Does this message discuss a shortage, shortfall or failure of fruit supply, in any words?', origin: 'investigator', answer: 'boolean', unit: 'message', rung: 2, model: MODELS.jev, units: 771946, coverage: 1, threshold: 0.62, precision: 0.91, recall: 0.88, calibrationN: 164, cost: sweepCost(771946), built: '02 Dec', status: 'built' },
  { name: 'has_signature', question: 'Is there a handwritten signature or initials on this page?', origin: 'investigator', answer: 'boolean', unit: 'page', rung: 2, model: MODELS.jev, units: 388210, coverage: 1, threshold: 0.55, precision: 0.96, recall: 0.93, calibrationN: 120, cost: sweepCost(388210), built: '03 Dec', status: 'built' },
  { name: 'tone', question: 'How hostile is this message, 1 (warm) to 5 (hostile)?', origin: 'investigator', answer: 'score', unit: 'message', rung: 2, model: MODELS.jev, units: 598310, coverage: 598310 / 771946, threshold: null, precision: 0.84, recall: 0.79, calibrationN: 180, cost: sweepCost(598310), built: '04 Dec', status: 'built' },
  { name: 'mentions_harbour_contract', question: 'Does this message refer to the Port Lumen berth or handling contract?', origin: 'investigator', answer: 'boolean', unit: 'message', rung: 2, model: MODELS.jev, units: 771946, coverage: 1, threshold: 0.58, precision: 0.93, recall: 0.9, calibrationN: 140, cost: sweepCost(771946), built: '05 Dec', status: 'built' },
  { name: 'supply_claims', question: 'Extract each claim about supply: subject, predicate, value, date.', origin: 'investigator', answer: 'extract', unit: 'document', rung: 3, model: MODELS.reader, units: 4812, coverage: 4812 / 688196, threshold: null, precision: 0.89, recall: null, calibrationN: 60, cost: 11.07, built: '08 Dec', status: 'built' },
  { name: 'states_delivery_quantity', question: 'Does this unit state a quantity of fruit delivered, shipped or received?', origin: 'investigator', answer: 'boolean', unit: 'all', rung: 2, model: MODELS.jev, units: 200, coverage: 200 / 1212480, threshold: null, precision: null, recall: null, calibrationN: null, cost: sweepCost(200), built: '14 Dec', status: 'building' }
]

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export interface Finding {
  id: string
  title: string
  status: FindingStatus
  owner: string
  units: number
}

export const findings: Finding[] = [
  { id: 'F-001', title: 'Board statement of 14 March misstated the supply position', status: 'corroborated', owner: INVESTIGATOR.name, units: 9 },
  { id: 'F-002', title: 'Kestrel invoices were paid in full for crop that was never landed', status: 'corroborated', owner: INVESTIGATOR.name, units: 14 },
  { id: 'F-003', title: 'COO and CFO knew the Kestrel shipment was failing by 3 March', status: 'lead', owner: INVESTIGATOR.name, units: 4 },
  { id: 'F-004', title: 'Harbour manifests overstate pallets received in weeks 9 to 11', status: 'lead', owner: INVESTIGATOR.name, units: 6 },
  { id: 'F-005', title: 'Shortage was caused by the February harbour strike', status: 'refuted', owner: INVESTIGATOR.name, units: 5 },
  { id: 'F-006', title: 'Procurement was told to stop putting yield figures in email', status: 'lead', owner: INVESTIGATOR.name, units: 2 },
  { id: 'F-007', title: 'Blight photos from the eastern blocks predate the first written report', status: 'lead', owner: INVESTIGATOR.name, units: 3 }
]

export const findingCounts = {
  total: findings.length,
  corroborated: findings.filter(f => f.status === 'corroborated').length,
  lead: findings.filter(f => f.status === 'lead').length,
  refuted: findings.filter(f => f.status === 'refuted').length
}

// ---------------------------------------------------------------------------
// Investigation
// ---------------------------------------------------------------------------

export interface PlanStep {
  rung: Rung
  operator: string
  detail: string
  unit: UnitKind | 'pair' | 'unit'
  unitsIn: number
  unitsOut: number
  /** True when unitsOut is an estimate (plan has not run). */
  estimated?: boolean
  cost: number
  cache: 'cached' | 'computed' | 'new' | 'partial'
  /** What the step would have cost without the cache. */
  saved?: number
  audit?: { text: string, cost: number, tone: 'ok' | 'warn' }
  subAgent?: boolean
}

export interface ResultRow {
  unit: string
  source: string
  date: string
  snippet: string
  confidence: number
}

export interface Citation {
  unit: string
  source: string
  date: string
  quote: string
}

export interface Cell {
  id: string
  index: number
  asked: string
  question: string
  planNote: string
  state: 'completed' | 'awaiting'
  approval: string
  steps: PlanStep[]
  total: number
  duration?: string
  summary?: string
  resultCount?: number
  results?: ResultRow[]
  subAgent?: {
    task: string
    finding: string
    findingId: string
    confidence: number
    read: string
    tokens: number
    cost: number
    duration: string
    citations: Citation[]
  }
}

export const investigation = {
  id: 'inv_who_knew',
  name: 'Who knew about the shortage, and when',
  budget: 75,
  autoRunThreshold: 2
}

function stepsTotal(steps: PlanStep[]): number {
  return Math.round(steps.reduce((n, s) => n + s.cost + (s.audit?.cost ?? 0), 0) * 100) / 100
}

const cell1Steps: PlanStep[] = [
  { rung: 0, operator: 'filter', detail: 'sent 1 Feb to 30 Apr 2022, is_boilerplate = false, near_duplicate = false', unit: 'message', unitsIn: 771946, unitsOut: 64218, cost: 0, cache: 'cached' },
  { rung: 0, operator: 'column', detail: 'mentions_supply_shortage ≥ 0.62', unit: 'message', unitsIn: 64218, unitsOut: 3906, cost: 0, cache: 'cached', saved: sweepCost(64218), audit: { text: 'Discard-pile sample of 400 read at rung 3: est. 3.1% of true hits dropped.', cost: 0.58, tone: 'ok' } },
  { rung: 0, operator: 'column', detail: 'tone ≥ 4', unit: 'message', unitsIn: 3906, unitsOut: 612, cost: 0, cache: 'cached', saved: sweepCost(3906) },
  { rung: 3, operator: 'read', detail: 'extract sender, recipients, what is alleged, about whom', unit: 'message', unitsIn: 612, unitsOut: 612, cost: 0.94, cache: 'computed' }
]

const cell2Steps: PlanStep[] = [
  { rung: 0, operator: 'filter', detail: 'threads before 14 Mar 2022 with a director or procurement lead as participant', unit: 'thread', unitsIn: 96412, unitsOut: 9840, cost: 0, cache: 'cached' },
  { rung: 1, operator: 'vector search', detail: 'nearest threads to the 612 hostile shortage messages from cell 1', unit: 'thread', unitsIn: 9840, unitsOut: 1200, cost: 0, cache: 'cached', audit: { text: 'Discard-pile sample of 400 read at rung 3: est. 2.4% of true hits dropped.', cost: 0.35, tone: 'ok' } },
  { rung: 2, operator: 'sweep', detail: 'boolean: does this thread show someone aware that the Kestrel shipment was failing?', unit: 'thread', unitsIn: 1200, unitsOut: 418, cost: 0.12, cache: 'computed' },
  { rung: 4, operator: 'investigate', detail: 'sub-agent reads the survivors and builds a dated account of who was told what', unit: 'thread', unitsIn: 418, unitsOut: 4, cost: 7.42, cache: 'computed', subAgent: true }
]

const cell3Steps: PlanStep[] = [
  { rung: 0, operator: 'filter', detail: 'is_boilerplate = false, near_duplicate = false', unit: 'unit', unitsIn: 1212480, unitsOut: corpus.notBoilerplateOrDuplicate, cost: 0, cache: 'cached' },
  { rung: 2, operator: 'sweep', detail: 'boolean: states a quantity of fruit delivered, shipped or received. New column states_delivery_quantity', unit: 'unit', unitsIn: corpus.notBoilerplateOrDuplicate, unitsOut: 11300, estimated: true, cost: sweepCost(corpus.notBoilerplateOrDuplicate), cache: 'partial', audit: { text: 'Keyword pre-filter (tonnes|crates|pallets) considered and rejected: on a discard-pile sample of 400 it dropped est. 27% of true hits. Plan pays for the full sweep instead.', cost: 0, tone: 'warn' } },
  { rung: 3, operator: 'read', detail: 'extract claims: subject, quantity, unit of measure, week, source unit', unit: 'unit', unitsIn: 11300, unitsOut: 11300, estimated: true, cost: 13.56, cache: 'new' },
  { rung: 0, operator: 'self-join', detail: 'claims with the same subject and week whose quantities differ', unit: 'pair', unitsIn: 11300, unitsOut: 640, estimated: true, cost: 0, cache: 'new' },
  { rung: 2, operator: 'judge pairs', detail: 'boolean: do these two passages conflict?', unit: 'pair', unitsIn: 640, unitsOut: 90, estimated: true, cost: 0.03, cache: 'new' },
  { rung: 4, operator: 'investigate', detail: 'sub-agent verifies each surviving pair in full context', unit: 'pair', unitsIn: 90, unitsOut: 90, estimated: true, cost: 4.8, cache: 'new', subAgent: true }
]

export const cells: Cell[] = [
  {
    id: 'cell_1',
    index: 1,
    asked: '14 Dec, 09:12',
    question: 'Which messages between 1 February and 30 April 2022 talk about the pineapple shortage in a hostile tone, and who sent them?',
    planNote: 'Three existing columns answer most of this for free. Only the last step reads anything.',
    state: 'completed',
    approval: 'Ran automatically (under the $2.00 auto-run threshold)',
    steps: cell1Steps,
    total: stepsTotal(cell1Steps),
    duration: '41 s',
    summary: '612 hostile messages about the shortage from 87 senders. Tomas Whitlow (procurement) sent 71 of them, most to Kestrel Agronomics between 1 and 11 March. Volume jumps on 2 March, twelve days before the board statement.',
    resultCount: 612,
    results: [
      { unit: 'msg_0412877', source: 'Mail archive', date: '02 Mar 2022', snippet: 'Priya, I need this in plain words. Are the eastern blocks going to make grade or not?', confidence: 0.97 },
      { unit: 'msg_0412903', source: 'Mail archive', date: '02 Mar 2022', snippet: 'This is the third revised forecast in a fortnight and every one is worse than the last.', confidence: 0.95 },
      { unit: 'msg_0418216', source: 'Palmline chat', date: '04 Mar 2022', snippet: 'kitchens are asking where the fruit is and I have nothing to tell them. again.', confidence: 0.93 },
      { unit: 'msg_0421550', source: 'Mail archive', date: '07 Mar 2022', snippet: 'We paid for 520 tonnes. If Kestrel cannot land half of that I want it in writing today.', confidence: 0.92 },
      { unit: 'msg_0433081', source: 'Mail archive', date: '11 Mar 2022', snippet: 'Do not tell me it is the harbour. The harbour has been open since the 21st.', confidence: 0.88 }
    ]
  },
  {
    id: 'cell_2',
    index: 2,
    asked: '14 Dec, 09:31',
    question: 'Did anyone at Calder Bay know the Kestrel shipment was failing before the board statement on 14 March?',
    planNote: 'Lift the hostile messages to their threads, widen with embeddings so calm messages are not missed, then hand the survivors to a sub-agent.',
    state: 'completed',
    approval: 'Approved by Inés Varga at 09:33 (over the $2.00 auto-run threshold)',
    steps: cell2Steps,
    total: stepsTotal(cell2Steps),
    duration: '6 min 12 s',
    subAgent: {
      task: 'Read 418 threads. Establish who at Calder Bay was told the Kestrel shipment would fall short, by whom, and on what date. Cite each step.',
      finding: 'At least three people knew by 3 March. Kestrel\'s agronomist told Tomas Whitlow on 2 March that the eastern blocks would not make grade and to expect at most 40% of contracted tonnage. Whitlow forwarded it to Dorian Pell (COO) the same afternoon, and Pell briefed Odile Marchetti (CFO) on 3 March. The board statement eleven days later describes supply as on schedule.',
      findingId: 'F-003',
      confidence: 0.86,
      read: '418 threads, 2,960 messages',
      tokens: 2140000,
      cost: 7.42,
      duration: '5 min 48 s',
      citations: [
        { unit: 'msg_0412881', source: 'Mail archive', date: '02 Mar 2022, 11:04', quote: 'The eastern blocks will not make grade. Expect at most 40% of contracted tonnage through April.' },
        { unit: 'msg_0412940', source: 'Mail archive', date: '02 Mar 2022, 15:47', quote: 'Dorian, see below from Kestrel. This is not a forecast revision, this is the crop.' },
        { unit: 'msg_0415102', source: 'Palmline chat', date: '03 Mar 2022, 08:20', quote: 'walked Odile through the Kestrel numbers this morning. she wants it kept to the three of us until the board pack is out' },
        { unit: 'pg_0091230', source: 'Board memos', date: '14 Mar 2022', quote: 'Pineapple supply for the spring season remains on schedule and fully contracted.' }
      ]
    }
  },
  {
    id: 'cell_3',
    index: 3,
    asked: '14 Dec, 09:52',
    question: 'Across the whole corpus, find every page or message that states a quantity of pineapples delivered, and flag where two sources disagree about the same week.',
    planNote: 'No existing column covers delivered quantities, so this needs one new sweep over everything that is not boilerplate. The column stays, and the pair-judging is nearly free.',
    state: 'awaiting',
    approval: 'Awaiting approval (over the $2.00 auto-run threshold)',
    steps: cell3Steps,
    total: stepsTotal(cell3Steps)
  }
]

export const investigationSpent = Math.round(cells.filter(c => c.state === 'completed').reduce((n, c) => n + c.total, 0) * 100) / 100
export const pendingQuote = cells.filter(c => c.state === 'awaiting').reduce((n, c) => n + c.total, 0)

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export interface LedgerRow {
  time: string
  actor: string
  actorKind: 'investigator' | 'agent' | 'sub-agent' | 'ingest'
  operation: string
  rung: Rung | null
  model: string
  units: number
  tokens: number | null
  cacheHits: number
  cost: number
  /** Dollars avoided by reusing cached answers. */
  saved: number
}

const jevTok = (units: number, per = PRICING.tokensPerUnit) => units * per

export const ledger: LedgerRow[] = [
  { time: '14 Dec 09:58', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sample 200 for states_delivery_quantity', rung: 2, model: MODELS.jev, units: 200, tokens: jevTok(200), cacheHits: 0, cost: sweepCost(200), saved: 0 },
  { time: '14 Dec 09:39', actor: 'Sub-agent', actorKind: 'sub-agent', operation: 'Investigate: who knew before 14 March', rung: 4, model: MODELS.agent, units: 418, tokens: 2140000, cacheHits: 0, cost: 7.42, saved: 0 },
  { time: '14 Dec 09:34', actor: 'Agent', actorKind: 'agent', operation: 'Recall audit: discard sample of 400 threads', rung: 3, model: MODELS.reader, units: 400, tokens: 437500, cacheHits: 0, cost: 0.35, saved: 0 },
  { time: '14 Dec 09:33', actor: 'Agent', actorKind: 'agent', operation: 'Sweep: aware the Kestrel shipment was failing', rung: 2, model: MODELS.jev, units: 1200, tokens: jevTok(1200, 2400), cacheHits: 0, cost: sweepCost(1200, 2400), saved: 0 },
  { time: '14 Dec 09:33', actor: 'Agent', actorKind: 'agent', operation: 'Vector search: threads near cell 1 hits', rung: 1, model: MODELS.embed, units: 9840, tokens: null, cacheHits: 1, cost: 0, saved: 0 },
  { time: '14 Dec 09:33', actor: 'Agent', actorKind: 'agent', operation: 'Filter threads by date and participant', rung: 0, model: MODELS.none, units: 96412, tokens: null, cacheHits: 1, cost: 0, saved: 0 },
  { time: '14 Dec 09:13', actor: 'Agent', actorKind: 'agent', operation: 'Recall audit: discard sample of 400 messages', rung: 3, model: MODELS.reader, units: 400, tokens: 725000, cacheHits: 0, cost: 0.58, saved: 0 },
  { time: '14 Dec 09:12', actor: 'Agent', actorKind: 'agent', operation: 'Read: sender, recipients, allegation', rung: 3, model: MODELS.reader, units: 612, tokens: 1175000, cacheHits: 0, cost: 0.94, saved: 0 },
  { time: '14 Dec 09:12', actor: 'Agent', actorKind: 'agent', operation: 'Reuse columns mentions_supply_shortage, tone', rung: 0, model: MODELS.none, units: 64218, tokens: null, cacheHits: 1, cost: 0, saved: sweepCost(64218) + sweepCost(3906) },
  { time: '11 Dec 16:40', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Query: hostile harbour-contract messages, March', rung: 0, model: MODELS.none, units: 771946, tokens: null, cacheHits: 1, cost: 0, saved: sweepCost(771946) + sweepCost(598310) },
  { time: '08 Dec 14:02', actor: 'Agent', actorKind: 'agent', operation: 'Read: build supply_claims', rung: 3, model: MODELS.reader, units: 4812, tokens: 13837500, cacheHits: 0, cost: 11.07, saved: 0 },
  { time: '05 Dec 10:18', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sweep: build mentions_harbour_contract', rung: 2, model: MODELS.jev, units: 771946, tokens: jevTok(771946), cacheHits: 0, cost: sweepCost(771946), saved: 0 },
  { time: '04 Dec 11:51', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sweep: build tone', rung: 2, model: MODELS.jev, units: 598310, tokens: jevTok(598310), cacheHits: 0, cost: sweepCost(598310), saved: 0 },
  { time: '03 Dec 15:27', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sweep: build has_signature', rung: 2, model: MODELS.jev, units: 388210, tokens: jevTok(388210), cacheHits: 0, cost: sweepCost(388210), saved: 0 },
  { time: '02 Dec 13:44', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sweep: build mentions_supply_shortage', rung: 2, model: MODELS.jev, units: 771946, tokens: jevTok(771946), cacheHits: 0.0003, cost: sweepCost(771946), saved: 0 },
  { time: '02 Dec 13:20', actor: INVESTIGATOR.name, actorKind: 'investigator', operation: 'Sample 200 for mentions_supply_shortage', rung: 2, model: MODELS.jev, units: 200, tokens: jevTok(200), cacheHits: 0, cost: sweepCost(200), saved: 0 },
  { time: '30 Nov 22:10', actor: 'Ingest', actorKind: 'ingest', operation: 'Baseline sweep: is_boilerplate', rung: 2, model: MODELS.jev, units: 1212480, tokens: jevTok(1212480), cacheHits: 0, cost: sweepCost(1212480), saved: 0 },
  { time: '30 Nov 22:10', actor: 'Ingest', actorKind: 'ingest', operation: 'Baseline sweep: language', rung: 2, model: MODELS.jev, units: 1212480, tokens: jevTok(1212480), cacheHits: 0, cost: sweepCost(1212480), saved: 0 },
  { time: '30 Nov 22:10', actor: 'Ingest', actorKind: 'ingest', operation: 'Baseline sweep: doc_type', rung: 2, model: MODELS.jev, units: 1212480, tokens: jevTok(1212480), cacheHits: 0, cost: sweepCost(1212480), saved: 0 },
  { time: '30 Nov 19:36', actor: 'Ingest', actorKind: 'ingest', operation: 'Embed all units, derive near_duplicate', rung: 1, model: MODELS.embed, units: 1212480, tokens: jevTok(1212480), cacheHits: 0, cost: 1212480 * 600 * PRICING.embedPerMTok / 1e6, saved: 0 },
  { time: '30 Nov 14:05', actor: 'Ingest', actorKind: 'ingest', operation: 'OCR harbour productions, split into pages', rung: null, model: MODELS.ocr, units: 171640, tokens: null, cacheHits: 0, cost: 0, saved: 0 }
]

const round2 = (n: number) => Math.round(n * 100) / 100

export const spend = (() => {
  const byRung = ([0, 1, 2, 3, 4] as Rung[]).map(rung => ({
    rung,
    cost: round2(ledger.filter(r => r.rung === rung).reduce((n, r) => n + r.cost, 0))
  }))
  // Total is the sum of the rounded rung totals, so the breakdown always adds up on screen.
  const total = round2(byRung.reduce((n, r) => n + r.cost, 0))
  const cacheSavings = round2(ledger.reduce((n, r) => n + r.saved, 0))
  return {
    total,
    byRung,
    cacheSavings,
    operations: ledger.length,
    perConfirmedFinding: round2(total / findingCounts.corroborated)
  }
})()

// ---------------------------------------------------------------------------
// Sweep builder
// ---------------------------------------------------------------------------

export interface SampleUnit {
  id: string
  source: string
  kind: UnitKind
  snippet: string
  /** Jev's probability that the answer is yes. */
  p: number
  /** Investigator's label, if any. */
  label: boolean | null
}

const yesSnippets = [
  'Landed 88 pallets off the Halcyon Petrel this morning, all from the western blocks.',
  'Week 10 consignment: 212 pallets received, signed for at berth 4.',
  'Kitchens got 40 crates on Tuesday and nothing since.',
  'Kestrel confirm 61 tonnes shipped against the 130 on the purchase order.',
  'Only three reefers came off the boat, call it 54 pallets, not the nine we were promised.',
  'Received 1,150 cases, of which 300 were rejected at the dock for soft rot.',
  'Delivery note 4471: 18.5 t Queen variety, 6.2 t Smooth Cayenne.',
  'They sent half a truck. I counted 22 crates myself.',
  'Manifest shows 96 pallets discharged, cold store logged 71 in.',
  'Final tally for February is 204 tonnes landed versus 310 contracted.'
]

const noSnippets = [
  'Can we move the procurement call to Thursday? Odile is travelling.',
  'Reminder that the staff ferry timetable changes from Monday.',
  'The berth fee invoice is attached, please approve by Friday.',
  'Guests keep asking about the pineapple carving class, do we cancel it?',
  'Forecast for the eastern blocks will follow once the agronomist has walked them.',
  'Please stop replying all to the car park thread.',
  'Photo: loading bay, three people, no visible cargo.',
  'Kestrel say the next shipment is delayed but will not give a number.',
  'Minutes of the harbour users committee, item 4: dredging schedule.',
  'We should talk about quantities on the phone, not here.',
  'Contract clause 7.2 sets the minimum tonnage per quarter.',
  'Lunch menu wk 11, fruit plate withdrawn until further notice.'
]

const sampleSources: { source: string, kind: UnitKind, prefix: string }[] = [
  { source: 'Mail archive', kind: 'message', prefix: 'msg' },
  { source: 'Mail archive', kind: 'message', prefix: 'msg' },
  { source: 'Palmline chat', kind: 'message', prefix: 'msg' },
  { source: 'Harbour productions', kind: 'page', prefix: 'pg' },
  { source: 'Board memos', kind: 'page', prefix: 'pg' }
]

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function buildSample(): SampleUnit[] {
  const rand = mulberry32(20220314)
  const out: SampleUnit[] = []
  for (let i = 0; i < 200; i++) {
    const truth = rand() < 0.36
    const r = rand()
    // Positives cluster high, negatives low, with honest overlap in the middle.
    const p = truth ? 1 - r * r * 0.55 : r * r * 0.68
    const src = sampleSources[Math.floor(rand() * sampleSources.length)]!
    const pool = truth ? yesSnippets : noSnippets
    // Jitter the figures so 200 rows drawn from a small pool do not read as copies.
    const snippet = pool[Math.floor(rand() * pool.length)]!
      .replace(/\d+/g, m => String(Math.max(2, Math.round(Number(m) * (0.6 + rand() * 0.8)))))
    const labelled = rand() < 0.4
    out.push({
      id: `${src.prefix}_${String(100000 + Math.floor(rand() * 899999)).padStart(7, '0')}`,
      source: src.source,
      kind: src.kind,
      snippet,
      p: Math.min(0.99, Math.max(0.01, Math.round(p * 100) / 100)),
      label: labelled ? truth : null
    })
  }
  return out.sort((a, b) => b.p - a.p)
}

export const sweepSample: SampleUnit[] = buildSample()

export const sweepDraft = {
  column: 'states_delivery_quantity',
  question: 'Does this unit state a quantity of fruit delivered, shipped or received?',
  unit: 'page + message',
  answer: 'boolean' as 'boolean' | 'choice' | 'score',
  targetSet: 'Not boilerplate, not near-duplicate',
  targetUnits: corpus.notBoilerplateOrDuplicate,
  model: MODELS.jev,
  sampleSize: 200,
  defaultThreshold: 0.6,
  escalateBand: 0.15,
  /** Hit rate measured on the random half of the sample. */
  hitRate: 0.014,
  /** Expected hits in the target set at the default threshold; matches the cell 3 plan. */
  expectedHits: 11300,
  workers: 64
}

/**
 * The labelling sample is stratified towards likely hits, so each sampled unit
 * above the default threshold stands for this many units in the target set.
 */
export const sweepProjectionWeight
  = sweepDraft.expectedHits / sweepSample.filter(u => u.p >= sweepDraft.defaultThreshold).length

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

export interface ThreadMessage {
  id: string
  from: string
  role: string
  to: string
  sent: string
  /** Paragraphs. A paragraph may contain one highlighted span, marked with [[ and ]]. */
  body: string[]
  focus?: boolean
}

export const evidence = {
  unit: 'msg_0412881',
  kind: 'message' as UnitKind,
  source: 'Calder Bay Resort Group mail archive',
  path: 'mail/whitlow.t/Inbox/2022-03/0412881.eml',
  thread: 'thr_0048817',
  subject: 'RE: Revised forecast, eastern blocks',
  hash: 'b3:9f2c…41ae',
  messages: [
    {
      id: 'msg_0412877',
      from: 'Tomas Whitlow',
      role: 'Head of Procurement, Calder Bay Resort Group',
      to: 'Priya Anand-Leclerc',
      sent: 'Wed 02 Mar 2022, 09:41',
      body: [
        'Priya, I need this in plain words. Are the eastern blocks going to make grade or not? This is the third revised forecast in a fortnight and every one is worse than the last.',
        'We have 520 tonnes contracted through April and a season that opens on the 19th.'
      ]
    },
    {
      id: 'msg_0412881',
      from: 'Priya Anand-Leclerc',
      role: 'Senior Agronomist, Kestrel Agronomics',
      to: 'Tomas Whitlow',
      sent: 'Wed 02 Mar 2022, 11:04',
      focus: true,
      body: [
        'Tomas, plain words then. I walked blocks E1 to E9 on Monday and Tuesday with the grower.',
        '[[The eastern blocks will not make grade. Expect at most 40% of contracted tonnage through April]], and that assumes the western blocks hold, which I would not promise. The heart rot is in every row I opened. This is not weather and it is not the harbour.',
        'Last week we landed 88 pallets against the 212 on the schedule. I would plan on that ratio, not the schedule. I am sorry to put it this way but you asked.'
      ]
    },
    {
      id: 'msg_0412940',
      from: 'Tomas Whitlow',
      role: 'Head of Procurement, Calder Bay Resort Group',
      to: 'Dorian Pell',
      sent: 'Wed 02 Mar 2022, 15:47',
      body: [
        'Dorian, see below from Kestrel. This is not a forecast revision, this is the crop. We need to talk before anything goes in the board pack.'
      ]
    }
  ] as ThreadMessage[],
  columnValues: [
    { column: 'doc_type', value: 'email', confidence: 0.99, model: MODELS.jev },
    { column: 'language', value: 'en', confidence: 0.99, model: MODELS.jev },
    { column: 'is_boilerplate', value: 'false', confidence: 0.98, model: MODELS.jev },
    { column: 'near_duplicate', value: 'false', confidence: 0.97, model: MODELS.embed },
    { column: 'mentions_supply_shortage', value: 'true', confidence: 0.97, model: MODELS.jev },
    { column: 'tone', value: '2 of 5', confidence: 0.71, model: MODELS.jev },
    { column: 'mentions_harbour_contract', value: 'false', confidence: 0.91, model: MODELS.jev },
    { column: 'supply_claims', value: '2 claims', confidence: 0.89, model: MODELS.reader }
  ],
  claims: [
    { subject: 'Kestrel eastern blocks', predicate: 'expected share of contracted tonnage', value: '≤ 40%', date: 'through Apr 2022' },
    { subject: 'Kestrel consignment, wk 9', predicate: 'pallets landed', value: '88', date: 'wk of 21 Feb 2022' }
  ],
  conflicts: [
    { unit: 'pg_0091230', source: 'Board memos', date: '14 Mar 2022', title: 'Statement to the board, spring season', passage: 'Pineapple supply for the spring season remains on schedule and fully contracted.', probability: 0.94, status: 'verified' },
    { unit: 'pg_0093377', source: 'Board memos', date: '16 Mar 2022', title: 'Draft press release v3', passage: 'No disruption to fruit deliveries is anticipated and guests will notice no change.', probability: 0.91, status: 'verified' },
    { unit: 'pg_0240518', source: 'Harbour productions', date: '25 Feb 2022', title: 'Berth 4 manifest, week 9', passage: 'Kestrel consignment: 212 pallets received.', probability: 0.78, status: 'unverified' }
  ],
  supports: ['F-003', 'F-001', 'F-005'],
  surfacedBy: 'Cell 2, step 4 (sub-agent)'
}
