import { describe, expect, it, vi } from 'vitest'

import { childBranchId, parentBranchIds } from './paymentBranch'

// Бэклог п.16: страница parent/payment-chat и маршрут payment-chat/message считали
// филиал платёжного диалога по РАЗНЫМ правилам — «филиал группы ?? филиал ребёнка»
// и «только филиал группы». У ребёнка без группы (группу ещё не распределили)
// страница показывала ветку и форму отправки, а отправка уходила в 403. Теперь оба
// берут филиал из одного резолва.

describe('childBranchId — филиал ребёнка', () => {
  it('филиал группы приоритетнее собственного филиала ребёнка', () => {
    expect(childBranchId({ group: { id: 5, branch: 3 }, branch: 9 })).toBe(3)
  })

  it('у группы нет филиала — берётся собственный филиал ребёнка', () => {
    expect(childBranchId({ group: { id: 5, branch: null }, branch: 9 })).toBe(9)
  })

  it('у ребёнка нет группы — берётся собственный филиал', () => {
    expect(childBranchId({ group: null, branch: 9 })).toBe(9)
  })

  it('филиала нет нигде — null (диалог не положен)', () => {
    expect(childBranchId({ group: null, branch: null })).toBeNull()
  })

  it('связь приходит числом (depth:0) — филиал ребёнка', () => {
    expect(childBranchId({ group: 5, branch: 9 })).toBe(9)
  })
})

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
