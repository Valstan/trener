import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест назначения родителя детской заявке (промт КАРМАНА #693).
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, findByID, update, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  findByID: vi.fn(),
  update: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, findByID, update, logger })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/coach/child-requests/assign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

// Живой владелец сети (не демо) — иначе isFullOwner не пройдёт.
const owner = { id: 1, roles: ['owner'] }
const parent = { id: 5, roles: ['parent'], status: 'approved', branch: 2 }
const registration = { id: 3, status: 'owner_review' }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('coach/child-requests/assign — назначение родителя', () => {
  it('штатный путь: заявка уходит родителю на проверку', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'users' ? parent : registration,
    )
    update.mockResolvedValue({ id: 3 })

    const res = await POST(post({ requestId: 3, parentId: 5 }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(update).toHaveBeenCalledTimes(1)
    expect((update.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      proposedParent: 5,
      branch: 2,
      status: 'parent_review',
    })
  })

  it('заявки нет (null из findByID) — 404, и это НЕ сбой базы', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'users' ? parent : null,
    )

    const res = await POST(post({ requestId: 3, parentId: 5 }))

    expect(res.status).toBe(404)
    expect(update).not.toHaveBeenCalled()
    // Отсутствие записи — штатный отказ, логировать нечего.
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('сбой базы — 500, и причина ПОПАДАЕТ В ЛОГ (раньше был тихий 404)', async () => {
    // Главный дефект промта: сбой базы выглядел как «заявка не найдена» (404),
    // и по журналу нельзя было отличить одно от другого.
    auth.mockResolvedValue({ user: owner })
    findByID.mockRejectedValue(new Error('БД недоступна'))

    const res = await POST(post({ requestId: 3, parentId: 5 }))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(logger.error).toHaveBeenCalled()
    const logged = logger.error.mock.calls[0][0] as { err?: unknown; requestId?: number }
    expect(logged.err).toBeInstanceOf(Error)
    expect(logged.requestId).toBe(3)
  })

  it('заявка не в статусе owner_review — 409, без записи', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'users' ? parent : { id: 3, status: 'parent_review' },
    )

    const res = await POST(post({ requestId: 3, parentId: 5 }))

    expect(res.status).toBe(409)
    expect(update).not.toHaveBeenCalled()
  })

  it('не владелец — 403, и в базу не ходим', async () => {
    auth.mockResolvedValue({ user: { id: 2, roles: ['coach'] } })

    const res = await POST(post({ requestId: 3, parentId: 5 }))

    expect(res.status).toBe(403)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('мусорные id (0, дробные, не числа) — 400', async () => {
    auth.mockResolvedValue({ user: owner })

    expect((await POST(post({ requestId: 0, parentId: 5 }))).status).toBe(400)
    expect((await POST(post({ requestId: 3, parentId: 0 }))).status).toBe(400)
    expect((await POST(post({ requestId: 1.5, parentId: 5 }))).status).toBe(400)
    expect((await POST(post({}))).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('id СТРОКОЙ — 400 «плохой ввод»: тип значения в теле JSON — часть контракта', async () => {
    // Промт КАРМАНА #1294. Раньше маршрут принимал «3» строкой (текстовая форма
    // идентификатора), тогда как соседние маршруты тот же ввод отвергали.
    auth.mockResolvedValue({ user: owner })

    expect((await POST(post({ requestId: '3', parentId: 5 }))).status).toBe(400)
    expect((await POST(post({ requestId: 3, parentId: '5' }))).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
