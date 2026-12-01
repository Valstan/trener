import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест приглашения по join-ссылке (промт КАРМАНА #537).
//
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
vi.mock('@payload-config', () => ({ default: {} }))

const { find, create, sendInviteAcceptEmail } = vi.hoisted(() => ({
  find: vi.fn(),
  create: vi.fn(),
  sendInviteAcceptEmail: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    find,
    create,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  })),
}))
vi.mock('@/lib/email/magicLinkEmail', () => ({ sendInviteAcceptEmail }))
// Лимит частоты — не предмет теста; без мока бакет «unknown» исчерпал бы его
// после пяти запросов и тест падал бы «мимо» своего предмета.
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn(() => true) }))

import { POST } from './route'

const req = (email: string): Request =>
  new Request('http://localhost/auth/accept-invite', {
    method: 'POST',
    body: JSON.stringify({ token: 'join-token', email }),
    headers: { 'content-type': 'application/json' },
  })

beforeEach(() => {
  vi.clearAllMocks()
  // Валидный join-токен: peekInviteToken должен найти ребёнка.
  find.mockResolvedValue({
    docs: [
      {
        id: 3,
        tokenHash: 'hash',
        purpose: 'invite',
        email: '',
        player: { id: 5, name: 'Иван', group: null },
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        usedAt: null,
      },
    ],
  })
  create.mockResolvedValue({ id: 9 })
})

describe('POST /auth/accept-invite — адрес родителя проверяется по канону', () => {
  it('корректный адрес: accept-токен создан, письмо отправлено', async () => {
    const res = await POST(req('parent@example.ru'))

    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledTimes(1)
    expect(sendInviteAcceptEmail).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a@b', 'адрес без домена верхнего уровня'],
    ['@', 'голый знак почты'],
    ['a b@c.ru', 'пробел внутри'],
  ])('мусорный адрес (%s — %s): ни токена, ни письма, ни обращения к БД', async (email) => {
    const res = await POST(req(email))

    // Ответ прежний — нейтральный (существование ссылки не раскрываем).
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(find).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(sendInviteAcceptEmail).not.toHaveBeenCalled()
  })
})
