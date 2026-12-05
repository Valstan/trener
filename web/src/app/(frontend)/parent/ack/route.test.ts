import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест подтверждения уведомления родителем
// (промт КАРМАНА #765). payload.init не поднимаем: getPayload/@payload-config
// замоканы — проверяем ровно диспетчер route.ts.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, findByID, update } = vi.hoisted(() => ({
  auth: vi.fn(),
  findByID: vi.fn(),
  update: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, findByID, update, logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/parent/ack', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const parent = { id: 5, roles: ['parent'] }
const notif = { id: 9, parent: 5, status: 'delivered' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('parent/ack — подтверждение уведомления', () => {
  it('штатный путь: уведомление подтверждено, статус acked', async () => {
    auth.mockResolvedValue({ user: parent })
    findByID.mockResolvedValue(notif)
    update.mockResolvedValue({ id: 9 })

    const res = await POST(post({ notificationId: 9 }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(update).toHaveBeenCalledTimes(1)
    expect((update.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      status: 'acked',
    })
  })

  it('уведомления нет (null из findByID) — 404, и это НЕ сбой базы', async () => {
    auth.mockResolvedValue({ user: parent })
    findByID.mockResolvedValue(null)

    const res = await POST(post({ notificationId: 9 }))

    expect(res.status).toBe(404)
    expect(update).not.toHaveBeenCalled()
    // Отсутствие записи — штатный отказ, логировать нечего.
    expect(console.error).not.toHaveBeenCalled()
  })

  it('сбой базы — 500, и причина ПОПАДАЕТ В ЛОГ (раньше был тихий 404)', async () => {
    // Главный дефект: `.catch(() => null)` делал сбой базы неотличимым от
    // «уведомления нет» — и по журналу одно от другого было не различить.
    auth.mockResolvedValue({ user: parent })
    findByID.mockRejectedValue(new Error('БД недоступна'))

    const res = await POST(post({ notificationId: 9 }))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(console.error).toHaveBeenCalled()
    expect((vi.mocked(console.error).mock.calls[0][1] as Error).message).toBe('БД недоступна')
    expect(update).not.toHaveBeenCalled()
  })

  it('чужое уведомление — 403 (владельцем может быть только его родитель)', async () => {
    auth.mockResolvedValue({ user: parent })
    findByID.mockResolvedValue({ id: 9, parent: 6, status: 'delivered' })

    const res = await POST(post({ notificationId: 9 }))

    expect(res.status).toBe(403)
    expect(update).not.toHaveBeenCalled()
  })

  it('id СТРОКОЙ — 400 «плохой ввод»: тип значения в теле JSON — часть контракта', async () => {
    // Промт КАРМАНА #1294. Раньше маршрут принимал «9» строкой (текстовая форма
    // идентификатора), тогда как соседние маршруты тот же ввод отвергали: один и
    // тот же класс ввода отвечал по-разному в зависимости от маршрута.
    auth.mockResolvedValue({ user: parent })

    const res = await POST(post({ notificationId: '9' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
