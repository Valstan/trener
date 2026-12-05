import { describe, it, expect, vi } from 'vitest'
import type { BasePayload, Payload } from 'payload'

import {
  MATCH_SCORE_BAD_INPUT,
  MAX_MATCH_SCORE,
  MIN_MATCH_SCORE,
  SCORER_GOALS_BAD_INPUT,
  parseMatchScore,
  parseMatchScorers,
  parseScorerGoals,
  parseScorersForGroup,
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
//
// ПРОМТ КАРМАНА #1032: маршруты читали счёт как `Number(parsed.scoreOur)` —
// неявное приведение JS превращало клиентский мусор в счёт. `Number(null)` = 0,
// `Number('')` = 0, `Number(true)` = 1, `Number([3])` = 3. Теперь счёт разбирается
// СТРОГО: только число, целое, в диапазоне.
describe('parseMatchScore', () => {
  it('целое от 0 до 999 — корректный счёт', () => {
    expect(parseMatchScore(0)).toBe(0)
    expect(parseMatchScore(3)).toBe(3)
    expect(parseMatchScore(999)).toBe(999)
  })

  it('дробный, отрицательный и за пределами диапазона — не счёт', () => {
    expect(parseMatchScore(-1)).toBeNull()
    expect(parseMatchScore(1.5)).toBeNull()
    expect(parseMatchScore(1000)).toBeNull()
    expect(parseMatchScore(Number.NaN)).toBeNull()
    expect(parseMatchScore(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('клиентский мусор не становится счётом (неявное приведение JS)', () => {
    // Раньше `Number(x)` давал: null → 0, '' → 0, true → 1, [3] → 3, '3' → 3.
    // Теперь всё это — «не счёт» (null), а не тихая запись.
    expect(parseMatchScore(null)).toBeNull()
    expect(parseMatchScore(undefined)).toBeNull()
    expect(parseMatchScore('')).toBeNull()
    expect(parseMatchScore('  ')).toBeNull()
    expect(parseMatchScore(true)).toBeNull()
    expect(parseMatchScore(false)).toBeNull()
    expect(parseMatchScore([3])).toBeNull()
    expect(parseMatchScore({})).toBeNull()
    // Строка-число — тоже не счёт: в теле запроса тип значения часть контракта.
    expect(parseMatchScore('3')).toBeNull()
    expect(parseMatchScore('1e3')).toBeNull()
  })
})

// Тексты отказов собираются ИЗ границ канона: граница меняется в одном месте —
// и текст едет за ней. Раньше маршрут отвечал на счёт вне диапазона безликим
// `{ ok: false }`, и форма показывала «Не удалось сохранить» без причины.
describe('тексты отказов — из границ канона', () => {
  it('текст по счёту называет те же границы, что и разбор', () => {
    expect(MIN_MATCH_SCORE).toBe(0)
    expect(MAX_MATCH_SCORE).toBe(999)
    expect(MATCH_SCORE_BAD_INPUT).toContain(String(MIN_MATCH_SCORE))
    expect(MATCH_SCORE_BAD_INPUT).toContain(String(MAX_MATCH_SCORE))
  })

  it('текст по голам называет те же границы, что и разбор', () => {
    expect(SCORER_GOALS_BAD_INPUT).toContain('1')
    expect(SCORER_GOALS_BAD_INPUT).toContain('99')
  })
})

describe('parseScorerGoals', () => {
  it('целое от 1 до 99 — корректное число голов', () => {
    expect(parseScorerGoals(1)).toBe(1)
    expect(parseScorerGoals(3)).toBe(3)
    expect(parseScorerGoals(99)).toBe(99)
  })

  it('вне диапазона, дробное и мусор — не число голов', () => {
    expect(parseScorerGoals(0)).toBeNull()
    expect(parseScorerGoals(100)).toBeNull()
    expect(parseScorerGoals(1.5)).toBeNull()
    expect(parseScorerGoals(null)).toBeNull()
    expect(parseScorerGoals(true)).toBeNull()
    expect(parseScorerGoals([3])).toBeNull()
    expect(parseScorerGoals('3')).toBeNull()
  })
})

describe('parseMatchScorers', () => {
  const group = new Set([7, 9])

  it('автор из группы с целым числом голов — принимается', () => {
    expect(parseMatchScorers([{ playerId: 7, goals: 2 }], group)).toEqual({
      ok: true,
      scorers: [{ player: 7, goals: 2 }],
    })
  })

  it('автор из ЧУЖОЙ группы — тихо отбрасывается (не 400: гонка перевода не роняет матч)', () => {
    expect(parseMatchScorers([{ playerId: 11, goals: 1 }], group)).toEqual({ ok: true, scorers: [] })
  })

  it('число голов вне 1..99 — ОТКАЗ (мусорный ввод), а не тихая потеря строки', () => {
    // Раньше строка просто исчезала: тренер видел «✓ Сохранено», а гола в матче
    // не было. Теперь мусорный ввод — 400 «плохой ввод» с причиной.
    expect(parseMatchScorers([{ playerId: 7, goals: 0 }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: 100 }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: 1.5 }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
  })

  it('мусорное число голов — ОТКАЗ (неявного приведения больше нет)', () => {
    // Раньше `Number(row.goals)`: true → один гол, [3] → три, '3' → три.
    expect(parseMatchScorers([{ playerId: 7, goals: true }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: [3] }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: '3' }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: null }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
  })

  it('мусорная строка (null) отбрасывается, а не роняет запрос', () => {
    // Раньше такая строка падала в `s.playerId` и уводила маршрут в 500, хотя
    // правило прямо велит такие строки отбрасывать. Пустая строка — не данные
    // (терять нечего), поэтому она отбрасывается тихо, как и раньше.
    expect(parseMatchScorers([null], group)).toEqual({ ok: true, scorers: [] })
    expect(parseMatchScorers([null, { playerId: 7, goals: 1 }], group)).toEqual({
      ok: true,
      scorers: [{ player: 7, goals: 1 }],
    })
  })

  it('id автора СТРОКОЙ — ОТКАЗ (тип значения в теле JSON — часть контракта)', () => {
    // Промт КАРМАНА #1294. Раньше стояла текстовая форма (parseIdParam) — «7»
    // строкой проходило как id ребёнка №7; теперь id из тела JSON — только число.
    expect(parseMatchScorers([{ playerId: '7', goals: 1 }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
    expect(parseMatchScorers([{ playerId: 7, goals: 1 }], group)).toEqual({
      ok: true,
      scorers: [{ player: 7, goals: 1 }],
    })
  })

  it('не-массив и пустой список — пустой результат', () => {
    expect(parseMatchScorers(null, group)).toEqual({ ok: true, scorers: [] })
    expect(parseMatchScorers(undefined, group)).toEqual({ ok: true, scorers: [] })
    expect(parseMatchScorers([], group)).toEqual({ ok: true, scorers: [] })
  })

  it('порядок списка сохраняется', () => {
    expect(parseMatchScorers([{ playerId: 9, goals: 1 }, { playerId: 7, goals: 3 }], group)).toEqual({
      ok: true,
      scorers: [
        { player: 9, goals: 1 },
        { player: 7, goals: 3 },
      ],
    })
  })

  it('мусорная строка не мешает разбору остальных, но мусорный ввод — отказ', () => {
    // Порядок проверок: сначала форма строки (не объект — тихо), затем значения
    // (мусор → отказ), затем принадлежность группе (гонка — тихо).
    expect(parseMatchScorers([{ playerId: 7, goals: 1 }, { playerId: 9, goals: 0 }], group)).toEqual({
      ok: false,
      reason: 'bad-input',
    })
  })
})

// Канон «автор гола — ребёнок из группы матча» (ADR-0011: одно правило — одно место).
//
// Правило на пути записи маршрута было написано в ДВУХ местах побайтно одинаковым
// блоком (/coach/match и /coach/match/result): прочитать детей группы, собрать из
// них множество допустимых игроков, отдать разбору авторов. Канон проверяет, что
// подготовка правила — одна, а поведение прежнее.
describe('parseScorersForGroup', () => {
  const mkPayload = (docs: { id: number; name?: string }[]) => {
    const find = vi.fn(async (args: AnyArgs) =>
      args.collection === 'players' ? { docs } : { docs: [] },
    )
    return { find } as unknown as Payload & { find: typeof find }
  }

  it('автор из группы с целым числом голов — принимается', async () => {
    const payload = mkPayload([{ id: 7, name: 'Петя' }, { id: 9, name: 'Вася' }])
    const scorers = await parseScorersForGroup(payload, 3, [{ playerId: 7, goals: 2 }], {
      limit: 1000,
    })
    expect(scorers).toEqual({ ok: true, scorers: [{ player: 7, goals: 2 }] })
  })

  it('автор из ЧУЖОЙ группы — тихо отбрасывается (гонка перевода не роняет матч)', async () => {
    const payload = mkPayload([{ id: 7, name: 'Петя' }])
    const scorers = await parseScorersForGroup(payload, 3, [{ playerId: 11, goals: 1 }], {
      limit: 1000,
    })
    expect(scorers).toEqual({ ok: true, scorers: [] })
  })

  it('мусорный ввод в строке автора — ОТКАЗ (400 «плохой ввод»), а не тихая потеря', async () => {
    const payload = mkPayload([{ id: 7, name: 'Петя' }])
    const scorers = await parseScorersForGroup(payload, 3, [{ playerId: 7, goals: 100 }], {
      limit: 1000,
    })
    expect(scorers).toEqual({ ok: false, reason: 'bad-input' })
  })

  it('детей группы читает канон «дети групп» (group + limit вызывающего)', async () => {
    const payload = mkPayload([{ id: 7, name: 'Петя' }])
    await parseScorersForGroup(payload, 3, [{ playerId: 7, goals: 1 }], { limit: 1000 })
    expect(payload.find).toHaveBeenCalledTimes(1)
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 1000, overrideAccess: true }),
    )
    const args = (payload.find.mock.calls[0]?.[0] ?? {}) as AnyArgs
    expect(args.collection).toBe('players')
    expect(args.where).toEqual({ group: { in: [3] } })
  })

  it('пустой ввод — ни одного автора и НИ ОДНОГО запроса', async () => {
    // Как было в маршрутах: проверка «массив ли это» стояла ДО чтения детей группы.
    const find = vi.fn()
    const payload = { find } as unknown as Payload & { find: typeof find }
    expect(await parseScorersForGroup(payload, 3, [])).toEqual({ ok: true, scorers: [] })
    expect(await parseScorersForGroup(payload, 3, 'мусор')).toEqual({ ok: true, scorers: [] })
    expect(await parseScorersForGroup(payload, 3, null)).toEqual({ ok: true, scorers: [] })
    expect(find).not.toHaveBeenCalled()
  })

  it('мусорная строка автора не роняет маршрут', async () => {
    const payload = mkPayload([{ id: 7, name: 'Петя' }])
    const scorers = await parseScorersForGroup(payload, 3, [null, { playerId: 7, goals: 1 }], {
      limit: 1000,
    })
    expect(scorers).toEqual({ ok: true, scorers: [{ player: 7, goals: 1 }] })
  })
})
