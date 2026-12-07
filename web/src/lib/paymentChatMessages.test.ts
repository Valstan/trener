import type { Payload, TypedUser } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { PAYMENT_MESSAGES_PER_THREAD, paymentMessagesByThread } from './paymentChatMessages'

// Канон «сообщения платёжных диалогов — одним запросом» (ADR-0011: правило — в
// одном месте).
//
// Что было. Экран «Связь с бухгалтерией» обходил филиалы родителя и ВНУТРИ
// каждой ветки делал свой запрос к `payment-messages` — на каждый заход на
// страницу по одному запросу НА ФИЛИАЛ (N+1). Плюс промиссы отдавались как ДЕТИ
// массива (`.map(async …)`), то есть отдельный поток на каждый элемент списка.
//
// Приёмка поведенческая: гейт смотрит, что канон делает ОДИН запрос и раскладывает
// сообщения по ветке. Вернуть по запросу на ветку — тест обязан покраснеть.

const user = { id: 5, roles: ['parent'] } as unknown as TypedUser

type Doc = { id: number; thread: number; body: string }

const makePayload = (docs: Doc[]): { payload: Payload; find: ReturnType<typeof vi.fn> } => {
  const find = vi.fn().mockResolvedValue({ docs })
  return { payload: { find } as unknown as Payload, find }
}

describe('канон «сообщения платёжных диалогов» (paymentMessagesByThread)', () => {
  it('читает сообщения всех диалогов ОДНИМ запросом', async () => {
    const { payload, find } = makePayload([
      { id: 1, thread: 10, body: 'первое' },
      { id: 2, thread: 20, body: 'второе' },
    ])
    await paymentMessagesByThread(payload, [10, 20], { user })
    expect(find).toHaveBeenCalledTimes(1)
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'payment-messages',
        where: { thread: { in: [10, 20] } },
        sort: 'createdAt',
        depth: 0,
        user,
        overrideAccess: false,
      }),
    )
  })

  it('разложить сообщения по ветке — в прежнем порядке (по времени)', async () => {
    const { payload } = makePayload([
      { id: 1, thread: 10, body: 'a' },
      { id: 2, thread: 20, body: 'b' },
      { id: 3, thread: 10, body: 'c' },
    ])
    const byThread = await paymentMessagesByThread(payload, [10, 20], { user })
    expect(byThread.get(10)?.map((m) => m.id)).toEqual([1, 3])
    expect(byThread.get(20)?.map((m) => m.id)).toEqual([2])
    // Ветка без сообщений в карте отсутствует (как и раньше: список был пуст).
    const { payload: empty } = makePayload([])
    expect((await paymentMessagesByThread(empty, [10], { user })).has(10)).toBe(false)
  })

  it('без диалогов запроса нет вовсе', async () => {
    const { payload, find } = makePayload([])
    expect((await paymentMessagesByThread(payload, [], { user })).size).toBe(0)
    expect(find).not.toHaveBeenCalled()
  })

  it('мусорный id диалога в запрос не попадает', async () => {
    const { payload, find } = makePayload([])
    await paymentMessagesByThread(payload, [0, -1, 1.5, Number.NaN, 10], { user })
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { thread: { in: [10] } } }),
    )
  })

  it('потолок на ветку — как был (limit на запрос к одной ветке)', async () => {
    const docs: Doc[] = Array.from({ length: PAYMENT_MESSAGES_PER_THREAD + 5 }, (_, i) => ({
      id: i + 1,
      thread: 10,
      body: `m${i}`,
    }))
    const { payload, find } = makePayload(docs)
    const byThread = await paymentMessagesByThread(payload, [10], { user })
    expect(byThread.get(10)).toHaveLength(PAYMENT_MESSAGES_PER_THREAD)
    // Общий потолок запроса = потолок на ветку × число веток: столько же строк,
    // сколько прежний код мог прочитать по одному запросу на ветку.
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ limit: PAYMENT_MESSAGES_PER_THREAD }),
    )
  })
})
