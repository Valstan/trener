import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест записи оплаты (промт КАРМАНА #1107): «оплачено по» —
// дата из клиентского ввода, и она должна СУЩЕСТВОВАТЬ как календарная.
// payload.init не поднимаем: getPayload/@payload-config замоканы.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, create, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, create, logger })),
  APIError: class APIError extends Error {},
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/coach/payment', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

// Живой владелец сети: скоуп не сужает, до базы доходим.
const owner = { id: 1, roles: ['owner'], demo: false }

beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ user: owner })
  create.mockResolvedValue({ id: 5 })
})

describe('coach/payment — «оплачено по»', () => {
  it('штатный путь: запись оплаты создана', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-07-20' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const created = create.mock.calls[0][0] as { collection: string; data: Record<string, unknown> }
    expect(created.collection).toBe('subscriptions')
    expect(created.data).toMatchObject({ player: 3, paidUntil: '2026-07-20' })
  })

  it('несуществующая календарная дата — 400 «плохой ввод», до базы не доходим', async () => {
    // «2026-02-30» (30 февраля) JS разбирает в 2 марта, и проверка «дата
    // разбирается» его пропускала: такая дата доходила до БД.
    const res = await POST(post({ playerId: 3, paidUntil: '2026-02-30' }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('29 февраля не-високосного года — тоже 400 (2026 не високосный)', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-02-29' }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('29 февраля високосного года — принимается (2024)', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2024-02-29' }))

    expect(res.status).toBe(200)
    const created = create.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(created.data).toMatchObject({ paidUntil: '2024-02-29' })
  })
})

// Регресс на реальный дефект (промт КАРМАНА #1156): канон «календарная дата
// существует» применялся к ОДНОЙ дате из двух. «Оплачено по» проверялось по
// канону, а «оплачено с» — только порядком дат (paidRangeValid → Date.parse):
// «2026-02-30» (30 февраля) проходило и ТИХО превращалось в 2 марта в журнале
// оплат: бухгалтер вводил «оплачено с 30.02.2026», а в базе и на экране было
// «02.03.2026».
describe('coach/payment — «оплачено с»', () => {
  it('несуществующая календарная дата — 400 «плохой ввод», до базы не доходим', async () => {
    const res = await POST(post({ playerId: 3, paidFrom: '2026-02-30', paidUntil: '2026-12-31' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(create).not.toHaveBeenCalled()
  })

  it('29 февраля не-високосного года — тоже 400', async () => {
    const res = await POST(post({ playerId: 3, paidFrom: '2026-02-29', paidUntil: '2026-12-31' }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('мусор в «оплачено с» — 400 «плохой ввод», а не «оплачено с позже оплачено по»', async () => {
    // Раньше неразбираемая дата доходила до проверки порядка и выглядела как
    // «оплачено с позже оплачено по» — то есть отказ по делу, а не по вводу.
    const res = await POST(post({ playerId: 3, paidFrom: 'не дата', paidUntil: '2026-12-31' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ ok: false })
    expect(create).not.toHaveBeenCalled()
  })

  it('настоящие даты — запись создаётся с ними как есть', async () => {
    const res = await POST(post({ playerId: 3, paidFrom: '2026-01-01', paidUntil: '2026-12-31' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const created = create.mock.calls[0][0] as { collection: string; data: Record<string, unknown> }
    expect(created.collection).toBe('subscriptions')
    expect(created.data).toMatchObject({ player: 3, paidFrom: '2026-01-01', paidUntil: '2026-12-31' })
  })

  it('порядок дат по-прежнему проверяется отдельным сообщением', async () => {
    const res = await POST(post({ playerId: 3, paidFrom: '2026-09-01', paidUntil: '2026-08-01' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: '«Оплачено с» позже «оплачено по»' })
    expect(create).not.toHaveBeenCalled()
  })
})

// Регресс на потерю суммы (промт КАРМАНА #1444): сумма была ЕДИНСТВЕННЫМ полем
// маршрута, которое принимало мусор «по-своему». Остальные поля отвергают мусор
// кодом 400 (идентификатор — parseIdNumber, даты — isRealClientDate, заметка —
// parseClientText), а сумма превращалась в «суммы нет» ТИХО:
//
//   const amount = typeof parsed.amount === 'number' ? parsed.amount : null
//
// То есть запрос `{"amount": "2500"}` отвечал 200, а запись оплаты создавалась
// БЕЗ суммы: бухгалтер отметил «2500 ₽», а в журнале оплат суммы не было.
describe('coach/payment — сумма', () => {
  it('сумма-строка — 400 «плохой ввод», а не запись без суммы', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: '2500' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'Проверьте сумму' })
    expect(create).not.toHaveBeenCalled()
  })

  it('сумма-булево — тоже 400 (тип значения — часть контракта тела)', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: true }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('сумма-объект — тоже 400', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: { rub: 2500 } }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('сумма-число — записывается как есть', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: 2500 }))

    expect(res.status).toBe(200)
    const created = create.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(created.data).toMatchObject({ amount: 2500 })
  })

  it('сумма не задана (поле отсутствует) — запись без суммы, как было', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31' }))

    expect(res.status).toBe(200)
    const created = create.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(created.data).toMatchObject({ amount: null })
  })

  it('сумма-ноль — валидная сумма (не путается с «не задана»)', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: 0 }))

    expect(res.status).toBe(200)
    const created = create.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(created.data).toMatchObject({ amount: 0 })
  })

  it('сумма вне границы — по-прежнему 400', async () => {
    const res = await POST(post({ playerId: 3, paidUntil: '2026-12-31', amount: 2_000_000 }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })
})
