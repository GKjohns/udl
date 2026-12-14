const intFmt = new Intl.NumberFormat('en-US')

export function fmtInt(n: number): string {
  return intFmt.format(Math.round(n))
}

/** Dollars with two decimals; sub-cent amounts keep three so they do not read as free. */
export function fmtUsd(n: number): string {
  if (n > 0 && n < 0.01) return `$${n.toFixed(3)}`
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtTokens(n: number | null): string {
  if (n === null) return '–'
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`
  return String(n)
}

export function fmtPct(n: number, digits = 0): string {
  return `${(n * 100).toFixed(digits)}%`
}

export function fmtDuration(seconds: number): string {
  const m = Math.round(seconds / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}
