import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { readByIdOrNull } from './dbRead'

// КАНОН «прочитать запись и не потерять причину сбоя» (ADR-0011).
//
// Проверяем РОВНО то, в чём была беда: у чтения записи разные исходы — «записи нет»
// (штатный) и «база упала» (исключение) — должны различаться.
//
// До правки чтение выглядело как `findByID(...).catch(() => null)`: оба исхода
// возвращали null, а причина сбоя исчезала. Теперь «записи нет» — тихий null, а
// сбой базы — null + причина в журнале. ВНЕШНЕЕ ПОВЕДЕНИЕ ТО ЖЕ (null в обоих
// случаях) — различается только то, что видно в журнале.

type Mock = {
  payload: Payload
  findByID: ReturnType<typeof vi.fn>
  error: ReturnType<typeof vi.fn>
}

/** Мок payload: findByID отдаёт документ, null (записи нет) или падает (сбой базы). */
const mockPayload = (result: unknown | 'error'): Mock => {
  const error = vi.fn()
  const findByID = vi.fn(async () => {
    if (result === 'error') throw new Error('база недоступна')
    return result
  })
  const payload = {
    findByID,
    logger: { error },
  } as unknown as Payload
  return { payload, findByID, error }
}

const OPTS = { context: { id: 7 }, errorText: '[test] запись не прочитана' }

describe('readByIdOrNull — канон чтения записи', () => {
  it('запись есть — возвращаем документ, в журнале пусто', async () => {
    const { payload, error } = mockPayload({ id: 7, name: 'Иван' })

    const doc = await readByIdOrNull<{ id: number; name: string }>(payload, { collection: 'players', id: 7 }, OPTS)

    expect(doc).toEqual({ id: 7, name: 'Иван' })
    expect(error).not.toHaveBeenCalled()
  })

  it('«записи нет» — null и БЕЗ записи в журнал (штатный исход, не сбой)', async () => {
    // findByID с disableErrors отдаёт null, а не бросает NotFound: «нет записи» —
    // обычный ответ, а не поломка.
    const { payload, error } = mockPayload(null)

    const doc = await readByIdOrNull(payload, { collection: 'players', id: 7 }, OPTS)

    expect(doc).toBeNull()
    expect(error).not.toHaveBeenCalled()
  })

  it('СБОЙ БАЗЫ — тоже null, но причина ПОПАДАЕТ В ЖУРНАЛ (главное отличие)', async () => {
    const { payload, error } = mockPayload('error')

    const doc = await readByIdOrNull(payload, { collection: 'players', id: 7 }, OPTS)

    // Значение — то же, что и раньше (null): поведение вызывающих не меняется.
    expect(doc).toBeNull()
    // Но причина больше не теряется.
    expect(error).toHaveBeenCalledTimes(1)
    const [data, text] = error.mock.calls[0] as [{ err: Error }, string]
    expect(data.err).toBeInstanceOf(Error)
    expect((data.err as Error).message).toBe('база недоступна')
    expect(text).toBe(OPTS.errorText)
    expect(data).toMatchObject({ id: 7 })
  })

  it('чтение служебное (overrideAccess) и с disableErrors — «нет записи» не исключение', async () => {
    const { payload, findByID } = mockPayload({ id: 7 })

    await readByIdOrNull(payload, { collection: 'groups', id: 7 }, OPTS)

    expect(findByID).toHaveBeenCalledWith({
      collection: 'groups',
      id: 7,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
  })

  it('глубина раскрытия связей — по требованию места', async () => {
    const { payload, findByID } = mockPayload({ id: 7 })

    await readByIdOrNull(payload, { collection: 'players', id: 7, depth: 1 }, OPTS)

    expect(findByID).toHaveBeenCalledWith(expect.objectContaining({ depth: 1 }))
  })
})
