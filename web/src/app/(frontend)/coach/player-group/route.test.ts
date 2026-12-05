import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест перевода ребёнка в группу (промт КАРМАНА #693).
// payload.init не поднимаем: getPayload/@payload-config замоканы.
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))

const { auth, findByID, find, update, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  findByID: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, findByID, find, update, logger })),
}))

import { PATCH } from './route'

const patch = (body: unknown): Request =>
  new Request('http://localhost/coach/player-group', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

// Живой владелец сети (не демо) — isFullOwner.
const owner = { id: 1, roles: ['owner'] }
const player = { id: 5, branch: 2 }
const group = { id: 9, branch: 2 }

beforeEach(() => {
  vi.clearAllMocks()
  // Реализация findByID сбрасывается: иначе отказ предыдущего теста («сбой базы»)
  // дотягивается до следующего и ломает его ожидания.
  findByID.mockReset()
})

describe('coach/player-group — перевод ребёнка в группу', () => {
  it('штатный путь: группа и филиал проставлены', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'players' ? player : group,
    )
    update.mockResolvedValue({ id: 5 })

    const res = await PATCH(patch({ playerId: 5, groupId: 9 }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(update).toHaveBeenCalledTimes(1)
    expect((update.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      group: 9,
      branch: 2,
    })
  })

  it('ребёнка нет (null из findByID) — 404, и это НЕ сбой базы', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'players' ? null : group,
    )

    const res = await PATCH(patch({ playerId: 5, groupId: 9 }))

    expect(res.status).toBe(404)
    expect(update).not.toHaveBeenCalled()
    // Отсутствие записи — штатный отказ, логировать нечего.
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('сбой базы — 500, и причина ПОПАДАЕТ В ЛОГ (раньше был тихий 404)', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockRejectedValue(new Error('БД недоступна'))

    const res = await PATCH(patch({ playerId: 5, groupId: 9 }))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(logger.error).toHaveBeenCalled()
    const logged = logger.error.mock.calls[0][0] as { err?: unknown; playerId?: number }
    expect(logged.err).toBeInstanceOf(Error)
    expect(logged.playerId).toBe(5)
  })

  it('не персонал — 401, и в базу не ходим', async () => {
    auth.mockResolvedValue({ user: null })

    const res = await PATCH(patch({ playerId: 5, groupId: 9 }))

    expect(res.status).toBe(401)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('мусорные id — 400, до базы не доходим', async () => {
    auth.mockResolvedValue({ user: owner })

    expect((await PATCH(patch({ playerId: 0, groupId: 9 }))).status).toBe(400)
    expect((await PATCH(patch({ playerId: 5, groupId: 1.5 }))).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('id СТРОКОЙ — 400 «плохой ввод»: тип значения в теле JSON — часть контракта', async () => {
    // Промт КАРМАНА #1294. Раньше маршрут принимал «5» строкой (текстовая форма
    // идентификатора), тогда как соседние маршруты тот же ввод отвергали.
    auth.mockResolvedValue({ user: owner })

    expect((await PATCH(patch({ playerId: '5', groupId: 9 }))).status).toBe(400)
    expect((await PATCH(patch({ playerId: 5, groupId: '9' }))).status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
