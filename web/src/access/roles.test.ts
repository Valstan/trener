import { describe, it, expect } from 'vitest'

import {
  adminBranchId,
  childGroupIds,
  hasRole,
  isAdmin,
  isChild,
  isCoach,
  isDemo,
  isFullOwner,
  isParent,
  isStaffRole,
  ownerField,
} from './roles'

// Ролевой гейт #015 — security-critical: на нём держится write-authz и edit-gate.
// Тесты фиксируют поведение на «грязных» входах (null/undefined/не-массив roles),
// чтобы случайное ослабление (напр. трактовать отсутствие roles как доступ) падало.

describe('hasRole', () => {
  it('true, когда у пользователя есть одна из запрошенных ролей', () => {
    expect(hasRole({ roles: ['coach'] }, 'admin', 'coach')).toBe(true)
  })

  it('false, когда ни одной запрошенной роли нет', () => {
    expect(hasRole({ roles: ['parent'] }, 'admin', 'coach')).toBe(false)
  })

  it('false для null/undefined пользователя (аноним не имеет ролей)', () => {
    expect(hasRole(null, 'admin')).toBe(false)
    expect(hasRole(undefined, 'admin')).toBe(false)
  })

  it('false, когда roles отсутствует или не массив (не падать, не пропускать)', () => {
    expect(hasRole({}, 'admin')).toBe(false)
    expect(hasRole({ roles: null }, 'admin')).toBe(false)
    expect(hasRole({ roles: 'admin' as unknown as string[] }, 'admin')).toBe(false)
  })

  it('false при пустом списке запрошенных ролей', () => {
    expect(hasRole({ roles: ['admin'] })).toBe(false)
  })

  it('поддерживает несколько ролей у пользователя', () => {
    expect(hasRole({ roles: ['coach', 'parent'] }, 'parent')).toBe(true)
  })
})

describe('isAdmin / isCoach / isParent', () => {
  it('распознают свою роль', () => {
    expect(isAdmin({ roles: ['admin'] })).toBe(true)
    expect(isCoach({ roles: ['coach'] })).toBe(true)
    expect(isParent({ roles: ['parent'] })).toBe(true)
    expect(isChild({ roles: ['child'] })).toBe(true)
  })

  it('не путают чужую роль', () => {
    expect(isAdmin({ roles: ['coach'] })).toBe(false)
    expect(isCoach({ roles: ['parent'] })).toBe(false)
    expect(isParent({ roles: ['admin'] })).toBe(false)
  })

  it('false для анонима', () => {
    expect(isAdmin(null)).toBe(false)
    expect(isCoach(undefined)).toBe(false)
    expect(isParent(null)).toBe(false)
  })
})

describe('isStaffRole — канон «кто персонал школы»', () => {
  it('персонал: владелец сети, админ филиала, тренер', () => {
    expect(isStaffRole({ roles: ['owner'] })).toBe(true)
    expect(isStaffRole({ roles: ['admin'] })).toBe(true)
    expect(isStaffRole({ roles: ['coach'] })).toBe(true)
  })

  it('не персонал: родитель, ребёнок, заявитель без ролей, аноним', () => {
    expect(isStaffRole({ roles: ['parent'] })).toBe(false)
    expect(isStaffRole({ roles: ['child'] })).toBe(false)
    expect(isStaffRole({ roles: [] })).toBe(false)
    expect(isStaffRole({})).toBe(false)
    expect(isStaffRole(null)).toBe(false)
    expect(isStaffRole(undefined)).toBe(false)
  })

  it('роль «персонал» — это роль, а не скоуп: границу задаёт лестница', () => {
    // Админ БЕЗ филиала проходит ролевой гейт, но его скоуп пуст (adminBranchId →
    // null → staffScope без групп) ⇒ отказ придёт на границе группы, а не здесь.
    expect(isStaffRole({ roles: ['admin'], branch: null })).toBe(true)
    expect(isStaffRole({ roles: ['admin'], branch: 3 })).toBe(true)
  })

  it('несколько ролей: персонал, если есть хоть одна из трёх', () => {
    expect(isStaffRole({ roles: ['parent', 'coach'] })).toBe(true)
    expect(isStaffRole({ roles: ['parent', 'child'] })).toBe(false)
  })

  it('демо-персонал проходит по роли — скоуп сужает лестница', () => {
    // Демо-изоляцию (D-029/#166) держит НЕ этот предикат, а staffScope:
    // демо-владелец/демо-админ получают скоуп своего демо-филиала.
    expect(isStaffRole({ roles: ['owner'], demo: true, branch: 7 })).toBe(true)
    expect(isStaffRole({ roles: ['admin'], demo: true, branch: 7 })).toBe(true)
  })
})

describe('childGroupIds', () => {
  it('всегда берёт текущую группу из связанного player', async () => {
    const find = async () => ({ docs: [{ group: 42 }] })
    await expect(childGroupIds({ payload: { find } } as never, 7)).resolves.toEqual([42])
  })

  it('без привязанного player не даёт ни одной группы', async () => {
    const find = async () => ({ docs: [] })
    await expect(childGroupIds({ payload: { find } } as never, 7)).resolves.toEqual([])
  })
})

describe('демо-скоупинг (D-029)', () => {
  const demoOwner = { roles: ['owner'], demo: true, branch: 7 }
  it('isFullOwner: живой owner — да, демо-owner — нет', () => {
    expect(isFullOwner({ roles: ['owner'] })).toBe(true)
    expect(isFullOwner(demoOwner)).toBe(false)
  })
  it('adminBranchId: демо-owner скоупится своим филиалом как branch-admin', () => {
    expect(adminBranchId(demoOwner)).toBe(7)
  })
  it('adminBranchId: живой owner без branch — null (как раньше)', () => {
    expect(adminBranchId({ roles: ['owner'] })).toBeNull()
  })
  it('ownerField: демо-owner — false, живой owner — true', () => {
    expect(ownerField({ req: { user: demoOwner } } as never)).toBe(false)
    expect(ownerField({ req: { user: { roles: ['owner'] } } } as never)).toBe(true)
  })
})
