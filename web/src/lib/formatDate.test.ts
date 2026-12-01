import { describe, expect, it } from 'vitest'

import { formatRuDate, formatRuDateTime } from './formatDate'

// Канон «показать дату в интерфейсе» (ADR-0011). Правила были скопированы:
// дата — в трёх экранах оплаты, дата со временем — в двух (лента объявлений родителя
// и список вопросов тренера). Теперь одно место, а вид — тот же, что был до объединения.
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
