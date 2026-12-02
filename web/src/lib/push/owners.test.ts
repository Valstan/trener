import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { demoFlagOfUser, networkOwners, sameNature } from './owners'

// Канон «кому шлём пуш о событии, касающемся всей сети» (промт КАРМАНА #537).
//
// Правило демо-изоляции адресатов: демо-событие → только демо-персонал, живое
// → только живой. Набор владельцев сети ГЛОБАЛЬНЫЙ, поэтому фильтр по адресату
// (sendPushToUser режет только демо-АДРЕСАТА) живого владельца не спасает:
// отбирать надо у источника.

describe('sameNature — природа адресата совпадает с природой источника', () => {
  it('демо-источник → только демо-адресат', () => {
    expect(sameNature(true, true)).toBe(true)
    expect(sameNature(false, true)).toBe(false)
  })

  it('живой источник → только живой адресат', () => {
    expect(sameNature(false, false)).toBe(true)
    expect(sameNature(true, false)).toBe(false)
  })

  it('null в users.demo считаем живым — ровно как isDemo() в access/roles.ts', () => {
    expect(sameNature(null, false)).toBe(true)
    expect(sameNature(undefined, false)).toBe(true)
    expect(sameNature(null, true)).toBe(false)
  })
})

describe('networkOwners — владельцы сети для пуша о событии сети', () => {
  const mockPayload = (docs: { id: number; demo?: boolean | null }[]): Payload =>
    ({
      find: vi.fn().mockResolvedValue({ docs }),
    }) as unknown as Payload

  it('живое событие → живые владельцы, демо-владелец отброшен', async () => {
    const payload = mockPayload([
      { id: 1, demo: false },
      { id: 2, demo: true },
    ])

    const owners = await networkOwners(payload, false)

    expect(owners).toEqual([1])
  })

  it('демо-событие → демо-владельцы, ЖИВОЙ владелец отброшен', async () => {
    // Ровно тот случай, который течёт в живую сеть: публичный посетитель витрины
    // (демо-родитель) отзывает согласие — и будит живого владельца.
    const payload = mockPayload([
      { id: 1, demo: false },
      { id: 2, demo: true },
    ])

    const owners = await networkOwners(payload, true)

    expect(owners).toEqual([2])
  })

  it('null в users.demo — живой владелец (для живого события он в списке)', async () => {
    const payload = mockPayload([
      { id: 1, demo: null },
      { id: 2, demo: true },
    ])

    expect(await networkOwners(payload, false)).toEqual([1])
    expect(await networkOwners(payload, true)).toEqual([2])
  })

  it('владельцев нет — пустой список, без исключений', async () => {
    expect(await networkOwners(mockPayload([]), false)).toEqual([])
  })

  it('служебное чтение — overrideAccess (G90), ровно один запрос', async () => {
    const payload = mockPayload([{ id: 1, demo: false }])

    await networkOwners(payload, false)

    const find = payload.find as unknown as ReturnType<typeof vi.fn>
    expect(find).toHaveBeenCalledTimes(1)
    expect(find.mock.calls[0][0]).toMatchObject({
      collection: 'users',
      where: { roles: { in: ['owner'] } },
      overrideAccess: true,
    })
  })
})

// Канон «природа пользователя по его id». Правило было написано в двух фан-аутах
// (fanOutPaymentMessage, fanOutRegistration) — копии читали пользователя одинаково,
// но правило надо было искать в двух файлах.
describe('demoFlagOfUser', () => {
  const mockPayload = (docs: { id: number; demo?: boolean | null }[]): Payload =>
    ({
      findByID: vi.fn(async ({ id }: { id: number }) => {
        const found = docs.find((d) => d.id === id)
        if (!found) throw new Error('NotFound')
        return found
      }),
      // Logger нужен, потому что чтение идёт через канон (lib/dbRead.ts): сбой базы —
      // это null + причина в журнале.
      logger: { error: vi.fn() },
    }) as unknown as Payload

  it('демо-пользователь — признак demo', async () => {
    expect(await demoFlagOfUser(mockPayload([{ id: 1, demo: true }]), 1)).toBe(true)
  })

  it('живой пользователь — признак не demo', async () => {
    expect(await demoFlagOfUser(mockPayload([{ id: 1, demo: false }]), 1)).toBe(false)
  })

  it('null в users.demo — живой (ровно как isDemo в access/roles.ts)', async () => {
    expect(await demoFlagOfUser(mockPayload([{ id: 1, demo: null }]), 1)).toBe(false)
  })

  it('пользователя нет — живой, запрос не делаем (откат при сбое чтения сохранён)', async () => {
    const payload = mockPayload([])
    expect(await demoFlagOfUser(payload, 42)).toBe(false)
    expect(payload.findByID).toHaveBeenCalledTimes(1)
  })

  it('id не задан — живой, без запроса', async () => {
    const payload = mockPayload([{ id: 1, demo: true }])
    expect(await demoFlagOfUser(payload, null)).toBe(false)
    expect(await demoFlagOfUser(payload, undefined)).toBe(false)
    expect(payload.findByID).not.toHaveBeenCalled()
  })

  it('служебное чтение — overrideAccess (G90), depth 0', async () => {
    const payload = mockPayload([{ id: 1, demo: true }])

    await demoFlagOfUser(payload, 1)

    expect(payload.findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'users',
        id: 1,
        depth: 0,
        overrideAccess: true,
      }),
    )
  })
})
