import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест подтверждения детской заявки (промт КАРМАНА #464).
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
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
  new Request('http://localhost/account/child-request/respond', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const parent = { id: 5, roles: ['parent'], branch: 2 }

beforeEach(() => {
  vi.clearAllMocks()
})

// Заявка в статусе parent_review (родитель её и подтверждает).
const registration = (over: Record<string, unknown> = {}) => ({
  id: 3,
  status: 'parent_review',
  account: 9,
  childName: 'Петя',
  dateOfBirth: '2015-04-01',
  proposedParent: 5,
  branch: 2,
  ...over,
})

describe('account/child-request/respond — подтверждение заявки', () => {
  it('штатный путь: ребёнок заведён, аккаунт одобрен, заявка принята', async () => {
    auth.mockResolvedValue({ user: parent })
    find.mockResolvedValueOnce({ docs: [registration()] })
    find.mockResolvedValueOnce({ docs: [] }) // дети родителя — дубля нет
    create.mockResolvedValue({ id: 42 })
    update.mockResolvedValue({ docs: [] })

    const res = await POST(post({ requestId: 3, accept: true }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deduplicated: false })
    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0][0] as { data: Record<string, unknown> }).data.parent).toBe(5)
    // Роль 'child' выдаётся именно аккаунту ребёнка из заявки.
    const userUpdate = update.mock.calls.find((c) => (c[0] as { collection: string }).collection === 'users')
    expect((userUpdate?.[0] as { id: number }).id).toBe(9)
  })

  it('у заявки нет аккаунта ребёнка (аккаунт удалён) — 409, ребёнок НЕ заводится', async () => {
    auth.mockResolvedValue({ user: parent })
    find.mockResolvedValueOnce({ docs: [registration({ account: null })] })

    const res = await POST(post({ requestId: 3, accept: true }))

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ ok: false, reason: 'no-account' })
    // Ключевое: ребёнок не создаётся «наполовину» (без аккаунта и без группы).
    expect(create).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalled()
  })

  it('сбой внутри обработки — 409, и причина ПОПАДАЕТ В ЛОГ (не глотается молча)', async () => {
    auth.mockResolvedValue({ user: parent })
    find.mockResolvedValueOnce({ docs: [registration()] })
    find.mockRejectedValueOnce(new Error('БД недоступна'))

    const res = await POST(post({ requestId: 3, accept: true }))

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ ok: false })
    // Раньше ошибка уходила в пустой catch — по журналу нельзя было понять причину.
    expect(logger.error).toHaveBeenCalled()
    const logged = logger.error.mock.calls[0][0] as { err?: unknown; requestId?: number }
    expect(logged.requestId).toBe(3)
    expect(logged.err).toBeInstanceOf(Error)
  })

  it('отказ родителя — заявка отклоняется, ребёнок не заводится', async () => {
    auth.mockResolvedValue({ user: parent })
    find.mockResolvedValueOnce({ docs: [registration()] })
    update.mockResolvedValue({ docs: [] })

    const res = await POST(post({ requestId: 3, accept: false }))

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true })
    expect(create).not.toHaveBeenCalled()
    const regUpdate = update.mock.calls.find(
      (c) => (c[0] as { collection: string }).collection === 'child-registrations',
    )
    expect((regUpdate?.[0] as { data: { status: string } }).data.status).toBe('rejected')
  })
})
