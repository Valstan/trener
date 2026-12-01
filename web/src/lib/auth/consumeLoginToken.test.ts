import type { Payload } from 'payload'
import { describe, it, expect, vi, beforeEach } from 'vitest'

import { consumeLoginToken } from './magicLink'

// Гонка одноразового токена (промт КАРМАНА #490).
//
// Консьюм magic-link был «найди-и-обнови»: find по (tokenHash, usedAt IS NULL),
// потом update по id. Две операции — между ними токен успевал погасить кто-то ещё,
// и два параллельных POST /auth/complete-login с одной ссылки выдавали ДВЕ сессии
// (одноразовый токен срабатывал дважды).
//
// Теперь захват атомарный: запись сама несёт условие «usedAt ещё пуст».
// Тест проверяет обе стороны: (а) отказ тому, кто проиграл захват, (б) что захват
// идёт именно атомарным путём, а не «найди-и-обнови» (иначе гонка вернётся).

type Mock = {
  payload: Payload
  updateOne: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  find: ReturnType<typeof vi.fn>
}

const token = (over: Record<string, unknown> = {}) => ({
  id: 11,
  tokenHash: 'hash',
  purpose: 'login',
  email: 'p@e.ru',
  user: 7,
  player: null,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  usedAt: null,
  ...over,
})

const mockPayload = (docs: Record<string, unknown>[]): Mock => {
  const find = vi.fn().mockResolvedValue({ docs })
  const updateOne = vi.fn().mockResolvedValue({ id: 11 })
  const update = vi.fn().mockResolvedValue({ docs: [] })
  const payload = { find, update, db: { updateOne } } as unknown as Payload
  return { payload, find, update, updateOne }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('consumeLoginToken — одноразовый токен гасится ровно один раз', () => {
  it('штатный вход: сессия выдана, токен погашен', async () => {
    const { payload } = mockPayload([token()])

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: true, kind: 'login', userId: 7 })
  })

  it('захват АТОМАРНЫЙ: условие «usedAt ещё пуст» + options.atomic', async () => {
    const { payload, updateOne, update } = mockPayload([token()])

    await consumeLoginToken(payload, 'raw-token')

    const args = updateOne.mock.calls[0][0] as {
      collection: string
      where: { and: { field?: string; equals?: unknown; exists?: boolean }[] }
      data: Record<string, unknown>
      options: { atomic?: boolean }
    }
    expect(args.collection).toBe('login-tokens')
    expect(args.options?.atomic).toBe(true)
    expect(args.where.and).toEqual(
      expect.arrayContaining([{ id: { equals: 11 } }, { usedAt: { exists: false } }]),
    )
    expect(args.data.usedAt).toBeTruthy()
    // Публичный update по id — это и есть «найди-и-обнови»: он не атомарен.
    expect(update).not.toHaveBeenCalled()
  })

  it('гонка: захват проиграл (токен уже погашен параллельным запросом) — отказ', async () => {
    const { payload, updateOne } = mockPayload([token()])
    updateOne.mockResolvedValue(null) // UPDATE ... WHERE used_at IS NULL → 0 строк

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: false })
  })

  it('invite-токен: онбординг по доказанному email', async () => {
    const { payload } = mockPayload([
      token({ user: null, player: 5, email: 'p@e.ru', purpose: 'invite' }),
    ])

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: true, kind: 'invite', email: 'p@e.ru', playerId: 5 })
  })

  it('join-токен (player без email) НЕ гасится: зонд ссылкой её не сжигает', async () => {
    const { payload, updateOne } = mockPayload([token({ user: null, player: 5, email: '' })])

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: false })
    expect(updateOne).not.toHaveBeenCalled()
  })

  it('просроченный токен НЕ гасится', async () => {
    const { payload, updateOne } = mockPayload([
      token({ expiresAt: new Date(Date.now() - 60_000).toISOString() }),
    ])

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: false })
    expect(updateOne).not.toHaveBeenCalled()
  })

  it('токена нет — отказ, обращения к БД не было', async () => {
    const { payload, updateOne } = mockPayload([])

    const result = await consumeLoginToken(payload, 'raw-token')

    expect(result).toEqual({ ok: false })
    expect(updateOne).not.toHaveBeenCalled()
  })
})
