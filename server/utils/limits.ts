// Server constants that bound spend and size (design decisions 8 and 10).
// Changing one is a code change, on purpose.

/** Highest budget a corpus may be given, dollars. */
export const MAX_CORPUS_BUDGET_USD = 200
export const DEFAULT_CORPUS_BUDGET_USD = 25
/** Units a corpus may hold across all kinds. */
export const MAX_CORPUS_UNITS = 3_000_000
/** Raw bytes a corpus may hold. */
export const MAX_CORPUS_RAW_BYTES = 20 * 1024 ** 3
/** One uploaded file. The bucket allows 10 GB; Storage's project-wide limit may be lower. */
export const MAX_SOURCE_BYTES = 10 * 1024 ** 3
/** Sources per corpus. */
export const MAX_SOURCES_PER_CORPUS = 200
/** Rung 0 bytes scanned per corpus per day. */
export const DAILY_SCAN_BYTES = 20 * 1024 ** 3
/** Zip uploads: entries and expansion. */
export const ZIP_MAX_ENTRIES = 20_000
export const ZIP_MAX_RATIO = 100
export const ZIP_MAX_EXPANDED_BYTES = 2 * 1024 ** 3
/** Lake file layout (Sprint 0). */
export const UNIT_ROW_GROUP_SIZE = 16_000
// DuckDB rotates only after the row group that crosses this, per writer thread; a
// 16k-row group of email text compresses to about 15 MB, so files land under ~40 MB,
// inside Storage's 50 MB per-object limit (Enron staging reached 49.7 MB at 32MB).
export const LAKE_FILE_SIZE_BYTES = '24MB'
/** Text pages for plain-text documents. */
export const TEXT_PAGE_CHARS = 6_000
