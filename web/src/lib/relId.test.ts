import { describe, expect, it } from 'vitest'

import { relId, sameId } from './relId'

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

// Канон СРАВНЕНИЯ id'ов (lib/relId.ts, sameId): «Сравнение id'ов в проекте — числовое,
// поэтому разные представления одного id не должны выглядеть как разные значения».
// Пока формы сравнения расходились (строгое `includes` против приведённого к строке),
// одно и то же правило скоупа решало по-разному: запись разрешала, чтение отказывало.
describe('sameId — канон сравнения id', () => {
  it('одно представление — одно id', () => {
    expect(sameId(7, 7)).toBe(true)
    expect(sameId('7', '7')).toBe(true)
  })

  it('разные представления одного id — совпадают', () => {
    expect(sameId(7, '7')).toBe(true)
    expect(sameId('7', 7)).toBe(true)
  })

  it('разные id не совпадают', () => {
    expect(sameId(7, 8)).toBe(false)
    expect(sameId('7', '8')).toBe(false)
    expect(sameId(7, 'a7')).toBe(false)
    expect(sameId(7, '07')).toBe(false)
  })

  it('пустое значение — не совпадение (связи нет)', () => {
    expect(sameId(null, 7)).toBe(false)
    expect(sameId(7, null)).toBe(false)
    expect(sameId(undefined, undefined)).toBe(false)
  })

  // Объект связи (Payload при depth ≥ 1) сравнивается ПО СВОЕМУ id. Раньше
  // сравнение шло через `String(a) === String(b)`, а `String({ id: 7 })` — это
  // '[object Object]': ДВЕ РАЗНЫЕ связи выглядели одним id, и гейт, построенный
  // на `sameId`, мог разрешить чужую связь.
  it('объект связи сравнивается по своему id', () => {
    expect(sameId({ id: 7 }, { id: 7 })).toBe(true)
    expect(sameId({ id: 7 }, { id: 8 })).toBe(false)
    expect(sameId({ id: 7 }, 7)).toBe(true)
    expect(sameId(7, { id: 7 })).toBe(true)
  })

  it('«id нет» — не совпадение (даже с другим «id нет»)', () => {
    expect(sameId({}, {})).toBe(false)
    expect(sameId({ id: undefined }, { id: undefined })).toBe(false)
    expect(sameId([], [])).toBe(false)
    expect(sameId('', '')).toBe(false)
  })
})
