import { describe, expect, it, vi } from 'vitest'

import { branchSubscriptionScope, branchSubscriptionWhere } from './subscriptionScope'

// Канон «какие абонементы видит админ филиала» (web/src/lib/subscriptionScope.ts).
//
// Правило — ДВА набора записей: дети ЕГО филиала (канон «дети филиала»,
// lib/branchChildren.ts) ИЛИ денорм «филиал на момент оплаты»
// (`subscriptions.branch`): платёж, записанный его филиалом, остаётся его даже
// после перевода ребёнка в другую группу/филиал.

describe('branchSubscriptionWhere — форма скоупа', () => {
  it('дети филиала ИЛИ платежи его филиала', () => {
    expect(branchSubscriptionWhere(3, [20, 21])).toEqual({
      or: [{ player: { in: [20, 21] } }, { branch: { equals: 3 } }],
    })
  })

  it('у филиала без детей остаётся ветка «филиал на момент оплаты»', () => {
    // Именно этот край терялся: админ филиала, у которого не осталось ни одного
    // ребёнка (ребёнка перевели в другой филиал), переставал видеть абонементы
    // СВОЕГО филиала — включая те, что записал он сам.
    expect(branchSubscriptionWhere(3, [])).toEqual({
      or: [{ branch: { equals: 3 } }],
    })
  })

  it('чужие филиалы в скоуп не попадают', () => {
    const where = branchSubscriptionWhere(3, [20])
    expect(where).toEqual({ or: [{ player: { in: [20] } }, { branch: { equals: 3 } }] })
    // Ветка денорма привязана к СВОЕМУ филиалу — литерал только один.
    expect(JSON.stringify(where)).not.toContain('"equals":7')
  })
})

describe('branchSubscriptionScope — сборка скоупа по базе', () => {
  const fakePayload = (children: { id: number }[]) =>
    vi.fn(async ({ collection }: { collection: string }) =>
      collection === 'groups' ? { docs: [{ id: 10 }] } : { docs: children },
    )

  it('берёт группы филиала по канону и детей — по канону «дети филиала»', async () => {
    const find = fakePayload([{ id: 20 }, { id: 21 }])
    const where = await branchSubscriptionScope(
      { payload: { find } as never },
      3,
    )

    // Группы филиала — канон «группы филиала(ов)» (access/roles.ts).
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'groups', where: { branch: { equals: 3 } } }),
    )
    // Дети филиала — канон «дети филиала» (lib/branchChildren.ts): группы филиала
    // ИЛИ безгрупповые дети филиала.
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
    expect(where).toEqual({
      or: [{ player: { in: [20, 21] } }, { branch: { equals: 3 } }],
    })
  })

  it('у филиала без детей скоуп не «закрывается наглухо»', async () => {
    const find = fakePayload([])
    const where = await branchSubscriptionScope({ payload: { find } as never }, 3)
    expect(where).toEqual({ or: [{ branch: { equals: 3 } }] })
  })
})
