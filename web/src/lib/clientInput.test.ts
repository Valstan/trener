import { describe, expect, it } from 'vitest'

import { parseIdNumber, parseIdParam, parseMonthParam } from './clientInput'

// Юнит-тест канона «разбор клиентского ввода» (web/src/lib/clientInput.ts).
//
// Проверяем ровно то, ради чего канон выделялся: НЕЯВНОЕ приведение JS к числу
// («Number('')» = 0, «Number(true)» = 1, «Number('1e3')» = 1000) больше не проходит
// как идентификатор, а неположительные и дробные id отвергаются.

describe('канон разбора идентификатора из числа (parseIdNumber)', () => {
  it('положительное целое принимается', () => {
    expect(parseIdNumber(1)).toBe(1)
    expect(parseIdNumber(42)).toBe(42)
  })

  it('ноль и отрицательные — не идентификаторы', () => {
    // Payload-id начинаются с 1. Раньше 0 проходил проверку «целое» — и мусорный
    // ввод выглядел как «записи нет».
    expect(parseIdNumber(0)).toBeNull()
    expect(parseIdNumber(-1)).toBeNull()
  })

  it('дробные и не-конечные — не идентификаторы', () => {
    expect(parseIdNumber(1.5)).toBeNull()
    expect(parseIdNumber(NaN)).toBeNull()
    expect(parseIdNumber(Infinity)).toBeNull()
  })

  it('неявное приведение JS к числу не работает', () => {
    // Раньше Number('') = 0, Number(null) = 0, Number(true) = 1, Number([5]) = 5 —
    // и всё это проходило проверку «целое».
    expect(parseIdNumber('')).toBeNull()
    expect(parseIdNumber('  ')).toBeNull()
    expect(parseIdNumber(null)).toBeNull()
    expect(parseIdNumber(undefined)).toBeNull()
    expect(parseIdNumber(true)).toBeNull()
    expect(parseIdNumber(false)).toBeNull()
    expect(parseIdNumber([])).toBeNull()
    expect(parseIdNumber([5])).toBeNull()
    expect(parseIdNumber({})).toBeNull()
  })

  it('слишком большое число — не идентификатор (не безопасное целое)', () => {
    expect(parseIdNumber(1e20)).toBeNull()
  })
})

describe('канон разбора идентификатора из параметра (parseIdParam)', () => {
  it('положительное целое принимается', () => {
    expect(parseIdParam(1)).toBe(1)
    expect(parseIdParam(42)).toBe(42)
  })

  it('строка из цифр принимается (URL-параметр, query, cookie)', () => {
    expect(parseIdParam('7')).toBe(7)
    expect(parseIdParam(' 7 ')).toBe(7)
  })

  it('ноль и отрицательные — не идентификаторы', () => {
    expect(parseIdParam(0)).toBeNull()
    expect(parseIdParam(-1)).toBeNull()
    expect(parseIdParam('0')).toBeNull()
    expect(parseIdParam('-1')).toBeNull()
  })

  it('дробные и не-конечные — не идентификаторы', () => {
    expect(parseIdParam(1.5)).toBeNull()
    expect(parseIdParam('1.5')).toBeNull()
    expect(parseIdParam(NaN)).toBeNull()
    expect(parseIdParam(Infinity)).toBeNull()
  })

  it('неявное приведение JS к числу больше не работает', () => {
    expect(parseIdParam('')).toBeNull()
    expect(parseIdParam('  ')).toBeNull()
    expect(parseIdParam(null)).toBeNull()
    expect(parseIdParam(undefined)).toBeNull()
    expect(parseIdParam(true)).toBeNull()
    expect(parseIdParam(false)).toBeNull()
    expect(parseIdParam([])).toBeNull()
    expect(parseIdParam([5])).toBeNull()
    expect(parseIdParam({})).toBeNull()
  })

  it('строки, которые JS приводит к числу неявно, — мусор', () => {
    // Number('1e3') = 1000 и Number('0x10') = 16: id 1000 из запроса ?id=1e3 —
    // это не «идентификатор», а мусор, который молча указывал на другую запись.
    expect(parseIdParam('1e3')).toBeNull()
    expect(parseIdParam('0x10')).toBeNull()
    expect(parseIdParam('12.0')).toBeNull()
    expect(parseIdParam('abc')).toBeNull()
    expect(parseIdParam('-5')).toBeNull()
  })

  it('слишком большое число — не идентификатор (не безопасное целое)', () => {
    expect(parseIdParam(1e20)).toBeNull()
    expect(parseIdParam('99999999999999999999')).toBeNull()
  })
})

describe('канон разбора месяца (parseMonthParam)', () => {
  it('«YYYY-MM» принимается', () => {
    expect(parseMonthParam('2026-01')).toBe('2026-01')
    expect(parseMonthParam('2026-12')).toBe('2026-12')
    expect(parseMonthParam(' 2026-07 ')).toBe('2026-07')
  })

  it('номер месяца вне 01..12 отвергается', () => {
    // Главный дефект: 2026-13 проходил «похожий на дату» фильтр, и на экране оплат
    // появлялось «Invalid Date», а соседние месяцы уезжали на 2027 год.
    expect(parseMonthParam('2026-13')).toBeNull()
    expect(parseMonthParam('2026-00')).toBeNull()
    expect(parseMonthParam('2026-99')).toBeNull()
  })

  it('мусор отвергается', () => {
    expect(parseMonthParam('2026-1')).toBeNull()
    expect(parseMonthParam('26-01')).toBeNull()
    expect(parseMonthParam('2026/01')).toBeNull()
    expect(parseMonthParam('')).toBeNull()
    expect(parseMonthParam(null)).toBeNull()
    expect(parseMonthParam(undefined)).toBeNull()
    expect(parseMonthParam(202601)).toBeNull()
  })
})
