import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { createInviteAcceptToken } from './invite'

// Проверка адреса родителя на пути приглашения (промт КАРМАНА #537).
//
// Здесь стояла встроенная проверка «есть ли @» — она пропускала адрес без домена
// и голый «@». Последствия были не косметические: мусорный адрес доходил до
// createInviteAcceptToken (строка в login-tokens + письмо в очередь отправки), а
// после подтверждения acceptInvite заводил User с таким адресом, roles ['parent'],
// status 'approved' — одобренный аккаунт родителя на несуществующий почтовый ящик.
//
// Теперь проверка — общий канон (lib/emailAddress.ts, looksLikeEmail).

type Mock = { payload: Payload; create: ReturnType<typeof vi.fn>; find: ReturnType<typeof vi.fn> }

const mockPayload = (): Mock => {
  const find = vi.fn().mockResolvedValue({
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
  const create = vi.fn().mockResolvedValue({ id: 9 })
  const payload = { find, create } as unknown as Payload
  return { payload, create, find }
}

describe('createInviteAcceptToken — адрес родителя проверяется по канону', () => {
  it('нормальный адрес принимается, accept-токен создан с нормализованным адресом', async () => {
    const { payload, create } = mockPayload()

    const raw = await createInviteAcceptToken(payload, 'join-token', ' Parent@Example.RU ')

    expect(raw).toBeTruthy()
    expect(create).toHaveBeenCalledTimes(1)
    const data = (create.mock.calls[0][0] as { data: Record<string, unknown> }).data
    expect(data.email).toBe('parent@example.ru')
    expect(data.player).toBe(5)
  })

  it.each([
    ['a@b', 'адрес без домена верхнего уровня'],
    ['@', 'голый знак почты'],
    ['a b@c.ru', 'пробел внутри'],
    ['нет@', 'адрес без домена'],
    ['', 'пусто'],
  ])('некорректный адрес отвергается (%s — %s): ни токена, ни БД', async (email) => {
    const { payload, create, find } = mockPayload()

    const raw = await createInviteAcceptToken(payload, 'join-token', email)

    expect(raw).toBeNull()
    // Ни строки в login-tokens, ни обращения к БД вообще.
    expect(create).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })
})
