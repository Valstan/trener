import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { branchChildrenIds, branchChildrenWhere } from './branchChildren'

// Канон «дети филиала» (ADR-0011: правило — в одном месте).
//
// Правило было написано в пяти местах (access «players» для админа и тренера,
// read/create «subscriptions», маршрут записи оплаты, экран «Оплата» с контекстом
// филиала) — и копии разошлись. Самое дорогое расхождение: безгрупповые дети
// филиала были в скоупе ЗАПИСИ оплаты, но не в скоупе ЧТЕНИЯ — админ записывал
// оплату и не видел её.

describe('branchChildrenWhere — дети филиала', () => {
  it('дети групп филиала ИЛИ безгрупповые дети филиала', () => {
    expect(branchChildrenWhere([3], [10, 11])).toEqual({
      or: [
        { group: { in: [10, 11] } },
        { and: [{ branch: { in: [3] } }, { group: { exists: false } }] },
      ],
    })
  })

  it('без групп в скоупе остаются безгрупповые дети (пустой список — не «никого»)', () => {
    expect(branchChildrenWhere([3], [])).toEqual({
      or: [{ and: [{ branch: { in: [3] } }, { group: { exists: false } }] }],
    })
  })

  it('несколько филиалов (тренер: филиалы его групп) — один Where, без копий', () => {
    expect(branchChildrenWhere([3, 4], [10])).toEqual({
      or: [
        { group: { in: [10] } },
        { and: [{ branch: { in: [3, 4] } }, { group: { exists: false } }] },
      ],
    })
  })
})

describe('branchChildrenIds — id детей филиала', () => {
  it('читает детей одним служебным запросом по Where канона', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [{ id: 20 }, { id: 21 }] })
    const payload = { find } as unknown as Payload

    const ids = await branchChildrenIds(payload, [3], [10])

    expect(ids).toEqual([20, 21])
    expect(find).toHaveBeenCalledTimes(1)
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'players',
        where: branchChildrenWhere([3], [10]),
        depth: 0,
        limit: 10000,
        pagination: false,
        overrideAccess: true,
      }),
    )
  })
})
