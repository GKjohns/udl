/**
 * Which model each call site uses (cosmo's registry, trimmed). Gateway-only:
 * bare 'provider/model' strings go through the Vercel AI Gateway on
 * AI_GATEWAY_API_KEY. Jev is called with experimental_decide and
 * gateway.decisionModel(MODELS.jev) (Sprint 2).
 */
export const MODELS = {
  /** Investigation agent (Sprint 3). */
  chat: 'anthropic/claude-sonnet-5.5',
  /** Short completions, titles. */
  fast: 'openai/gpt-6-luna',
  /** Sub-agent investigations (rung 4). */
  reasoning: 'openai/gpt-6-sol',
  /** Rung 2 sweeps: a decision model, one probability per question. */
  jev: 'typesafe-ai/jev'
} as const

export type ModelKey = keyof typeof MODELS
export type ModelId = typeof MODELS[ModelKey]
