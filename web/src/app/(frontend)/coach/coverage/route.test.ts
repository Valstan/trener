import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест живого обновления экрана coverage (промт КАРМАНА #523).
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, findByID, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  findByID: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, findByID, logger })),
}))

import { GET } from './route'

const OWNER = { id: 1, roles: ['owner'] }
const COACH = { id: 5, roles: ['coach'] }

const SESSION = {
  id: 7,
  group: 3,
  status: 'changed',
  changedAt: '2026-07-01T10:00:00.000Z',
  startDate: '2026-07-02T18:00:00.000Z',
}

const req = (query = '?sessionId=7'): Request =>
  new Request(`http://localhost/coach/coverage${query}`)

beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ user: OWNER })
  findByID.mockResolvedValue(SESSION)
  find.mockImplementation(async (args: { collection: string }) => {
    if (args.collection === 'groups') return { docs: [] }
    if (args.collection === 'players') return { docs: [{ id: 1, name: 'Петя', group: 3, parent: 42 }] }
    if (args.collection === 'rsvps') return { docs: [{ id: 9, session: 7, player: 1, response: 'going' }] }
    if (args.collection === 'notifications') return { docs: [] }
    if (args.collection === 'users') return { docs: [{ id: 42, name: 'Мама', email: 'm@example.ru' }] }
    return { docs: [] }
  })
})

describe('coach/coverage — живое обновление экрана тренера', () => {
  it('владелец получает покрытие сессии (маршрута раньше не было — был 404)', async () => {
    const res = await GET(req())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.wave).toBe(SESSION.changedAt)
    expect(body.summary).toMatchObject({ total: 0, acked: 0 })
    expect(body.rsvp).toMatchObject({ going: 1, notGoing: 0, noResponse: 0, total: 1 })
    expect(body.unreachable).toBe(0)
  })

  it('тренер без доступа к сессии получает 404 (не 403 — не выдаём факт существования)', async () => {
    auth.mockResolvedValue({ user: COACH })
    const res = await GET(req())

    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ ok: false })
  })

  it('без sessionId — 400, без обращения к БД', async () => {
    const res = await GET(req(''))

    expect(res.status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('без авторизации — 401, без обращения к БД', async () => {
    auth.mockResolvedValue({ user: null })
    const res = await GET(req())

    expect(res.status).toBe(401)
    expect(findByID).not.toHaveBeenCalled()
  })
})
