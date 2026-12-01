import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { deleteRelationsBestEffort, deleteRelationsStrict } from './cleanupRelations'

// Канон «удалить связанные записи по полю связи» (ADR-0011: одна реализация
// правила, читают все). Правило было в семи хуках очистки, и копии разошлись в
// главном — что делать с ошибкой удаления: часть глотала (лог и дальше), часть
// пробрасывала. Теперь режим выбирается ЯВНО, а сама операция — одна.

type AnyArgs = Record<string, unknown>

const mockPayload = (del: ReturnType<typeof vi.fn>) =>
  ({
    delete: del,
    logger: { error: vi.fn(), info: vi.fn() },
  }) as unknown as Payload

describe('cleanupRelations — канон удаления связанных записей', () => {
  it('best-effort: удаляет записи по полю связи, overrideAccess', async () => {
    const del = vi.fn(async (_args: AnyArgs) => ({ docs: [] }))
    const payload = mockPayload(del)

    await deleteRelationsBestEffort(
      payload,
      42,
      [
        { collection: 'notifications', field: 'session' },
        { collection: 'rsvps', field: 'session' },
      ],
      { context: { sessionId: 42 }, errorText: '[cleanup] не удалось очистить связи' },
    )

    expect(del).toHaveBeenCalledTimes(2)
    expect(del.mock.calls[0][0]).toMatchObject({
      collection: 'notifications',
      where: { session: { equals: 42 } },
      overrideAccess: true,
    })
    expect(del.mock.calls[1][0]).toMatchObject({
      collection: 'rsvps',
      where: { session: { equals: 42 } },
      overrideAccess: true,
    })
  })

  it('best-effort: ошибка одной коллекции не прерывает чистку остальных и попадает в лог', async () => {
    const del = vi
      .fn(async (_args: AnyArgs) => ({ docs: [] }))
      .mockRejectedValueOnce(new Error('boom'))
    const payload = mockPayload(del)

    await deleteRelationsBestEffort(
      payload,
      42,
      [
        { collection: 'notifications', field: 'session' },
        { collection: 'rsvps', field: 'session' },
      ],
      { context: { sessionId: 42 }, errorText: '[cleanup] не удалось очистить связи' },
    )

    expect(del).toHaveBeenCalledTimes(2)
    const logged = payload.logger.error as unknown as ReturnType<typeof vi.fn>
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0][0]).toMatchObject({ sessionId: 42, collection: 'notifications' })
    expect(logged.mock.calls[0][1]).toBe('[cleanup] не удалось очистить связи')
  })

  it('строгий режим: ошибка удаления пробрасывается (удаление обязано быть полным)', async () => {
    const del = vi.fn(async (_args: AnyArgs) => {
      throw new Error('db down')
    })
    const payload = mockPayload(del)

    await expect(
      deleteRelationsStrict(payload, 42, [{ collection: 'match-comments', field: 'match' }]),
    ).rejects.toThrow('db down')
    expect(del).toHaveBeenCalledTimes(1)
  })

  it('строгий режим: успешное удаление — тот же вызов, что и в best-effort', async () => {
    const del = vi.fn(async (_args: AnyArgs) => ({ docs: [] }))
    const payload = mockPayload(del)

    await deleteRelationsStrict(payload, 7, [{ collection: 'payment-messages', field: 'thread' }])

    expect(del.mock.calls[0][0]).toMatchObject({
      collection: 'payment-messages',
      where: { thread: { equals: 7 } },
      overrideAccess: true,
    })
  })
})
