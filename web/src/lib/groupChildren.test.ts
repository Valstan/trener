import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { groupChildren, parentIdsOfGroups } from './groupChildren'

// Канон «дети групп и их контакты» (ADR-0011: правило — в одном месте).
//
// Правило было написано в девяти местах (фан-ауты, адресаты чата, сводка явки,
// скоуп абонементов, cron-напоминания, демо-сид, авторы голов, импорт CSV). Копии
// расходились формой условия (equals против in), лимитами и разбором связей.

const docs = [
  { id: 1, name: 'Иванов Пётр', group: 5, parent: 7, account: null },
  { id: 2, name: 'Петров Иван', group: { id: 5 }, parent: null, account: 9 },
]

const payloadMock = () => {
  const find = vi.fn().mockResolvedValue({ docs })
  return { payload: { find } as unknown as Payload, find }
}

describe('groupChildren — дети групп и их контакты', () => {
  it('читает детей групп и разбирает их связи', async () => {
    const { payload, find } = payloadMock()

    const children = await groupChildren(payload, [5], { limit: 1000 })

    expect(children).toEqual([
      { id: 1, name: 'Иванов Пётр', groupId: 5, parentId: 7, accountId: null },
      { id: 2, name: 'Петров Иван', groupId: 5, parentId: null, accountId: 9 },
    ])
    // Условие и режим чтения — как в прежних копиях: служебное чтение (G90),
    // плоские связи (depth: 0), без пагинации.
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'players',
        where: { group: { in: [5] } },
        depth: 0,
        limit: 1000,
        pagination: false,
        overrideAccess: true,
      }),
    )
  })

  it('без групп запрос не делается вовсе', async () => {
    const { payload, find } = payloadMock()

    await expect(groupChildren(payload, [])).resolves.toEqual([])
    expect(find).not.toHaveBeenCalled()
  })

  it('лимит не задан — без ограничения (сводка явки считает по всем детям)', async () => {
    const { payload, find } = payloadMock()

    await groupChildren(payload, [5])

    const arg = find.mock.calls[0][0] as { limit?: number }
    expect(arg.limit).toBeUndefined()
  })
})

describe('parentIdsOfGroups — адресаты среди родителей', () => {
  it('родитель без привязки в адресаты не попадает, дубли схлопываются', () => {
    const parents = parentIdsOfGroups([
      { id: 1, name: 'А', groupId: 5, parentId: 7, accountId: null },
      { id: 2, name: 'Б', groupId: 5, parentId: 7, accountId: null },
      { id: 3, name: 'В', groupId: 5, parentId: null, accountId: 9 },
    ])

    expect(parents).toEqual([7])
  })

  it('пустой список — пустые адресаты', () => {
    expect(parentIdsOfGroups([])).toEqual([])
  })
})
