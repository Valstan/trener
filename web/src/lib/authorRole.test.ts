import { describe, expect, it } from 'vitest'

import { authorRoleOf, isStaffUser } from './authorRole'

// КАНОН «кем считается автор сообщения» (ADR-0011): правило было написано в трёх
// маршрутах — своими словами. Копии разошлись по тому, кто «персонал»: чат и
// платёжный диалог считали админа филиала персоналом, а комментарий к матчу — нет.
// Админ филиала открывал матч своей группы, видел форму комментария и получал 403.
//
// Тесты закрывают ОБЕ части правила: кто персонал и какой порядок ролей.

describe('isStaffUser — кто персонал', () => {
  it('владелец сети — персонал', () => {
    expect(isStaffUser({ roles: ['owner'] })).toBe(true)
  })

  it('админ филиала — персонал (вот это и не учитывала копия в комментариях)', () => {
    expect(isStaffUser({ roles: ['admin'], branch: 5 })).toBe(true)
  })

  it('админ без филиала — не персонал (fail-closed: своей зоны у него нет)', () => {
    expect(isStaffUser({ roles: ['admin'] })).toBe(false)
  })

  it('демо-владелец и демо-админ — персонал (своим филиалом)', () => {
    expect(isStaffUser({ roles: ['owner'], demo: true, branch: 7 })).toBe(true)
    expect(isStaffUser({ roles: ['admin'], demo: true, branch: 7 })).toBe(true)
  })

  it('тренер, родитель и ребёнок — не персонал', () => {
    expect(isStaffUser({ roles: ['coach'] })).toBe(false)
    expect(isStaffUser({ roles: ['parent'] })).toBe(false)
    expect(isStaffUser({ roles: ['child'] })).toBe(false)
  })

  it('пользователя нет — не персонал', () => {
    expect(isStaffUser(null)).toBe(false)
    expect(isStaffUser(undefined)).toBe(false)
  })
})

describe('authorRoleOf — роль автора', () => {
  it('персонал — staff, тренер — coach, ребёнок — child, родитель — parent', () => {
    expect(authorRoleOf({ roles: ['owner'] })).toBe('staff')
    expect(authorRoleOf({ roles: ['admin'], branch: 5 })).toBe('staff')
    expect(authorRoleOf({ roles: ['coach'] })).toBe('coach')
    expect(authorRoleOf({ roles: ['child'] })).toBe('child')
    expect(authorRoleOf({ roles: ['parent'] })).toBe('parent')
  })

  it('роль не распознана — null (заявитель без подтверждённой роли)', () => {
    expect(authorRoleOf({ roles: ['applicant'] })).toBeNull()
    expect(authorRoleOf({ roles: [] })).toBeNull()
    expect(authorRoleOf(null)).toBeNull()
  })

  it('порядок ролей: персонал → тренер → ребёнок → родитель', () => {
    // Аккаунт с несколькими ролями: побеждает более узкая роль (так же считает
    // и скоуп чата — access/chatScope.ts проверяет isChild первым).
    expect(authorRoleOf({ roles: ['owner', 'coach', 'parent', 'child'] })).toBe('staff')
    expect(authorRoleOf({ roles: ['coach', 'child'] })).toBe('coach')
    expect(authorRoleOf({ roles: ['child', 'parent'] })).toBe('child')
    expect(authorRoleOf({ roles: ['parent', 'child'] })).toBe('child')
  })
})
