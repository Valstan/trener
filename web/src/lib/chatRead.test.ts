import { describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { markTopicRead, readMomentsByTopic } from './chatRead'

// Отметка прочтения чата: пара (участник × тема) должна иметь ОДИН момент.
//
// Гонка (исправлено): upsert «найди-и-создай» без уникального индекса на пару.
// Две одновременные отметки (/chat/read при открытии темы и /chat/message при
// отправке реплики — или две вкладки) обе не находят запись и обе создают свою.
// Дальше строки пары расходились: обновлялась только первая найденная, вторая
// хранила старый момент, а список тем считал «новое» по последней строке —
// индикатор залипал навсегда. Тесты держат обе стороны: запись (все строки пары
// получают один момент) и чтение (момент темы = максимум по строкам).

type FakeDoc = { id: number; lastReadAt?: string | null; topic?: number }

const fakePayload = (docs: FakeDoc[]) => {
  const find = vi.fn(async (_args: Record<string, unknown>) => ({ docs }))
  const update = vi.fn(async (_args: Record<string, unknown>) => ({ docs: [] }))
  const create = vi.fn(async (_args: Record<string, unknown>) => ({ id: 99 }))
  return {
    payload: { find, update, create } as unknown as Payload,
    find,
    update,
    create,
  }
}

describe('markTopicRead — момент у пары (участник × тема) один', () => {
  it('отметки ещё нет — создаём запись', async () => {
    const { payload, update, create } = fakePayload([])

    await markTopicRead(payload, 5, 7)

    expect(update).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledTimes(1)
    const data = (create.mock.calls[0][0] as { data: Record<string, unknown> }).data
    expect(data.user).toBe(5)
    expect(data.topic).toBe(7)
    expect(typeof data.lastReadAt).toBe('string')
  })

  it('запись есть — двигаем её, новую не создаём', async () => {
    const { payload, update, create } = fakePayload([{ id: 3, lastReadAt: '2026-12-01T10:00:00.000Z' }])

    await markTopicRead(payload, 5, 7)

    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
    const args = update.mock.calls[0][0] as { id: number; collection: string; overrideAccess: boolean }
    expect(args.id).toBe(3)
    expect(args.collection).toBe('chat-reads')
    expect(args.overrideAccess).toBe(true)
  })

  it('строк пары две (гонка) — обе получают ОДИН момент, новая не создаётся', async () => {
    const { payload, update, create } = fakePayload([
      { id: 3, lastReadAt: '2026-12-01T10:00:00.000Z' },
      { id: 4, lastReadAt: '2026-12-01T11:00:00.000Z' },
    ])

    await markTopicRead(payload, 5, 7)

    expect(create).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(2)
    const ids = update.mock.calls.map((c) => (c[0] as { id: number }).id)
    expect(ids).toEqual([3, 4])
    const moments = update.mock.calls.map((c) => (c[0] as { data: { lastReadAt: string } }).data.lastReadAt)
    expect(new Set(moments).size).toBe(1) // один момент на пару, а не по своей у каждой строки
  })

  it('поиск идёт по паре (участник × тема)', async () => {
    const { payload, find } = fakePayload([])

    await markTopicRead(payload, 5, 7)

    const args = find.mock.calls[0][0] as { collection: string; where: unknown; overrideAccess: boolean }
    expect(args.collection).toBe('chat-reads')
    expect(args.where).toEqual({ and: [{ user: { equals: 5 } }, { topic: { equals: 7 } }] })
    expect(args.overrideAccess).toBe(true)
  })
})

describe('readMomentsByTopic — момент темы = максимум по её строкам', () => {
  it('одна строка — её момент', () => {
    const map = readMomentsByTopic([{ topic: 7, lastReadAt: '2026-12-01T10:00:00.000Z' }])
    expect(map.get(7)).toBe(Date.parse('2026-12-01T10:00:00.000Z'))
  })

  it('две строки темы — берётся свежая, а не «последняя в массиве»', () => {
    const map = readMomentsByTopic([
      { topic: 7, lastReadAt: '2026-12-01T11:00:00.000Z' },
      { topic: 7, lastReadAt: '2026-12-01T10:00:00.000Z' },
    ])
    expect(map.get(7)).toBe(Date.parse('2026-12-01T11:00:00.000Z'))
  })

  it('темы без отметки в карте нет — значит «не прочитано» (0)', () => {
    const map = readMomentsByTopic([{ topic: 8, lastReadAt: '2026-12-01T10:00:00.000Z' }])
    expect(map.get(7)).toBeUndefined()
    expect(map.get(7) ?? 0).toBe(0)
  })

  it('битая дата и пустая тема не считаются прочтением', () => {
    const map = readMomentsByTopic([
      { topic: 7, lastReadAt: 'не дата' },
      { topic: null, lastReadAt: '2026-12-01T10:00:00.000Z' },
    ])
    expect(map.get(7)).toBeUndefined()
    expect(map.size).toBe(0)
  })
})
