import { describe, it, expect, vi } from 'vitest'
import type { Payload } from 'payload'

import { buildCoverage, coverageScreen, coverageVerdict, loadRsvpSummaries, type CoverageEntry } from './coverage'

const entry = (parentId: number, status: CoverageEntry['status']): CoverageEntry => ({
  parentId,
  parentName: `Родитель ${parentId}`,
  childNames: [`Ребёнок ${parentId}`],
  status,
})

describe('buildCoverage', () => {
  it('считает N из M и раскладывает по статусам', () => {
    const s = buildCoverage([entry(1, 'acked'), entry(2, 'acked'), entry(3, 'seen'), entry(4, 'delivered')])
    expect(s.total).toBe(4) // M
    expect(s.acked).toBe(2) // N
    expect(s.seen).toBe(1)
    expect(s.delivered).toBe(1)
    expect(s.done).toHaveLength(2)
    expect(s.pending).toHaveLength(2) // delivered + seen
    expect(s.pending[0].status).toBe('delivered') // не открыл — выше в списке на обзвон
  })

  it('пустая волна → все нули', () => {
    const s = buildCoverage([])
    expect(s).toMatchObject({ total: 0, acked: 0, seen: 0, delivered: 0 })
    expect(s.pending).toHaveLength(0)
    expect(s.done).toHaveLength(0)
  })

  it('все подтвердили → pending пуст', () => {
    const s = buildCoverage([entry(1, 'acked'), entry(2, 'acked')])
    expect(s.acked).toBe(2)
    expect(s.total).toBe(2)
    expect(s.pending).toHaveLength(0)
  })
})

describe('coverageVerdict', () => {
  it('пустая волна 0/0 — не «все подтвердили» (бэклог п.6)', () => {
    expect(coverageVerdict(buildCoverage([]))).toBe('empty')
  })

  it('есть неподтвердившие → pending', () => {
    expect(coverageVerdict(buildCoverage([entry(1, 'acked'), entry(2, 'seen')]))).toBe('pending')
  })

  it('все подтвердили при total > 0 → done', () => {
    expect(coverageVerdict(buildCoverage([entry(1, 'acked'), entry(2, 'acked')]))).toBe('done')
  })
})

describe('coverageScreen — что показывать на экране тренера', () => {
  it('без волны подтверждать нечего', () => {
    expect(coverageScreen(null).showAck).toBe(false)
  })

  it('без волны сводка явки ВСЕГДА показывается (бэклог п.7)', () => {
    // Родитель отвечает по RSVP и на planned-тренировки (у них изменений ещё не
    // было) — тренер должен видеть ответы и без волны.
    expect(coverageScreen(null).showRsvp).toBe(true)
  })

  it('при волне показываются и подтверждения, и явка', () => {
    expect(coverageScreen('2026-12-01T10:00:00.000Z')).toEqual({ showAck: true, showRsvp: true })
  })
})

// ─── Сводка явки по набору тренировок (мок-payload) ────────────────────────────

type MockPlayer = { id: number; group: number; parent?: number | null }
type MockRsvp = { session: number; player: number; response: 'going' | 'not_going' }

const mkPayload = (opts: { players?: MockPlayer[]; rsvps?: MockRsvp[] }) => {
  const find = vi.fn(async (args: { collection: string; where?: Record<string, { in?: unknown[] }> }) => {
    if (args.collection === 'players') {
      const groups = (args.where?.group?.in ?? []) as number[]
      return { docs: (opts.players ?? []).filter((p) => groups.includes(p.group)) }
    }
    if (args.collection === 'rsvps') {
      const sessions = (args.where?.session?.in ?? []) as number[]
      return { docs: (opts.rsvps ?? []).filter((r) => sessions.includes(r.session)) }
    }
    return { docs: [] }
  })
  return { payload: { find } as unknown as Payload, find }
}

const SESSIONS = [
  { id: 1, group: 3 },
  { id: 2, group: 3 },
  { id: 3, group: 4 },
] as unknown as Parameters<typeof loadRsvpSummaries>[1]

describe('loadRsvpSummaries — сводка явки по списку тренировок', () => {
  it('total = дети ГРУППЫ тренировки, ответы — по (session × player)', async () => {
    const m = mkPayload({
      players: [
        { id: 10, group: 3, parent: 42 },
        { id: 11, group: 3, parent: null },
        { id: 12, group: 4, parent: 42 },
      ],
      rsvps: [
        { session: 1, player: 10, response: 'going' },
        { session: 1, player: 11, response: 'not_going' },
      ],
    })

    const out = await loadRsvpSummaries(m.payload, SESSIONS)

    // Тренировка 1: двое ответили (придёт / не придёт), детей в группе двое.
    expect(out.get(1)).toMatchObject({ going: 1, notGoing: 1, noResponse: 0, total: 2 })
    // Тренировка 2 той же группы: ответов нет — дети те же двое.
    expect(out.get(2)).toMatchObject({ going: 0, notGoing: 0, noResponse: 2, total: 2 })
    // Тренировка 3 другой группы: один ребёнок, ответа нет.
    expect(out.get(3)).toMatchObject({ going: 0, notGoing: 0, noResponse: 1, total: 1 })
  })

  it('на весь список — два запроса, а не два на тренировку', async () => {
    const m = mkPayload({ players: [], rsvps: [] })
    await loadRsvpSummaries(m.payload, SESSIONS)
    expect(m.find).toHaveBeenCalledTimes(2)
  })

  it('пустой список — ни одного запроса', async () => {
    const m = mkPayload({ players: [], rsvps: [] })
    const out = await loadRsvpSummaries(m.payload, [])
    expect(out.size).toBe(0)
    expect(m.find).not.toHaveBeenCalled()
  })
})
