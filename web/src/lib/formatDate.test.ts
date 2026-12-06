import { describe, expect, it } from 'vitest'

import {
  formatMonthLabel,
  formatRuDate,
  formatRuDateTime,
  formatRuDateTimeSeconds,
  formatRuDateTimeShortMonth,
  formatRuShortDate,
} from './formatDate'

// Канон «показать дату в интерфейсе» (ADR-0011). Правила были скопированы:
// дата — в трёх экранах оплаты, дата со временем — в двух (лента объявлений родителя
// и список вопросов тренера). Потом (промт КАРМАНА #1420) добавились ещё три вида
// даты — короткая дата, дата со временем полной формой и дата со временем коротким
// месяцем — и у каждого была своя копия по экранам (ещё восемь мест).
// Теперь одно место, а вид — тот же, что был до объединения.
//
// Полдень UTC выбран специально: в любой зоне от −12 до +14 это один и тот же день,
// поэтому тест не зависит от TZ машины (CI — UTC, прод — Europe/Moscow).

const NOON = '2026-07-01T12:00:00.000Z'

describe('formatRuDate', () => {
  it('пустое значение — прочерк', () => {
    expect(formatRuDate(null)).toBe('—')
    expect(formatRuDate(undefined)).toBe('—')
    expect(formatRuDate('')).toBe('—')
  })

  it('мусор вместо даты — прочерк, а не «Invalid Date»', () => {
    expect(formatRuDate('не-дата')).toBe('—')
  })

  it('валидная дата — день, месяц, год', () => {
    const out = formatRuDate(NOON)
    expect(out).toContain('1')
    expect(out).toContain('июл')
    expect(out).toContain('2026')
  })
})

describe('formatRuShortDate', () => {
  it('пустое значение — прочерк, а не «01.01.1970»', () => {
    expect(formatRuShortDate(null)).toBe('—')
    expect(formatRuShortDate(undefined)).toBe('—')
    expect(formatRuShortDate('')).toBe('—')
  })

  it('мусор вместо даты — прочерк, а не «Invalid Date»', () => {
    expect(formatRuShortDate('не-дата')).toBe('—')
  })

  it('валидная дата — короткая форма «01.07.2026»', () => {
    const out = formatRuShortDate(NOON)
    expect(out).toMatch(/01\.07\.2026/)
  })
})

describe('formatRuDateTime', () => {
  it('пустое значение — пустая строка', () => {
    expect(formatRuDateTime(null)).toBe('')
    expect(formatRuDateTime(undefined)).toBe('')
    expect(formatRuDateTime('')).toBe('')
  })

  it('мусор вместо даты — пустая строка', () => {
    expect(formatRuDateTime('не-дата')).toBe('')
  })

  it('валидная дата — день, месяц, час и минута', () => {
    const out = formatRuDateTime(NOON)
    expect(out).toContain('1')
    expect(out).toContain('июл')
    expect(out).toMatch(/\d{2}:\d{2}/)
  })
})

describe('formatRuDateTimeSeconds', () => {
  it('пустое значение — пустая строка, а не «01.01.1970, 00:00:00»', () => {
    expect(formatRuDateTimeSeconds(null)).toBe('')
    expect(formatRuDateTimeSeconds(undefined)).toBe('')
    expect(formatRuDateTimeSeconds('')).toBe('')
  })

  it('мусор вместо даты — пустая строка, а не «Invalid Date»', () => {
    expect(formatRuDateTimeSeconds('не-дата')).toBe('')
  })

  it('валидная дата — полная форма с секундами', () => {
    const out = formatRuDateTimeSeconds(NOON)
    expect(out).toMatch(/01\.07\.2026/)
    expect(out).toMatch(/\d{2}:\d{2}:\d{2}/)
  })
})

describe('formatRuDateTimeShortMonth', () => {
  it('пустое значение — пустая строка, а не «Invalid Date»', () => {
    expect(formatRuDateTimeShortMonth(null)).toBe('')
    expect(formatRuDateTimeShortMonth(undefined)).toBe('')
    expect(formatRuDateTimeShortMonth('')).toBe('')
  })

  it('мусор вместо даты — пустая строка', () => {
    expect(formatRuDateTimeShortMonth('не-дата')).toBe('')
  })

  it('валидная дата — короткий месяц, час и минута', () => {
    const out = formatRuDateTimeShortMonth(NOON)
    expect(out).toContain('1')
    expect(out).toContain('июл')
    expect(out).toMatch(/\d{2}:\d{2}/)
  })
})

describe('formatMonthLabel', () => {
  it('мусор вместо месяца — прочерк', () => {
    expect(formatMonthLabel('не-месяц')).toBe('—')
  })

  it('валидный месяц — название и год', () => {
    const out = formatMonthLabel('2026-07')
    expect(out).toContain('июл')
    expect(out).toContain('2026')
  })
})
