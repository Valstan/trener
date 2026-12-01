import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест публичного входа по magic-link (промт КАРМАНА #537).
//
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
vi.mock('@payload-config', () => ({ default: {} }))

const { find, create, sendLoginEmail } = vi.hoisted(() => ({
  find: vi.fn(),
  create: vi.fn(),
  sendLoginEmail: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    find,
    create,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  })),
}))
vi.mock('@/lib/email/magicLinkEmail', () => ({ sendLoginEmail }))
// Лимит частоты — не предмет теста; без мока бакет «unknown» исчерпал бы его
// после пяти запросов и тест падал бы «мимо» своего предмета.
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn(() => true) }))

import { POST } from './route'

const req = (email: string): Request =>
  new Request('http://localhost/auth/request-login', {
    method: 'POST',
    body: JSON.stringify({ email }),
    headers: { 'content-type': 'application/json' },
  })

beforeEach(() => {
  vi.clearAllMocks()
  find.mockResolvedValue({ docs: [{ id: 7, email: 'parent@example.ru', roles: ['parent'] }] })
  create.mockResolvedValue({ id: 9 })
})

describe('POST /auth/request-login — адрес проверяется по канону', () => {
  it('корректный адрес: токен создан, письмо отправлено', async () => {
    const res = await POST(req('parent@example.ru'))

    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledTimes(1)
    expect(sendLoginEmail).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a@b', 'адрес без домена верхнего уровня'],
    ['@', 'голый знак почты'],
    ['a b@c.ru', 'пробел внутри'],
  ])('мусорный адрес (%s — %s): ни строки в login-tokens, ни письма', async (email) => {
    const res = await POST(req(email))

    // Ответ прежний — нейтральный (перебор адресов невозможен).
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    // Ни одного обращения к БД и ни одного письма.
    expect(find).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(sendLoginEmail).not.toHaveBeenCalled()
  })

  it('неизвестный адрес — тот же ответ, что и у мусорного (нет утечки перебора)', async () => {
    find.mockResolvedValue({ docs: [] })

    const res = await POST(req('nobody@example.ru'))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(create).not.toHaveBeenCalled()
    expect(sendLoginEmail).not.toHaveBeenCalled()
  })
})
