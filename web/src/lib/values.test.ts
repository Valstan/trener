import { describe, expect, it } from 'vitest'

import { dateChanged, valueChanged } from './values'

// Канон «изменилось ли значение/дата» (ADR-0011: правило — в одном месте).
//
// Правило было написано в трёх местах и разошлось: в одной копии «поля не было»
// (undefined) означало «не изменилось», в другой — «сравнить с прежним значением».
// На гейте диапазона дат это разошлось бы так: правка по другим полям у тренировки
// с неверным диапазоном вдруг блокировалась бы.

describe('valueChanged — изменилось ли значение поля', () => {
  it('поля в правке не было (undefined) — изменением не считаем', () => {
    expect(valueChanged(undefined, 'стадион')).toBe(false)
    expect(valueChanged(undefined, undefined)).toBe(false)
  })

  it('то же значение — не изменилось', () => {
    expect(valueChanged('стадион', 'стадион')).toBe(false)
    expect(valueChanged(null, null)).toBe(false)
    expect(valueChanged(null, undefined)).toBe(false)
  })

  it('новое значение — изменилось', () => {
    expect(valueChanged('новый стадион', 'стадион')).toBe(true)
  })

  it('очистка (null) прежнего значения — изменилось', () => {
    expect(valueChanged(null, 'стадион')).toBe(true)
  })
})

describe('dateChanged — изменилась ли дата', () => {
  it('поля в правке не было (undefined) — изменением не считаем', () => {
    expect(dateChanged(undefined, '2026-01-01T10:00:00.000Z')).toBe(false)
  })

  it('одна и та же дата — не изменилась', () => {
    expect(dateChanged('2026-01-01T10:00:00.000Z', '2026-01-01T10:00:00.000Z')).toBe(false)
  })

  it('один момент в разном формате — не изменилась (сравнение ПО МОМЕНТУ)', () => {
    // Прямое сравнение строк сказало бы «изменилось» — и подняло бы ложную волну
    // в расписании или ложный перенос матча.
    expect(dateChanged('2026-01-01T10:00:00Z', '2026-01-01T13:00:00+03:00')).toBe(false)
    expect(dateChanged(new Date('2026-01-01T10:00:00Z'), '2026-01-01T10:00:00.000Z')).toBe(false)
  })

  it('другая дата — изменилась', () => {
    expect(dateChanged('2026-01-02T10:00:00Z', '2026-01-01T10:00:00.000Z')).toBe(true)
  })

  it('очистка даты (null) прежнего значения — изменилась', () => {
    expect(dateChanged(null, '2026-01-01T10:00:00.000Z')).toBe(true)
  })
})
