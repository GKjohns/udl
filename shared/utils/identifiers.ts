// Identifiers that came from users (uploaded table names, mapped column names,
// column names) are whitelisted and then quoted before they reach SQL.

export const IDENTIFIER_RE = /^[a-z_][a-z0-9_]{0,62}$/

export function isSafeIdentifier(name: unknown): name is string {
  return typeof name === 'string' && IDENTIFIER_RE.test(name)
}

/** Throws unless `name` matches ^[a-z_][a-z0-9_]{0,62}$; returns it double-quoted. */
export function quoteIdentifier(name: string): string {
  if (!isSafeIdentifier(name)) throw new Error(`unsafe identifier: ${JSON.stringify(String(name).slice(0, 80))}`)
  return `"${name}"`
}

/** Quote any column name that exists in a file (checked by the caller), escaping embedded quotes. */
export function quoteColumnName(name: string): string {
  if (typeof name !== 'string' || !name.length || name.length > 255 || /[\0\n\r]/.test(name)) {
    throw new Error('unsafe column name')
  }
  return `"${name.replace(/"/g, '""')}"`
}

/** A SQL string literal. */
export function quoteLiteral(value: string): string {
  if (/\0/.test(value)) throw new Error('NUL in literal')
  return `'${value.replace(/'/g, '\'\'')}'`
}

/** Turn a file name into a table name that passes the whitelist ("Q3 Sales.csv" -> "q3_sales"). */
export function toTableName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  let name = base || 'table'
  if (/^[0-9]/.test(name)) name = `t_${name}`
  return name.slice(0, 63)
}
