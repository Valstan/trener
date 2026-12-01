import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест отзыва согласия 152-ФЗ (промт КАРМАНА #537).
//
// ДЕМО-УТЕЧКА: набор владельцев сети, которым уходит пуш «родитель отозвал
// согласие», ГЛОБАЛЬНЫЙ (`roles:['owner']`, без фильтра по демо), а фильтр по
// адресату (sendPushToUser) режет только демо-АДРЕСАТА — живой владелец проходит.
// Публичный посетитель витрины (/demo → роль «родитель») — демо-родитель с
// записанным согласием — нажимал «Отозвать согласие» на экране «Аккаунт», и
// ЖИВОЙ владелец школы получал пуш: ложная тревога по 152-ФЗ от гостя.
//
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, findByID, create, delete_ } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  findByID: vi.fn(),
  create: vi.fn(),
  delete_: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    auth,
    find,
    findByID,
    create,
    delete: delete_,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  })),
}))

const { pushToUsers } = vi.hoisted(() => ({ pushToUsers: vi.fn() }))
vi.mock('@/lib/push/fanout', () => ({ pushToUsers }))

vi.mock('@/lib/legal', () => ({
  activeDocument: vi.fn(async () => ({ id: 77, contentHash: 'hash-77' })),
}))
vi.mock('@/lib/operator', () => ({
  operatorFromBranch: vi.fn(() => ({ name: 'Школа' })),
}))

import { POST } from './route'

const LIVE_OWNER = { id: 100, roles: ['owner'], demo: false }
const DEMO_OWNER = { id: 200, roles: ['owner'], demo: true }

const LIVE_PARENT = { id: 43, roles: ['parent'], demo: false, branch: 1 }
const DEMO_PARENT = { id: 42, roles: ['parent'], demo: true, branch: 3 }

const req = (): Request => new Request('http://localhost/account/consent-withdraw', { method: 'POST' })

beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ user: LIVE_PARENT })
  find.mockImplementation(async (args: { collection: string }) => {
    if (args.collection === 'consents') return { docs: [{ id: 1, parent: LIVE_PARENT.id }] }
    if (args.collection === 'legal-signatures') return { docs: [] }
    if (args.collection === 'users') return { docs: [LIVE_OWNER, DEMO_OWNER] }
    return { docs: [] }
  })
  findByID.mockResolvedValue({ id: 1, name: 'Школа' })
  create.mockResolvedValue({ id: 5 })
  delete_.mockResolvedValue({ docs: [] })
})

/** id'ы, которым ушёл пуш. */
const pushedTo = (): number[] => {
  const call = pushToUsers.mock.calls[0]
  return call ? (call[1] as number[]) : []
}

describe('POST /account/consent-withdraw — демо-витрина не будит живого владельца', () => {
  it('ЖИВОЙ родитель отзывает согласие → пуш ЖИВОМУ владельцу (как было)', async () => {
    const res = await POST(req())

    expect(res.status).toBe(200)
    expect(pushedTo()).toEqual([LIVE_OWNER.id])
  })

  it('ДЕМО-родитель (публичный посетитель витрины) → ЖИВОЙ владелец НЕ получает пуш', async () => {
    auth.mockResolvedValue({ user: DEMO_PARENT })
    find.mockImplementation(async (args: { collection: string }) => {
      if (args.collection === 'consents') return { docs: [{ id: 1, parent: DEMO_PARENT.id }] }
      if (args.collection === 'legal-signatures') return { docs: [] }
      if (args.collection === 'users') return { docs: [LIVE_OWNER, DEMO_OWNER] }
      return { docs: [] }
    })

    const res = await POST(req())

    expect(res.status).toBe(200)
    // Демо-событие уходит только демо-владельцу; живой — никогда.
    expect(pushedTo()).toEqual([DEMO_OWNER.id])
    expect(pushedTo()).not.toContain(LIVE_OWNER.id)
  })

  it('отзыв без согласия — 409, уведомления не было', async () => {
    find.mockImplementation(async (args: { collection: string }) => {
      if (args.collection === 'consents') return { docs: [] }
      return { docs: [] }
    })

    const res = await POST(req())

    expect(res.status).toBe(409)
    expect(pushToUsers).not.toHaveBeenCalled()
  })

  it('не-родитель — 401, уведомления не было', async () => {
    auth.mockResolvedValue({ user: { id: 9, roles: ['coach'], demo: false } })

    const res = await POST(req())

    expect(res.status).toBe(401)
    expect(pushToUsers).not.toHaveBeenCalled()
  })
})
