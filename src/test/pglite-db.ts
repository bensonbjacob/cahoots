// Test-only: the real schema (every supabase/migrations file, in order) in an in-process PGlite with
// pgvector, plus a thin adapter that runs store.ts's supabase-js calls against it as plain SQL.
//
// Supabase-only stubs, created before the migrations run:
// - schema `extensions`: Supabase installs extensions there (`create extension vector with schema
//   extensions`, `extensions.vector` casts). Plain Postgres has no such schema.
// - roles anon, authenticated, service_role: the migrations grant/revoke execute on them.
// PGlite runs everything as its superuser, so RLS and the grants are not exercised here.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite, types } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import type { SupabaseClient } from '@supabase/supabase-js'

const MIGRATIONS = path.join(process.cwd(), 'supabase', 'migrations')

const SUPABASE_STUBS = `
  create schema extensions;
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
`

export async function createTestDb(): Promise<PGlite> {
  const pg = await PGlite.create({
    extensions: { vector },
    // PostgREST returns timestamps as strings; keep them strings rather than Dates.
    parsers: { [types.TIMESTAMPTZ]: (v: string) => v, [types.TIMESTAMP]: (v: string) => v },
  })
  await pg.exec(SUPABASE_STUBS)
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
  }
  return pg
}

export async function resetTestDb(pg: PGlite) {
  await pg.exec('truncate public.cards, public.chunks, public.sources cascade')
}

type Result = { data: unknown; error: { message: string } | null }

const IDENT = /^[a-z_][a-z0-9_]*$/
function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`pglite-db: unsupported identifier ${JSON.stringify(name)}`)
  return name
}
const columns = (list: string) => list.split(',').map((c) => ident(c.trim())).join(', ')
// Objects go in as JSON text (jsonb columns); arrays stay arrays for `= any($n)`.
const param = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)
// rpc args: every object or array is a jsonb argument.
const rpcParam = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

async function attempt(run: () => Promise<unknown>): Promise<Result> {
  try {
    return { data: await run(), error: null }
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } }
  }
}

/**
 * The supabase-js subset store.ts uses: upsert + select (+ single), select with eq/in/order/range,
 * delete + in, and rpc. Anything else throws, so a new call shape fails loudly instead of lying.
 */
class Query implements PromiseLike<Result> {
  private op: 'select' | 'upsert' | 'delete' = 'select'
  private rows: Record<string, unknown>[] = []
  private onConflict = ''
  private returning = ''
  private where: { col: string; value: unknown; any: boolean }[] = []
  private orderBy = ''
  private window: [number, number] | null = null
  private single_ = false

  constructor(
    private pg: PGlite,
    private table: string,
  ) {}

  upsert(rows: Record<string, unknown> | Record<string, unknown>[], opts: { onConflict: string }) {
    this.op = 'upsert'
    this.rows = Array.isArray(rows) ? rows : [rows]
    this.onConflict = columns(opts.onConflict)
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  select(cols: string) {
    this.returning = columns(cols)
    return this
  }
  eq(col: string, value: unknown) {
    this.where.push({ col: ident(col), value, any: false })
    return this
  }
  in(col: string, values: unknown[]) {
    this.where.push({ col: ident(col), value: values, any: true })
    return this
  }
  order(col: string) {
    this.orderBy = ident(col)
    return this
  }
  range(from: number, to: number) {
    this.window = [from, to]
    return this
  }
  single() {
    this.single_ = true
    return this
  }

  then<A = Result, B = never>(ok?: ((r: Result) => A | PromiseLike<A>) | null, err?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return attempt(() => this.run()).then(ok, err)
  }

  private async run(): Promise<unknown> {
    const table = `public.${ident(this.table)}`
    const params: unknown[] = []
    const where = this.where
      .map((w) => (params.push(w.value), w.any ? `${w.col} = any($${params.length})` : `${w.col} = $${params.length}`))
      .join(' and ')

    let sql: string
    if (this.op === 'upsert') {
      const cols = Object.keys(this.rows[0]).map(ident)
      const values = this.rows.map((r) => `(${cols.map((c) => (params.push(param(r[c])), `$${params.length}`)).join(', ')})`)
      const conflict = new Set(this.onConflict.split(', '))
      const set = cols.filter((c) => !conflict.has(c)).map((c) => `${c} = excluded.${c}`)
      sql = `insert into ${table} (${cols.join(', ')}) values ${values.join(', ')}
             on conflict (${this.onConflict}) do update set ${set.join(', ')}
             ${this.returning ? `returning ${this.returning}` : ''}`
    } else if (this.op === 'delete') {
      sql = `delete from ${table}${where ? ` where ${where}` : ''}`
    } else {
      sql = `select ${this.returning} from ${table}${where ? ` where ${where}` : ''}`
      if (this.orderBy) sql += ` order by ${this.orderBy}`
      if (this.window) sql += ` limit ${this.window[1] - this.window[0] + 1} offset ${this.window[0]}`
    }
    const { rows } = await this.pg.query<Record<string, unknown>>(sql, params)
    if (this.op === 'delete') return null
    if (!this.single_) return rows
    if (rows.length !== 1) throw new Error(`single(): ${rows.length} rows`)
    return rows[0]
  }
}

/** A SupabaseClient stand-in over PGlite, for code that takes `db: SupabaseClient`. */
export function supabaseOverPglite(pg: PGlite): SupabaseClient {
  const client = {
    from: (table: string) => new Query(pg, table),
    rpc: (fn: string, args: Record<string, unknown>) =>
      attempt(async () => {
        const name = ident(fn)
        const keys = Object.keys(args).map(ident)
        const call = `public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`
        const meta = await pg.query<{ proretset: boolean }>(
          `select p.proretset from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = $1 limit 1`,
          [name],
        )
        const values = keys.map((k) => rpcParam(args[k]))
        // Set-returning functions come back as rows, scalar ones as the bare value, like PostgREST.
        if (meta.rows[0]?.proretset) return (await pg.query(`select * from ${call}`, values)).rows
        return (await pg.query<{ result: unknown }>(`select ${call} as result`, values)).rows[0]?.result
      }),
  }
  return client as unknown as SupabaseClient
}
