import { describe, expect, it } from 'vitest'

import {
  CHILD_LOGIN_MAX,
  CHILD_LOGIN_MIN,
  childLoginAccountWhere,
  childLoginEmail,
  isChildLoginEmail,
  normalizeChildLogin,
  parseChildLogin,
} from './childLogin'

// Канон «логин ребёнка» (ADR-0011). Правило было написано в трёх местах
// (запись из приложения, запись владельцем в админке, чтение при входе) и
// разошлось: форма логина жила regex'ом в маршруте, приведение к строчным —
// только в маршруте (админка писала логин как есть), а вход развилкой по «@».
// Разбор — в lib/childLogin.ts.

describe('normalizeChildLogin — приведение к канону', () => {
  it('обрезает пробелы и приводит к строчным', () => {
    expect(normalizeChildLogin('  Ivan  ')).toBe('ivan')
    expect(normalizeChildLogin('IVAN.2024')).toBe('ivan.2024')
  })

  it('не строка / пусто — null', () => {
    expect(normalizeChildLogin(undefined)).toBeNull()
    expect(normalizeChildLogin(null)).toBeNull()
    expect(normalizeChildLogin(42)).toBeNull()
    expect(normalizeChildLogin('   ')).toBeNull()
  })

  it('НЕ проверяет форму: логин владельца может быть любым (в т.ч. с «@»)', () => {
    // Форма — правило для ввода родителя (parseChildLogin). Владелец в админке
    // вправе задать логин с «@» — и такой ребёнок входит (см. route-тест входа).
    expect(normalizeChildLogin('ivan@2024')).toBe('ivan@2024')
  })
})

describe('parseChildLogin — форма логина (ввод родителя)', () => {
  it('принимает логин по форме и приводит к строчным', () => {
    expect(parseChildLogin('  Ivan_2024 ')).toEqual({ ok: true, login: 'ivan_2024' })
  })

  it.each([
    ['короткий', 'ab'],
    ['пустой', '   '],
    ['с пробелом', 'ivan 2024'],
    ['с кириллицей', 'иван'],
    ['с «@»', 'ivan@2024'],
    ['не строка', 7],
  ])('отвергает: %s', (_case, value) => {
    expect(parseChildLogin(value)).toEqual({ ok: false })
  })

  it('границы длины: ровно MIN и MAX — в форме', () => {
    expect(parseChildLogin('a'.repeat(CHILD_LOGIN_MIN)).ok).toBe(true)
    expect(parseChildLogin('a'.repeat(CHILD_LOGIN_MAX)).ok).toBe(true)
    expect(parseChildLogin('a'.repeat(CHILD_LOGIN_MAX + 1)).ok).toBe(false)
    expect(parseChildLogin('a'.repeat(CHILD_LOGIN_MIN - 1)).ok).toBe(false)
  })
})

describe('адрес аккаунта ребёнка — синтетический, производный от логина', () => {
  it('строится от логина', () => {
    expect(childLoginEmail('ivan')).toBe('ivan@children.trener.invalid')
  })

  it('узнаётся по домену', () => {
    expect(isChildLoginEmail('ivan@children.trener.invalid')).toBe(true)
    expect(isChildLoginEmail('IVAN@CHILDREN.TRENER.INVALID')).toBe(true)
  })

  it('настоящий адрес синтетическим НЕ считается (его не трогаем)', () => {
    expect(isChildLoginEmail('ivan@example.ru')).toBe(false)
    expect(isChildLoginEmail('')).toBe(false)
    expect(isChildLoginEmail(undefined)).toBe(false)
    expect(isChildLoginEmail(null)).toBe(false)
  })
})

describe('childLoginAccountWhere — где ищем ребёнка по логину', () => {
  it('логин И роль «ребёнок»', () => {
    expect(childLoginAccountWhere('ivan')).toEqual({
      and: [{ login: { equals: 'ivan' } }, { roles: { in: ['child'] } }],
    })
  })

  it('роль в запросе обязательна: логины детей — свободный текст, поле доступно владельцу', () => {
    const where = childLoginAccountWhere('ivan') as { and: { roles?: unknown }[] }
    expect(where.and.some((clause) => clause.roles != null)).toBe(true)
  })
})
