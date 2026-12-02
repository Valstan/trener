import { describe, expect, it, vi } from 'vitest'

import { parentBranchIds } from './paymentBranch'

// Бэклог п.16: страница parent/payment-chat и маршрут payment-chat/message считали
// филиал платёжного диалога по РАЗНЫМ правилам — «филиал группы ?? филиал ребёнка»
// и «только филиал группы». У ребёнка без группы (группу ещё не распределили)
// страница показывала ветку и форму отправки, а отправка уходила в 403. Теперь оба
// берут филиал из одного резолва.
//
// Само правило «филиал ребёнка» живёт в каноне (lib/playerBranch.ts) — его проверки
// в playerBranch.test.ts.

describe('parentBranchIds — филиалы родителя', () => {
  it('собирает филиалы всех детей без повторов', async () => {
    const find = vi.fn(async () => ({
      docs: [
        { group: { id: 1, branch: 3 } },
        { group: { id: 2, branch: 3 } },
        { group: null, branch: 4 },
        { group: null, branch: null },
      ],
    }))
    const branches = await parentBranchIds({ find } as never, 42)
    expect(branches).toEqual([3, 4])
  })

  it('детей нет — пустой список (не ошибка)', async () => {
    const find = vi.fn(async () => ({ docs: [] }))
    await expect(parentBranchIds({ find } as never, 42)).resolves.toEqual([])
  })
})
