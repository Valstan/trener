import { describe, expect, it } from 'vitest'

import { relObject } from './relObject'

// Поведение канона «заполненная связь или null» (ADR-0011: одно правило — одно место).
//
// Проверяем ровно то, на чём копии правила расходились: «связь заполнена или нет».
// Главный край — `typeof null === 'object'` (ПРАВДА): форма без проверки на null
// читала `null.name` и роняла весь экран.

describe('канон «заполненная связь или null»', () => {
  it('заполненная связь — объект документа', () => {
    const group = { id: 7, name: 'Соколы' }
    expect(relObject(group)).toBe(group)
  })

  it('пустая связь — null', () => {
    expect(relObject(null)).toBeNull()
    expect(relObject(undefined)).toBeNull()
  })

  it('id вместо связи (depth: 0) — null: связи не заполнено', () => {
    expect(relObject(7)).toBeNull()
    expect(relObject('7')).toBeNull()
  })

  it('null — не заполненная связь (typeof null === \'object\', но это не документ)', () => {
    // Ровно тот край, на котором копия `typeof x === 'object' ? x.name : …`
    // выбирала ветку «заполнено» и падала на null.name.
    expect(typeof null).toBe('object')
    expect(relObject(null)).toBeNull()
  })

  it('массив — не заполненная связь', () => {
    expect(relObject([])).toBeNull()
    expect(relObject([{ id: 1 }])).toBeNull()
  })

  it('неожиданное значение — null, а не исключение', () => {
    expect(relObject(true)).toBeNull()
    expect(relObject(0)).toBeNull()
    expect(relObject(() => undefined)).toBeNull()
  })

  it('документ без полей — всё равно заполненная связь', () => {
    const empty = {}
    expect(relObject(empty)).toBe(empty)
  })
})
