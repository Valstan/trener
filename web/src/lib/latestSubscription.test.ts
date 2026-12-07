import { describe, expect, it } from 'vitest'

import { latestSubscriptionsByPlayer } from './latestSubscription'

// Канон «актуальная запись абонемента» (промт КАРМАНА #1444). Правило было
// написано в четырёх экранах оплат — и нигде не было записано явно: «актуальная»
// получалась из сортировки списка по убыванию «оплачено по». Тесты фиксируют САМ
// смысл правила, чтобы его нельзя было вывести из порядка строк.
type Sub = { id: number; player: number | string; paidUntil: string | null }

const sub = (id: number, player: number | string, paidUntil: string | null): Sub => ({
  id,
  player,
  paidUntil,
})

describe('latestSubscriptionsByPlayer', () => {
  it('по ребёнку берётся запись с максимальным «оплачено по»', () => {
    const list = [
      sub(1, 10, '2026-01-31'),
      sub(2, 10, '2026-12-31'),
      sub(3, 10, '2026-06-30'),
    ]

    const latest = latestSubscriptionsByPlayer(list)

    expect(latest.get(10)?.id).toBe(2)
  })

  it('порядок списка не влияет на выбор (правило — дата, а не позиция)', () => {
    const list = [
      sub(1, 10, '2026-01-31'),
      sub(2, 10, '2026-12-31'),
      sub(3, 10, '2026-06-30'),
    ]

    const latest = latestSubscriptionsByPlayer([...list].reverse())

    expect(latest.get(10)?.id).toBe(2)
  })

  it('при равных датах побеждает та запись, что раньше в списке (как было)', () => {
    const list = [sub(1, 10, '2026-12-31'), sub(2, 10, '2026-12-31')]

    expect(latestSubscriptionsByPlayer(list).get(10)?.id).toBe(1)
  })

  it('детей несколько — у каждого своя актуальная запись', () => {
    const list = [sub(1, 10, '2026-03-31'), sub(2, 11, '2026-02-28'), sub(3, 10, '2026-04-30')]

    const latest = latestSubscriptionsByPlayer(list)

    expect(latest.get(10)?.id).toBe(3)
    expect(latest.get(11)?.id).toBe(2)
  })

  it('ребёнок без абонементов в карте не значит (его нет и в списке)', () => {
    const latest = latestSubscriptionsByPlayer([sub(1, 10, '2026-03-31')])

    expect(latest.has(11)).toBe(false)
    expect(latest.size).toBe(1)
  })

  it('пустой список — пустая карта', () => {
    expect(latestSubscriptionsByPlayer([]).size).toBe(0)
  })

  it('связь-строка читается как id ребёнка (тот же контракт, что у relId)', () => {
    const latest = latestSubscriptionsByPlayer([sub(1, '10', '2026-03-31')])

    expect(latest.get(10)?.id).toBe(1)
  })

  it('запись без читаемой связи в карту не попадает (нечего показывать)', () => {
    const latest = latestSubscriptionsByPlayer([sub(1, null as unknown as number, '2026-03-31')])

    expect(latest.size).toBe(0)
  })
})
