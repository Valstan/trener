import { describe, expect, it } from 'vitest'

import { canMoveAcrossBranch, canTargetGroup } from './playerGroupMove'

// КАНОН «перевод ребёнка в группу» (ADR-0011): две границы — право вести ЦЕЛЬ и
// граница филиала — в одном месте, читают их маршрут и гейт.
//
// Регресс, который закрывает этот канон (промт КАРМАНА #1143): филиал ребёнка
// берётся ПО КАНОНУ (lib/playerBranch.ts) — филиал ЕГО ГРУППЫ, иначе собственный
// филиал ребёнка. Раньше маршрут брал СОБСТВЕННОЕ поле `players.branch`, а оно у
// ребёнка в группе пусто (нужно только безгрупповым) ⇒ сравнение с филиалом целевой
// группы было истинно всегда ⇒ 403 на собственную группу у тренера и админа.

describe('canTargetGroup — право вести целевую группу', () => {
  it('живой владелец сети — любая группа', () => {
    expect(
      canTargetGroup({
        fullOwner: true,
        adminBranchId: null,
        coachOwnTargetGroup: false,
        targetBranchId: 99,
      }),
    ).toBe(true)
  })

  it('админ филиала — группа своего филиала', () => {
    expect(
      canTargetGroup({
        fullOwner: false,
        adminBranchId: 10,
        coachOwnTargetGroup: false,
        targetBranchId: 10,
      }),
    ).toBe(true)
  })

  it('админ филиала — группа чужого филиала не ведёт', () => {
    expect(
      canTargetGroup({
        fullOwner: false,
        adminBranchId: 10,
        coachOwnTargetGroup: false,
        targetBranchId: 20,
      }),
    ).toBe(false)
  })

  it('тренер — только своя группа', () => {
    expect(
      canTargetGroup({
        fullOwner: false,
        adminBranchId: null,
        coachOwnTargetGroup: true,
        targetBranchId: 20,
      }),
    ).toBe(true)
    expect(
      canTargetGroup({
        fullOwner: false,
        adminBranchId: null,
        coachOwnTargetGroup: false,
        targetBranchId: 20,
      }),
    ).toBe(false)
  })

  it('родитель/ребёнок — ни одну группу не ведёт', () => {
    expect(
      canTargetGroup({
        fullOwner: false,
        adminBranchId: null,
        coachOwnTargetGroup: false,
        targetBranchId: 10,
      }),
    ).toBe(false)
  })
})

describe('canMoveAcrossBranch — граница филиала при переносе', () => {
  it('владелец сети — без ограничения', () => {
    expect(
      canMoveAcrossBranch({ fullOwner: true, targetBranchId: 20, playerBranchId: 10 }),
    ).toBe(true)
  })

  it('свой филиал — перенос внутри филиала разрешён', () => {
    expect(
      canMoveAcrossBranch({ fullOwner: false, targetBranchId: 10, playerBranchId: 10 }),
    ).toBe(true)
  })

  it('чужой филиал — кросс-филиальный перенос закрыт (#057, вектор b)', () => {
    expect(
      canMoveAcrossBranch({ fullOwner: false, targetBranchId: 20, playerBranchId: 10 }),
    ).toBe(false)
  })

  it('филиал ребёнка неизвестен — перенос не проходит вслепую', () => {
    expect(
      canMoveAcrossBranch({ fullOwner: false, targetBranchId: 10, playerBranchId: null }),
    ).toBe(false)
  })

  it('РЕГРЕСС: филиал ребёнка известен от ГРУППЫ — перенос в свою группу разрешён', () => {
    // Ребёнок в группе филиала 10; СОБСТВЕННОЕ поле players.branch пусто. По канону
    // филиал ребёнка = 10 (от группы) ⇒ перенос в группу того же филиала — можно.
    // По «собственному полю» было null ⇒ 403 (тренер и админ не могли перевести
    // ребёнка в группу вообще).
    expect(
      canMoveAcrossBranch({ fullOwner: false, targetBranchId: 10, playerBranchId: 10 }),
    ).toBe(true)
  })
})
