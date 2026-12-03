import { describe, expect, it } from 'vitest'

import { isRealClientDate, parseDateParam, parseIdNumber, parseIdParam, parseMonthParam } from './clientInput'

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

describe('канон разбора календарной даты (parseDateParam)', () => {
  it('«YYYY-MM-DD» принимается', () => {
    expect(parseDateParam('2015-04-01')).toBe('2015-04-01')
    expect(parseDateParam('2026-07-20')).toBe('2026-07-20')
    expect(parseDateParam(' 2026-07-20 ')).toBe('2026-07-20')
  })

  it('29 февраля — по календарю (2024 високосный, 2026 нет)', () => {
    // Месяц проверялся по номеру (parseMonthParam), а ДЕНЬ по календарю не
    // проверял никто: JS разбирает «2026-02-29» в 1 марта, и дата рождения
    // тихо менялась на другой день.
    expect(parseDateParam('2024-02-29')).toBe('2024-02-29')
    expect(parseDateParam('2026-02-29')).toBeNull()
  })

  it('несуществующие даты отвергаются', () => {
    // Главный дефект: «2026-02-30» проходил regex формы, а Payload такую дату
    // не отвергает (его проверка — !isNaN(Date.parse(value)), а это не NaN).
    expect(parseDateParam('2026-02-30')).toBeNull()
    expect(parseDateParam('2026-04-31')).toBeNull()
    expect(parseDateParam('2026-06-31')).toBeNull()
    expect(parseDateParam('2026-09-31')).toBeNull()
    expect(parseDateParam('2026-11-31')).toBeNull()
    expect(parseDateParam('2026-13-01')).toBeNull()
    expect(parseDateParam('2026-00-10')).toBeNull()
    expect(parseDateParam('2026-01-00')).toBeNull()
    expect(parseDateParam('2026-01-32')).toBeNull()
  })

  it('мусор и не-строка отвергаются', () => {
    expect(parseDateParam('2015-4-1')).toBeNull()
    expect(parseDateParam('01.04.2015')).toBeNull()
    expect(parseDateParam('2015-04-01T10:00')).toBeNull()
    expect(parseDateParam('')).toBeNull()
    expect(parseDateParam(null)).toBeNull()
    expect(parseDateParam(undefined)).toBeNull()
    expect(parseDateParam(20150401)).toBeNull()
    expect(parseDateParam(new Date())).toBeNull()
  })
})

describe('канон календарной реальности клиентской даты (isRealClientDate)', () => {
  it('разбираемая существующая дата — принимается (любая форма)', () => {
    expect(isRealClientDate('2026-07-20T10:00')).toBe(true)
    expect(isRealClientDate('2026-07-20T07:00:00.000Z')).toBe(true)
    expect(isRealClientDate('2026-07-20')).toBe(true)
    expect(isRealClientDate('2024-02-29T10:00')).toBe(true)
  })

  it('несуществующая дата отвергается — а не уезжает на соседний месяц', () => {
    // new Date('2026-02-30T18:00') → 2026-03-02T15:00Z: тренировка на 30 февраля
    // молча создавалась на 2 марта, и пуши родителям уходили на другую дату.
    expect(isRealClientDate('2026-02-30T18:00')).toBe(false)
    expect(isRealClientDate('2026-02-30')).toBe(false)
    expect(isRealClientDate('2026-02-29T18:00')).toBe(false)
    expect(isRealClientDate('2026-13-01T18:00')).toBe(false)
  })

  it('мусор и не-строка отвергаются', () => {
    expect(isRealClientDate('мусор')).toBe(false)
    expect(isRealClientDate('')).toBe(false)
    expect(isRealClientDate(null)).toBe(false)
    expect(isRealClientDate(undefined)).toBe(false)
    expect(isRealClientDate(new Date())).toBe(false)
  })
})
