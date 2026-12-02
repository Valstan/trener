import { describe, expect, it, vi } from 'vitest'

import { readSubscriptions } from './Subscriptions'

const callRead = async (user: Record<string, unknown> | null, docs: { id: number }[] = []) => {
  const find = vi.fn().mockResolvedValue({ docs })
  const result = await readSubscriptions({ req: { user, payload: { find } } } as never)
  return { result, find }
}

describe('readSubscriptions', () => {
  it('владелец видит все абонементы', async () => {
    const { result } = await callRead({ id: 1, roles: ['owner'] })
    expect(result).toBe(true)
  })

  it('тренер не видит оплату даже своих групп', async () => {
    const { result, find } = await callRead({ id: 2, roles: ['coach'] }, [{ id: 10 }])
    expect(result).toBe(false)
    expect(find).not.toHaveBeenCalled()
  })

  it('родитель видит абонементы только своих детей', async () => {
    const { result, find } = await callRead({ id: 3, roles: ['parent'] }, [{ id: 10 }, { id: 11 }])
    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'players',
      where: { parent: { equals: 3 } },
      overrideAccess: true,
    }))
    expect(result).toEqual({ player: { in: [10, 11] } })
  })

  // Регресс на реальный дефект: админ филиала ЗАПИСЫВАЛ оплату безгрупповому
  // ребёнку своего филиала (маршрут /coach/payment и хук stampSubscription это
  // разрешают), а read-скоуп был УЖЕ скоупа записи — дети филиала без группы в
  // него не попадали. Итог: запись есть, а на экране «Оплата» ребёнок показывался
  // как «оплата не отмечена», и платёж не попадал в «Собрано за месяц».
  it('админ филиала видит абонементы детей своего филиала — включая безгрупповых', async () => {
    const find = vi.fn(async ({ collection }: { collection: string }) =>
      collection === 'groups' ? { docs: [{ id: 10 }] } : { docs: [{ id: 20 }, { id: 21 }] },
    )
    const result = await readSubscriptions({
      req: { user: { id: 4, roles: ['admin'], branch: 3 }, payload: { find } },
    } as never)

    // Дети филиала (группа 10 + безгрупповые) — по канону «дети филиала».
    // Вторая ветка — денорм «филиал на момент оплаты»: платёж своего филиала
    // остаётся виден своему филиалу, даже если ребёнка перевели в другую группу.
    expect(result).toEqual({
      or: [{ player: { in: [20, 21] } }, { branch: { equals: 3 } }],
    })
    // Правило читается из канона, а не пишется здесь своей копией.
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'players',
        where: {
          or: [
            { group: { in: [10] } },
            { and: [{ branch: { in: [3] } }, { group: { exists: false } }] },
          ],
        },
      }),
    )
  })

  it('админ филиала без детей не видит ничего', async () => {
    const find = vi.fn(async ({ collection }: { collection: string }) =>
      collection === 'groups' ? { docs: [] } : { docs: [] },
    )
    const result = await readSubscriptions({
      req: { user: { id: 4, roles: ['admin'], branch: 3 }, payload: { find } },
    } as never)
    expect(result).toBe(false)
  })
})
