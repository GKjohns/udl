// The cost ladder (CONCEPT.md): rung labels and what runs on each.

export type Rung = 0 | 1 | 2 | 3 | 4
export type FindingStatus = 'lead' | 'corroborated' | 'refuted'

export const RUNGS: Record<Rung, { label: string, runs: string }> = {
  0: { label: 'Free', runs: 'SQL, regex, existing columns' },
  1: { label: 'Embeddings', runs: 'Vector search, clustering' },
  2: { label: 'Sweep', runs: 'Jev over every unit in a set' },
  3: { label: 'Read', runs: 'Small LLM extracts facts' },
  4: { label: 'Investigate', runs: 'Agent works a hypothesis' }
}
