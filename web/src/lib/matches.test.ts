import { describe, it, expect, vi } from 'vitest'
import type { BasePayload } from 'payload'

import {
  isValidMatchScore,
  parseMatchScorers,
  resolveMatchViews,
  splitMatchViews,
} from './matches'
import type { MatchView } from '@/app/(frontend)/components/MatchCard'

// resolveMatchViews разрешает id групп/авторов в имена overrideAccess'ом (публикация
// результата внутри группы; 152-ФЗ: только имя). Проверяем маппинг и отсев пустых.
// splitMatchViews делит ленту на предстоящие/сыгранные по заполненности счёта (п.10).

type AnyArgs = Record<string, unknown>

const mkPayload = () => {
  const find = vi.fn(async (args: AnyArgs) => {
    if (args.collection === 'groups') return { docs: [{ id: 1, name: 'U-10' }] }
    if (args.collection === 'players')
      return { docs: [{ id: 7, name: 'Петя' }, { id: 9, name: 'Вася' }] }
    return { docs: [] }
  })
  return { find } as unknown as BasePayload & { find: typeof find }
}

describe('resolveMatchViews', () => {
  it('разрешает группу и авторов голов в имена, home/away нормализуется', async () => {
    const payload = mkPayload()
    const views = await resolveMatchViews(payload, [
      {
        id: 5,
        matchDate: '2026-07-01T10:00:00.000Z',
        opponent: 'Спартак',
        homeAway: 'away',
        scoreOur: 3,
        scoreOpponent: 1,
        group: 1,
        scorers: [
          { player: 7, goals: 2 },
          { player: 9, goals: 1 },
        ],
      },
    ])

    expect(views).toHaveLength(1)
    const v = views[0]
    expect(v.groupName).toBe('U-10')
    expect(v.homeAway).toBe('away')
    expect(v.scorers).toEqual([
      { name: 'Петя', goals: 2 },
      { name: 'Вася', goals: 1 },
    ])
    // overrideAccess при разрешении имён — обязателен (родитель видит чужих авторов).
    expect(payload.find).toHaveBeenCalledWith(expect.objectContaining({ overrideAccess: true }))
  })

  it('отсеивает автора без разрешённого имени и дефолтит homeAway в home', async () => {
    const payload = mkPayload()
    const views = await resolveMatchViews(payload, [
      {
        id: 6,
        matchDate: null,
        opponent: 'Динамо',
        homeAway: null,
        scoreOur: 0,
        scoreOpponent: 0,
        group: 1,
        scorers: [{ player: 999, goals: 1 }],
      },
    ])

    expect(views[0].homeAway).toBe('home')
    expect(views[0].scorers).toEqual([])
  })

  it('пустой счёт (будущий матч) остаётся null-парой, groupId пробрасывается', async () => {
    const payload = mkPayload()
    const views = await resolveMatchViews(payload, [
      {
        id: 7,
        matchDate: '2026-09-01T10:00:00.000Z',
        opponent: 'Зенит',
        homeAway: 'home',
        group: 1,
        scorers: [],
      },
    ])

    expect(views[0].scoreOur).toBeNull()
    expect(views[0].scoreOpponent).toBeNull()
    expect(views[0].groupId).toBe(1)
  })
})

describe('splitMatchViews', () => {
  const mk = (id: number, date: string, score: [number, number] | null): MatchView => ({
    id,
    matchDate: date,
    opponent: 'X',
    homeAway: 'home',
    scoreOur: score ? score[0] : null,
    scoreOpponent: score ? score[1] : null,
    groupId: 1,
    scorers: [],
  })

  it('делит по заполненности счёта: предстоящие ближайшие сверху, сыгранные свежие сверху', () => {
    // Вход отсортирован «-matchDate», как отдают страницы.
    const input = [
      mk(1, '2026-09-10T10:00:00.000Z', null), // дальний будущий
      mk(2, '2026-09-01T10:00:00.000Z', null), // ближний будущий
      mk(3, '2026-07-20T10:00:00.000Z', [2, 1]), // свежий сыгранный
      mk(4, '2026-07-01T10:00:00.000Z', [0, 3]), // старый сыгранный
    ]

    const { upcoming, played } = splitMatchViews(input)

    expect(upcoming.map((m) => m.id)).toEqual([2, 1]) // ближайший первым
    expect(played.map((m) => m.id)).toEqual([3, 4]) // свежий первым
  })

  it('половина счёта не считается сыгранным (страховка от кривых данных)', () => {
    const half = { ...mk(5, '2026-07-01T10:00:00.000Z', [1, 0]), scoreOpponent: null }
    const { upcoming, played } = splitMatchViews([half])

    expect(played).toHaveLength(0)
    expect(upcoming).toHaveLength(1)
  })
})

// Канон «счёт матча и авторы гола» (ADR-0011). Правило было написано в двух
// маршрутах (/coach/match и /coach/match/result) — копии разошлись бы при первой
// же правке диапазона, а новая копия (третий маршрут) могла унаследовать не тот.
describe('isValidMatchScore', () => {
  it('целое от 0 до 999 — корректный счёт', () => {
    expect(isValidMatchScore(0)).toBe(true)
    expect(isValidMatchScore(3)).toBe(true)
    expect(isValidMatchScore(999)).toBe(true)
  })

  it('дробный, отрицательный и за пределами диапазона — не счёт', () => {
    expect(isValidMatchScore(-1)).toBe(false)
    expect(isValidMatchScore(1.5)).toBe(false)
    expect(isValidMatchScore(1000)).toBe(false)
    expect(isValidMatchScore(Number.NaN)).toBe(false)
  })
})

describe('parseMatchScorers', () => {
  const group = new Set([7, 9])

  it('автор из группы с целым числом голов — принимается', () => {
    expect(parseMatchScorers([{ playerId: 7, goals: 2 }], group)).toEqual([{ player: 7, goals: 2 }])
  })

  it('автор из ЧУЖОЙ группы — тихо отбрасывается (не 400: гонка перевода не роняет матч)', () => {
    expect(parseMatchScorers([{ playerId: 11, goals: 1 }], group)).toEqual([])
  })

  it('число голов вне 1..99 — отбрасывается', () => {
    expect(parseMatchScorers([{ playerId: 7, goals: 0 }], group)).toEqual([])
    expect(parseMatchScorers([{ playerId: 7, goals: 100 }], group)).toEqual([])
    expect(parseMatchScorers([{ playerId: 7, goals: 1.5 }], group)).toEqual([])
  })

  it('мусорная строка (null) отбрасывается, а не роняет запрос', () => {
    // Раньше такая строка падала в `s.playerId` и уводила маршрут в 500, хотя
    // правило прямо велит такие строки отбрасывать.
    expect(parseMatchScorers([null], group)).toEqual([])
    expect(parseMatchScorers([null, { playerId: 7, goals: 1 }], group)).toEqual([
      { player: 7, goals: 1 },
    ])
  })

  it('не-массив и пустой список — пустой результат', () => {
    expect(parseMatchScorers(null, group)).toEqual([])
    expect(parseMatchScorers(undefined, group)).toEqual([])
    expect(parseMatchScorers([], group)).toEqual([])
  })

  it('порядок списка сохраняется', () => {
    expect(parseMatchScorers([{ playerId: 9, goals: 1 }, { playerId: 7, goals: 3 }], group)).toEqual([
      { player: 9, goals: 1 },
      { player: 7, goals: 3 },
    ])
  })
})
