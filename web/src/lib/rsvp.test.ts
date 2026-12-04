import { afterEach, describe, it, expect, vi } from 'vitest'

import { rsvpKey, selectReminderParents, sessionNeedsReminder, submitRsvp, summarizeRsvp } from './rsvp'

describe('selectReminderParents', () => {
  it('напоминаем родителям детей без RSVP; ответившие и сироты — мимо', () => {
    const slots = [
      { sessionId: 1, playerId: 10, parentId: 100 }, // нет RSVP → напомнить 100
      { sessionId: 1, playerId: 11, parentId: 100 }, // другой ребёнок 100, RSVP есть → но 100 уже в списке
      { sessionId: 1, playerId: 12, parentId: 200 }, // RSVP есть → не напоминать (если только этот ребёнок)
      { sessionId: 1, playerId: 13, parentId: null }, // сирота → пропуск
    ]
    const responded = new Set([rsvpKey(1, 11), rsvpKey(1, 12)])
    const targets = selectReminderParents(slots, responded)
    expect(targets).toContain(100) // ребёнок 10 без ответа
    expect(targets).not.toContain(200) // единственный ребёнок ответил
    expect(targets).toHaveLength(1)
  })

  it('все ответили → пустой список', () => {
    const slots = [{ sessionId: 2, playerId: 20, parentId: 300 }]
    expect(selectReminderParents(slots, new Set([rsvpKey(2, 20)]))).toEqual([])
  })

  it('дедуп: родитель с двумя неответившими детьми — одно напоминание', () => {
    const slots = [
      { sessionId: 3, playerId: 30, parentId: 400 },
      { sessionId: 3, playerId: 31, parentId: 400 },
    ]
    expect(selectReminderParents(slots, new Set())).toEqual([400])
  })
})

describe('summarizeRsvp', () => {
  it('считает going/notGoing/noResponse от общего числа детей', () => {
    expect(summarizeRsvp(5, ['going', 'going', 'not_going'])).toEqual({
      going: 2,
      notGoing: 1,
      noResponse: 2,
      total: 5,
    })
  })
  it('ответов больше нет → noResponse не уходит в минус', () => {
    expect(summarizeRsvp(2, ['going', 'going', 'going'])).toMatchObject({ going: 3, noResponse: 0 })
  })
})

describe('sessionNeedsReminder', () => {
  const now = Date.parse('2026-08-09T12:00:00.000Z')
  const iso = (offsetH: number) => new Date(now + offsetH * 3600_000).toISOString()

  it('впереди и в окне 48 ч → напоминаем', () => {
    expect(sessionNeedsReminder({ startDate: iso(24) }, now)).toBe(true)
    expect(sessionNeedsReminder({ startDate: iso(47.9) }, now)).toBe(true)
  })

  it('за пределами окна или уже прошла → нет', () => {
    expect(sessionNeedsReminder({ startDate: iso(49) }, now)).toBe(false)
    expect(sessionNeedsReminder({ startDate: iso(-1) }, now)).toBe(false)
  })

  it('отменённая → нет', () => {
    expect(sessionNeedsReminder({ startDate: iso(10), status: 'cancelled' }, now)).toBe(false)
  })

  it('уже напоминали (дедуп ежедневного таймера × окна 48 ч) → нет', () => {
    expect(sessionNeedsReminder({ startDate: iso(10), rsvpReminderSentAt: iso(-14) }, now)).toBe(false)
  })

  it('битая дата → нет (не роняем прогон)', () => {
    expect(sessionNeedsReminder({ startDate: 'не дата' }, now)).toBe(false)
  })
})

describe('submitRsvp — ответ сервера не теряется', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubFetch = (impl: (url: string, init?: RequestInit) => Promise<Response> | Response) => {
    const fetchMock = vi.fn(impl)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('2xx → ответ принят (true)', async () => {
    stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await expect(submitRsvp(7, 42, 'going')).resolves.toBe(true)
  })

  it.each([
    [400, 'неверный ввод / тренировка не из группы ребёнка'],
    [401, 'нет сессии или согласия'],
    [403, 'ребёнок не этого родителя'],
    [404, 'тренировки нет'],
    [500, 'гонка двух тапов (violation) — маршрут ждёт ретрая'],
  ])('отказ %i (%s) → ответ НЕ принят (false)', async (status) => {
    stubFetch(() => new Response(JSON.stringify({ ok: false }), { status }))
    await expect(submitRsvp(7, 42, 'going')).resolves.toBe(false)
  })

  it('сеть отвалилась → ответ НЕ принят (false), исключение наружу не выходит', async () => {
    stubFetch(() => {
      throw new Error('network down')
    })
    await expect(submitRsvp(7, 42, 'not_going')).resolves.toBe(false)
  })

  it('запрос уходит на /parent/rsvp с (session × player) и ответом', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await submitRsvp(7, 42, 'going')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/parent/rsvp')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ sessionId: 7, playerId: 42, response: 'going' })
  })
})
