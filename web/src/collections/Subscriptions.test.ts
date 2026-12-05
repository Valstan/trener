import { describe, expect, it, vi } from 'vitest'

import { readSubscriptions, Subscriptions } from './Subscriptions'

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

  // Регресс на реальный дефект (промт КАРМАНА #1337): у админа филиала, у которого
  // не осталось ни одного ребёнка (ребёнка перевели в другой филиал), read-скоуп
  // отдавал `false` — и админ переставал видеть ВСЕ абонементы СВОЕГО филиала,
  // включая те, что записал он сам. Причина — расхождение копий одного правила:
  // в ЗАПИСИ ветка «филиал на момент оплаты» оставалась, в ЧТЕНИИ отбрасывалась.
  // Теперь правило одно (lib/subscriptionScope.ts), и оба доступа читают его.
  it('админ филиала без детей видит только платежи, привязанные к его филиалу', async () => {
    const find = vi.fn(async ({ collection }: { collection: string }) =>
      collection === 'groups' ? { docs: [] } : { docs: [] },
    )
    const result = await readSubscriptions({
      req: { user: { id: 4, roles: ['admin'], branch: 3 }, payload: { find } },
    } as never)
    // Чужих записей это не открывает: ветка денорма привязана к СВОЕМУ филиалу.
    expect(result).toEqual({ or: [{ branch: { equals: 3 } }] })
  })

  // Скоупы чтения и записи обязаны совпадать: расхождение — это «записал, но не
  // вижу» (та же коллекция так и говорит в комментарии к createSubscriptions).
  it('read-скоуп и write-скоуп админа филиала совпадают', async () => {
    const find = vi.fn(async ({ collection }: { collection: string }) =>
      collection === 'groups' ? { docs: [{ id: 10 }] } : { docs: [{ id: 20 }] },
    )
    const req = { user: { id: 4, roles: ['admin'], branch: 3 }, payload: { find } }

    const read = await readSubscriptions({ req } as never)
    const createAccess = Subscriptions.access?.create
    if (!createAccess) throw new Error('у коллекции subscriptions нет доступа create')
    const create = await (createAccess as (args: { req: unknown }) => Promise<unknown>)({ req })

    expect(read).toEqual(create)
    expect(read).toEqual({
      or: [{ player: { in: [20] } }, { branch: { equals: 3 } }],
    })
  })
})

// ─── Календарная реальность на пути записи коллекции ──────────────────────────
//
// Реальный дефект: правило «календарная дата существует» (lib/clientInput.ts) на
// пути записи оплаты применялось к ОДНОЙ дате из двух. «Оплачено по» проверялось
// по канону, а «оплачено с» — только порядком дат (paidRangeValid → Date.parse):
// «2026-02-30» (30 февраля) проходило и ТИХО превращалось в 2 марта в журнале
// оплат. Плюс на пути «значение уже в базе» (правка записи в админке Payload,
// REST-PATCH) правила не было вовсе ни у одной из дат.
type ValidateFn = (
  value: unknown,
  options: { siblingData?: { paidFrom?: string | null }; previousValue?: unknown },
) => string | true | Promise<string | true>

const validatorOf = (name: string): ValidateFn => {
  const field = Subscriptions.fields.find((f) => 'name' in f && f.name === name) as
    | { validate?: ValidateFn }
    | undefined
  if (!field?.validate) throw new Error(`у поля ${name} нет validate`)
  return field.validate
}

describe('запись оплаты: календарная реальность обеих дат', () => {
  it('«оплачено с» — несуществующая дата отвергается', () => {
    const validate = validatorOf('paidFrom')
    expect(validate('2026-02-30', { previousValue: '2026-01-01' })).toBe(
      '«Оплачено с» — несуществующая дата',
    )
    expect(validate('2026-02-29', { previousValue: '2026-01-01' })).toBe(
      '«Оплачено с» — несуществующая дата',
    )
  })

  it('«оплачено по» — несуществующая дата отвергается', () => {
    const validate = validatorOf('paidUntil')
    expect(
      validate('2026-02-30', { siblingData: { paidFrom: '2026-01-01' }, previousValue: '2026-01-15' }),
    ).toBe('«Оплачено по» — несуществующая дата')
  })

  it('настоящие даты проходят, порядок дат по-прежнему проверяется', () => {
    const validate = validatorOf('paidUntil')
    expect(
      validate('2026-12-31', { siblingData: { paidFrom: '2026-01-01' }, previousValue: undefined }),
    ).toBe(true)
    // Порядок — отдельное правило («оплачено с» не позже «оплачено по»).
    expect(
      validate('2026-08-01', { siblingData: { paidFrom: '2026-09-01' }, previousValue: undefined }),
    ).toBe('«Оплачено с» не может быть позже «оплачено по»')
  })

  it('НЕИЗМЕНИВШЕЕСЯ значение не судится — запись остаётся правоспособной', () => {
    // Payload проверяет и СОХРАНЁННОЕ значение. Если бы гейт судил и его, запись
    // с нестандартной датой стала бы непробиваемой для ЛЮБОЙ правки (ровно тот
    // случай, о котором сказано в hooks/guardSessionRange.ts).
    expect(validatorOf('paidFrom')('2026-02-30', { previousValue: '2026-02-30' })).toBe(true)
    expect(
      validatorOf('paidUntil')('2026-02-30', {
        siblingData: { paidFrom: null },
        previousValue: '2026-02-30',
      }),
    ).toBe(true)
  })
})
