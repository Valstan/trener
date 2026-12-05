import { describe, expect, it, vi } from 'vitest'

import { childAccountWhere, childOwnRecord, ownChildren, ownChildrenWhere } from './ownChildren'

// Канон «чьи это дети» (ADR-0011). Тест фиксирует ПОВЕДЕНИЕ, которое было в десяти
// копиях (по одной на каждом потребителе), чтобы перевод на канон ничего не изменил.
//
// Копии расходились по ЛИМИТУ (1 / 100 / 1000 / без лимита) и по флагу `pagination`
// (три копии оставили его по умолчанию — лишний COUNT-запрос на каждом вызове).
// Канон не навязывает единый предел: лимит задаёт вызывающий. Этот тест фиксирует и
// форму условия, и режим служебного чтения.

const makePayload = (docs: unknown[] = []) => {
  const find = vi.fn(async () => ({ docs }))
  return { find } as never
}

describe('ownChildrenWhere — условие «дети родителя»', () => {
  it('тот же Where, что был в копиях', () => {
    expect(ownChildrenWhere(42)).toEqual({ parent: { equals: 42 } })
    expect(ownChildrenWhere('42')).toEqual({ parent: { equals: '42' } })
  })
})

describe('childAccountWhere — условие «своя запись ребёнка»', () => {
  it('тот же Where, что был в копиях', () => {
    expect(childAccountWhere(7)).toEqual({ account: { equals: 7 } })
  })

  it('это ДРУГОЕ поле, чем у родителя (перепутать их — отдать чужого ребёнка)', () => {
    expect(childAccountWhere(7)).not.toEqual(ownChildrenWhere(7))
  })
})

describe('ownChildren — дети родителя', () => {
  it('служебное чтение (G90), без пагинации, лимит — от вызывающего', async () => {
    const find = vi.fn(async () => ({ docs: [{ id: 1 }, { id: 2 }] }))
    const payload = { find } as never
    const children = await ownChildren(payload, 42, { limit: 100 })
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'players',
        where: { parent: { equals: 42 } },
        depth: 0,
        limit: 100,
        pagination: false,
        overrideAccess: true,
      }),
    )
    expect(children).toEqual([{ id: 1 }, { id: 2 }])
  })

  it('глубина раскрытия — от вызывающего (филиал группы нужен на depth 1)', async () => {
    const find = vi.fn(async () => ({ docs: [] }))
    await ownChildren({ find } as never, 42, { depth: 1, limit: 100 })
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ depth: 1 }))
  })

  it('детей нет — пустой список (не ошибка)', async () => {
    const find = vi.fn(async () => ({ docs: [] }))
    await expect(ownChildren({ find } as never, 42)).resolves.toEqual([])
  })
})

describe('childOwnRecord — своя запись ребёнка', () => {
  it('читает по аккаунту ребёнка, одна строка', async () => {
    const find = vi.fn(async () => ({ docs: [{ id: 9, group: 4 }] }))
    const own = await childOwnRecord({ find } as never, 7)
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'players',
        where: { account: { equals: 7 } },
        limit: 1,
        pagination: false,
        overrideAccess: true,
      }),
    )
    expect(own).toEqual({ id: 9, group: 4 })
  })

  it('у ребёнка нет своей записи — null (не исключение)', async () => {
    const find = vi.fn(async () => ({ docs: [] }))
    await expect(childOwnRecord({ find } as never, 7)).resolves.toBeNull()
  })
})
