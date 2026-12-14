// Token estimates without a tokenizer. Jev billed a mean of 733 input tokens
// for 1,443-character states in Sprint 0 (about 2 characters per token once the
// question and framing are included); for the text alone, 4 characters per
// token is the usual English rule and is what the ingest columns store.
export const CHARS_PER_TOKEN = 4

/** Jev reads at most 32k tokens per question; thread and document units are capped below it. */
export const UNIT_TOKEN_CAP = 24_000
export const UNIT_CHAR_CAP = UNIT_TOKEN_CAP * CHARS_PER_TOKEN

export const PREVIEW_CHARS = 300

export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** First 300 characters with whitespace collapsed; what result tables read instead of `text`. */
export function makePreview(text: string | null | undefined): string {
  if (!text) return ''
  return text.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS)
}
