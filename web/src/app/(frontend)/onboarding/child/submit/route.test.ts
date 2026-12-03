import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест подачи заявки ребёнка (промт КАРМАНА #693).
// payload.init не поднимаем: getPayload/@payload-config замоканы.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, create, update, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, create, update, logger })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/onboarding/child/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

// Заявитель-ребёнок: статус pending и requestedRole 'child'.
const applicant = { id: 7, roles: ['applicant'], status: 'pending', requestedRole: 'child' }

const body = { childName: 'Петя', parentName: 'Мама', dateOfBirth: '2015-04-01' }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('onboarding/child/submit — заявка ребёнка', () => {
  it('штатный путь: заявка создана, имя ребёнка записано в аккаунт', async () => {
    auth.mockResolvedValue({ user: applicant })
    find.mockResolvedValue({ docs: [] }) // прежней заявки нет
    create.mockResolvedValue({ id: 11 })
    update.mockResolvedValue({ id: 7 })

    const res = await POST(post(body))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(1)
    const created = create.mock.calls[0][0] as { collection: string; data: Record<string, unknown> }
    expect(created.collection).toBe('child-registrations')
    expect(created.data).toMatchObject({ childName: 'Петя', status: 'owner_review' })
  })

  it('сбой при сохранении — 409, и причина ПОПАДАЕТ В ЛОГ (раньше глоталась молча)', async () => {
    // Главный дефект промта: пустой catch — по журналу нельзя было понять,
    // почему родителю пришёл 409.
    auth.mockResolvedValue({ user: applicant })
    find.mockRejectedValue(new Error('БД недоступна'))

    const res = await POST(post(body))

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(logger.error).toHaveBeenCalled()
    const logged = logger.error.mock.calls[0][0] as { err?: unknown }
    expect(logged.err).toBeInstanceOf(Error)
  })

  it('заявка уже подана (статус не rejected) — 409, без записи', async () => {
    auth.mockResolvedValue({ user: applicant })
    find.mockResolvedValue({ docs: [{ id: 11, status: 'owner_review' }] })

    const res = await POST(post(body))

    expect(res.status).toBe(409)
    expect(create).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('не заявитель — 403, и в базу не ходим', async () => {
    auth.mockResolvedValue({ user: { id: 8, roles: ['parent'], status: 'approved' } })

    const res = await POST(post(body))

    expect(res.status).toBe(403)
    expect(find).not.toHaveBeenCalled()
  })

  it('неполные данные — 400, до базы не доходим', async () => {
    auth.mockResolvedValue({ user: applicant })

    const res = await POST(post({ childName: 'Петя' }))

    expect(res.status).toBe(400)
    expect(find).not.toHaveBeenCalled()
  })

  it('несуществующая дата рождения — 400 «плохой ввод», а не 409 «конфликт»', async () => {
    // ПРОМТ КАРМАНА #1107: «2026-02-30» (30 февраля) проходил regex формы, а
    // Payload такую дату не отвергает — запись падала и маршрут отвечал 409
    // «конфликт», будто заявка уже есть. Теперь — 400, и до базы не доходим.
    auth.mockResolvedValue({ user: applicant })

    const res = await POST(post({ ...body, dateOfBirth: '2026-02-30' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(find).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('29 февраля не-високосного года — тоже 400 (2026 — не високосный)', async () => {
    auth.mockResolvedValue({ user: applicant })

    const res = await POST(post({ ...body, dateOfBirth: '2026-02-29' }))

    expect(res.status).toBe(400)
    expect(create).not.toHaveBeenCalled()
  })

  it('29 февраля високосного года — принимается (2024)', async () => {
    auth.mockResolvedValue({ user: applicant })
    find.mockResolvedValue({ docs: [] })
    create.mockResolvedValue({ id: 11 })
    update.mockResolvedValue({ id: 7 })

    const res = await POST(post({ ...body, dateOfBirth: '2024-02-29' }))

    expect(res.status).toBe(200)
    const created = create.mock.calls[0][0] as { data: Record<string, unknown> }
    expect(created.data).toMatchObject({ dateOfBirth: '2024-02-29' })
  })
})
