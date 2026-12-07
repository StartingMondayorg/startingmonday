import { describe, it, expect } from 'vitest'
import {
  NO_MATCH_RETRY_MS,
  cachedCikDecision,
  cikCacheUpdate,
  normalizeEntityName,
  pickCikFromHits,
} from './fetch-sec-filings.js'

// SMK-509: hits shaped like the real EDGAR full-text search response (efts.sec.gov,
// checked 2026-11-14). There is no entity_name field; the filer is in display_names
// and ciks, and the _id prefix is the submitter of the accession, often a filing agent.
function hit(id, displayName, cik) {
  return { _id: id, _source: { display_names: [displayName], ciks: [cik] } }
}

describe('pickCikFromHits', () => {
  it('rejects a filing that only mentions "The Marshall Project" (filed by Ellington)', () => {
    const hits = [
      hit('0001560672-21-000004:directortransition.htm', 'Ellington Residential Mortgage REIT  (EARN)  (CIK 0001560672)', '0001560672'),
      hit('0000910521-18-000010:exhibit991.htm', 'DECKERS OUTDOOR CORP  (DECK)  (CIK 0000910521)', '0000910521'),
    ]
    expect(pickCikFromHits('The Marshall Project', hits)).toBeNull()
  })

  it('rejects "Scale AI" when the only filers are AMD and others that mention it', () => {
    const hits = [
      hit('0000002488-26-000045:pressrelease.htm', 'ADVANCED MICRO DEVICES INC  (AMD)  (CIK 0000002488)', '0000002488'),
      hit('0001171843-26-002636:exh_991.htm', 'Axe Compute Inc.  (AGPU)  (CIK 0001446159)', '0001446159'),
    ]
    expect(pickCikFromHits('Scale AI', hits)).toBeNull()
  })

  it('rejects "Compass Real Estate" when HF Foods files the mention', () => {
    const hits = [hit('0001680873-26-000010:ex99.htm', 'HF Foods Group Inc.  (HFFG)  (CIK 0001680873)', '0001680873')]
    expect(pickCikFromHits('Compass Real Estate', hits)).toBeNull()
  })

  it('never takes the CIK from the accession prefix (filing agent)', () => {
    // Toppan Merrill (0001104659) submitted this filing for Sanmina.
    const hits = [hit('0001104659-25-050437:tm2515499d1_ex99-2.htm', 'SANMINA CORP  (SANM)  (CIK 0000897723)', '0000897723')]
    expect(pickCikFromHits('Sanmina', hits)).toBe('0000897723')
    expect(pickCikFromHits('Toppan Merrill', hits)).toBeNull()
  })

  it('accepts the filer when its name matches after suffix and tag normalization', () => {
    const hits = [
      hit('0001193125-26-000001:d1.htm', 'Some Other Corp  (SOC)  (CIK 0000000001)', '0000000001'),
      hit('0000106640-26-000009:wh8k.htm', 'WHIRLPOOL CORP /DE/  (WHR)  (CIK 0000106640)', '0000106640'),
    ]
    expect(pickCikFromHits('Whirlpool Corporation', hits)).toBe('0000106640')
  })

  it('returns null for no hits or an empty name', () => {
    expect(pickCikFromHits('Apple', [])).toBeNull()
    expect(pickCikFromHits('', [hit('x', 'APPLE INC  (AAPL)  (CIK 0000320193)', '0000320193')])).toBeNull()
  })
})

describe('normalizeEntityName', () => {
  it.each([
    ['The Marshall Project', 'marshall project'],
    ['WHIRLPOOL CORP /DE/', 'whirlpool'],
    ['Salesforce, Inc.', 'salesforce'],
    ['PROCTER & GAMBLE Co', 'procter and gamble'],
    ['Procter & Gamble', 'procter and gamble'],
    ['ELI LILLY & Co', 'eli lilly'],
    ['Accenture plc', 'accenture'],
    ['Middleby Corporation', 'middleby'],
    ['NON INVASIVE MONITORING SYSTEMS INC /FL/', 'non invasive monitoring systems'],
    ['ACME CORP /FA', 'acme'],
    ['Bath/Beyond', 'bath beyond'],
    ['Acme (ACME)', 'acme'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeEntityName(input)).toBe(expected)
  })
})

describe('cikCacheUpdate', () => {
  const now = '2026-12-07T12:00:00.000Z'

  it('stores a matched CIK as public', () => {
    expect(cikCacheUpdate('0000106640', 3, now)).toEqual({
      sec_cik: '106640',
      sec_cik_padded: '0000106640',
      sec_cik_resolved_at: now,
      is_public_company: true,
    })
  })

  it('marks a company private only when EDGAR returned no hits at all', () => {
    expect(cikCacheUpdate(null, 0, now)).toEqual({ sec_cik_resolved_at: now, is_public_company: false })
  })

  it('leaves is_public_company alone when hits exist but none is filed under the name', () => {
    // "Goldman Sachs" vs "GOLDMAN SACHS GROUP INC": unknown, not private.
    const update = cikCacheUpdate(null, 12, now)
    expect(update).toEqual({ sec_cik_resolved_at: now })
    expect('is_public_company' in update).toBe(false)
  })
})

describe('cachedCikDecision', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z')
  const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString()

  it('uses a cached CIK', () => {
    expect(cachedCikDecision({ sec_cik_padded: '0000320193', is_public_company: true }, now)).toEqual({ cik: '0000320193' })
  })

  it('skips EDGAR for a company marked private', () => {
    expect(cachedCikDecision({ is_public_company: false, sec_cik_resolved_at: daysAgo(400) }, now)).toEqual({ skip: true })
  })

  it('skips a recent no-match, then searches again after the retry window', () => {
    expect(cachedCikDecision({ is_public_company: null, sec_cik_resolved_at: daysAgo(3) }, now)).toEqual({ skip: true })
    const stale = new Date(now - NO_MATCH_RETRY_MS - 1000).toISOString()
    expect(cachedCikDecision({ is_public_company: null, sec_cik_resolved_at: stale }, now)).toEqual({})
  })

  it('searches when nothing is cached', () => {
    expect(cachedCikDecision(null, now)).toEqual({})
    expect(cachedCikDecision({ sec_cik_padded: null, is_public_company: null, sec_cik_resolved_at: null }, now)).toEqual({})
  })
})
