import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ orderColumns: [], logs: [] }))

vi.mock('../lib/logger.js', () => ({
  logger: {
    info: (msg) => state.logs.push(['info', msg]),
    warn: (msg) => state.logs.push(['warn', msg]),
    error: (msg) => state.logs.push(['error', msg]),
  },
}))
vi.mock('../lib/canonical-company.js', () => ({ resolveCanonicalCompany: vi.fn(), clearCanonicalCache: vi.fn() }))
vi.mock('../signals/event-store.js', () => ({ upsertCompanyEvent: vi.fn() }))
vi.mock('../lib/supabase.js', () => ({
  getSupabase: () => ({
    rpc: async (name) => ({ data: name === 'try_advisory_lock' ? true : null, error: null }),
    from: () => {
      const query = {
        select: () => query,
        is: () => query,
        order: (column) => {
          state.orderColumns.push(column)
          return query
        },
        // Production company_signals has no created_at column (SMK-510); PostgREST rejects an order on it.
        limit: async () => (state.orderColumns.includes('created_at')
          ? { data: null, error: { message: 'column company_signals.created_at does not exist' } }
          : { data: [], error: null }),
      }
      return query
    },
  }),
}))

const { runCanonicalBackfillJob } = await import('./canonical-backfill-job.js')

describe('canonical-backfill-job (SMK-510)', () => {
  beforeEach(() => {
    state.orderColumns.length = 0
    state.logs.length = 0
  })

  it('orders the backlog by detected_at, the column company_signals actually has', async () => {
    await runCanonicalBackfillJob()
    expect(state.orderColumns).toEqual(['detected_at'])
    expect(state.logs).toContainEqual(['info', 'canonical-backfill-job: nothing to backfill'])
    expect(state.logs.some(([level]) => level === 'error')).toBe(false)
  })
})
