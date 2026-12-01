import { describe, expect, it } from 'vitest'

import { relId } from './relId'

// Канон разбора relationship-id (ADR-0011: одна реализация правила, читают все).
// Контракт: number | null. Строковый id приводится к числу, мусор — в null.
// Тест держит контракт: от него зависят ВСЕ сравнения id'ов в проекте, и разные
// представления одного id (5 и '5') обязаны выглядеть одинаково — иначе сравнение
// «число === строка» расходится и доступ/привязка ломаются (см. lib/auth/invite.ts).
describe('relId — канон разбора связи', () => {
  it('число — как есть', () => {
    expect(relId(7)).toBe(7)
    expect(relId(0)).toBe(0)
  })

  it('строковый числовой id приводится к числу', () => {
    expect(relId('7')).toBe(7)
    expect(relId(' 7 ')).toBe(7)
  })

  it('объект связи — его id (depth:1)', () => {
    expect(relId({ id: 7 })).toBe(7)
    expect(relId({ id: '7' })).toBe(7)
  })

  it('пусто — null', () => {
    expect(relId(null)).toBeNull()
    expect(relId(undefined)).toBeNull()
    expect(relId('')).toBeNull()
    expect(relId('   ')).toBeNull()
  })

  it('нечисловая строка и объект без id — null', () => {
    expect(relId('abc')).toBeNull()
    expect(relId({})).toBeNull()
    expect(relId({ name: 'x' })).toBeNull()
  })

  it('разные представления одного id — одно и то же число', () => {
    expect(relId('7')).toBe(relId(7))
    expect(relId({ id: '7' })).toBe(relId({ id: 7 }))
  })
})
