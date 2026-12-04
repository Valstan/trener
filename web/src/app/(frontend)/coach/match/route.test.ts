import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест POST /coach/match — про РОЛЕВОЙ ГЕЙТ «кто персонал».
//
// payload.init не поднимаем: getPayload/@payload-config замоканы.
//
// Дефект, который закрывает этот тест: гейт стоял на `isCoach(user) ||
// isOwner(user)` — гейте ДО-M5, где роль `admin` была «владельцем де-факто». После
// M5 `admin` — это ФИЛИАЛЬНЫЙ администратор (docs/m5-design.md §2), и coach-страницы
// его пускают («admin филиала — полноправный staff (M5)») и рисуют формы, — а
// маршрут отвечал 401. Админ филиала видел форму и не мог её отправить.
//
// ГРАНИЦА НЕ РАСШИРЯЕТСЯ: что персонал может трогать, решает лестница скоупов
// (staffCanManageGroup). Тест доказывает обе стороны — админ СВОЕГО филиала проходит,
// админ ЧУЖОГО — 403 (и в базу не ходим).
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, create, logger } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, create, logger })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/coach/match', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const match = { groupId: 9, matchDate: '2026-07-01T10:00:00.000Z', opponent: 'Сокол' }

// Группы филиала: админ видит группы СВОЕГО филиала, тренер — свои.
const groupsByBranch: Record<number, { id: number }[]> = {
  3: [{ id: 9 }],
}

beforeEach(() => {
  vi.clearAllMocks()
  find.mockReset()
  create.mockReset()
  find.mockImplementation(async (args: { collection: string; where?: Record<string, unknown> }) => {
    if (args.collection !== 'groups') return { docs: [] }
    const where = args.where as { branch?: { equals?: number }; coaches?: { in?: number[] } } | undefined
    if (where?.branch?.equals != null) return { docs: groupsByBranch[where.branch.equals] ?? [] }
    if (where?.coaches?.in != null) {
      // Тренер — только те группы, где он в coaches.
      return { docs: where.coaches.in.includes(7) ? [{ id: 9 }] : [] }
    }
    return { docs: [] }
  })
  create.mockResolvedValue({ id: 42 })
})

describe('coach/match — ролевой гейт «кто персонал»', () => {
  it('админ СВОЕГО филиала проходит гейт и создаёт матч (было 401 по форме)', async () => {
    auth.mockResolvedValue({ user: { id: 5, roles: ['admin'], branch: 3 } })

    const res = await POST(post(match))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      group: 9,
      opponent: 'Сокол',
    })
  })

  it('админ ЧУЖОГО филиала — 403, и в базу не ходим (граница не расширилась)', async () => {
    auth.mockResolvedValue({ user: { id: 6, roles: ['admin'], branch: 4 } })

    const res = await POST(post(match))

    expect(res.status).toBe(403)
    expect(create).not.toHaveBeenCalled()
  })

  it('тренер своей группы — 200', async () => {
    auth.mockResolvedValue({ user: { id: 7, roles: ['coach'] } })

    const res = await POST(post(match))

    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('тренер ЧУЖОЙ группы — 403, и в базу не ходим', async () => {
    auth.mockResolvedValue({ user: { id: 8, roles: ['coach'] } })

    const res = await POST(post(match))

    expect(res.status).toBe(403)
    expect(create).not.toHaveBeenCalled()
  })

  it('владелец сети — 200 (все группы)', async () => {
    auth.mockResolvedValue({ user: { id: 1, roles: ['owner'] } })

    const res = await POST(post(match))

    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('родитель — 401, и в базу не ходим (ролевой гейт на месте)', async () => {
    auth.mockResolvedValue({ user: { id: 3, roles: ['parent'] } })

    const res = await POST(post(match))

    expect(res.status).toBe(401)
    expect(find).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })
})
