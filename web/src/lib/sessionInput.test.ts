import { describe, expect, it } from 'vitest'

import { parseSessionCreate, parseSessionPatch, sessionRangeValid } from './sessionInput'

describe('sessionRangeValid — инвариант «окончание позже начала»', () => {
  it('окончание позже начала — валидно', () => {
    expect(sessionRangeValid('2026-07-20T10:00', '2026-07-20T11:00')).toBe(true)
  })

  it('окончание раньше начала — невалидно', () => {
    expect(sessionRangeValid('2026-07-20T10:00', '2026-07-20T09:00')).toBe(false)
  })

  it('окончание равно началу — невалидно', () => {
    expect(sessionRangeValid('2026-07-20T10:00', '2026-07-20T10:00')).toBe(false)
  })

  it('окончания нет — валидно (поле необязательно)', () => {
    expect(sessionRangeValid('2026-07-20T10:00', null)).toBe(true)
    expect(sessionRangeValid('2026-07-20T10:00', undefined)).toBe(true)
  })

  it('мусорная дата — невалидно', () => {
    expect(sessionRangeValid('мусор', '2026-07-20T11:00')).toBe(false)
  })
})

describe('parseSessionCreate', () => {
  const valid = { groupId: 1, startDate: '2026-07-20T10:00' }

  it('парсит минимальный валидный вход, даты нормализует в ISO', () => {
    const r = parseSessionCreate(valid)
    expect(r).not.toBeNull()
    expect(r!.groupId).toBe(1)
    expect(r!.startDate).toBe(new Date('2026-07-20T10:00').toISOString())
    expect(r!.endDate).toBeUndefined()
    expect(r!.location).toBeUndefined()
  })

  it('отклоняет мусор: не-объект, нет groupId, кривая дата', () => {
    expect(parseSessionCreate(null)).toBeNull()
    expect(parseSessionCreate('x')).toBeNull()
    expect(parseSessionCreate({ ...valid, groupId: '1' })).toBeNull()
    expect(parseSessionCreate({ ...valid, groupId: 1.5 })).toBeNull()
    expect(parseSessionCreate({ groupId: 1, startDate: 'не дата' })).toBeNull()
    expect(parseSessionCreate({ groupId: 1 })).toBeNull()
  })

  it('endDate: пустая строка = нет, кривая = 400, раньше начала = 400', () => {
    expect(parseSessionCreate({ ...valid, endDate: '' })!.endDate).toBeUndefined()
    expect(parseSessionCreate({ ...valid, endDate: 'мусор' })).toBeNull()
    expect(parseSessionCreate({ ...valid, endDate: '2026-07-20T09:00' })).toBeNull()
    expect(parseSessionCreate({ ...valid, endDate: '2026-07-20T11:30' })!.endDate).toBe(
      new Date('2026-07-20T11:30').toISOString(),
    )
  })

  it('location/note триммит; длиннее границы — отказ, а не тихое усечение', () => {
    // ПРОМТ КАРМАНА #1058: раньше заметка обрезалась по 500 символов молча — тренер
    // видел «отправлено», а в тренировке лежал обрезанный текст.
    const r = parseSessionCreate({ ...valid, location: `  Зал  `, note: 'x'.repeat(500) })
    expect(r!.location).toBe('Зал')
    expect(r!.note).toHaveLength(500)
    expect(parseSessionCreate({ ...valid, location: '   ' })!.location).toBeUndefined()
    expect(parseSessionCreate({ ...valid, note: 'x'.repeat(501) })).toBeNull()
    expect(parseSessionCreate({ ...valid, location: 'x'.repeat(201) })).toBeNull()
  })

  it('несуществующая календарная дата — 400, а не тихая подмена на соседний месяц', () => {
    // ПРОМТ КАРМАНА #1107: «2026-02-30» (30 февраля) разбирается в 2 марта, и
    // тренер молча получал тренировку на другую дату — пуши родителям уходили
    // на неё. Теперь такой ввод — «плохой ввод».
    expect(parseSessionCreate({ groupId: 1, startDate: '2026-02-30T10:00' })).toBeNull()
    expect(parseSessionCreate({ groupId: 1, startDate: '2026-02-29T10:00' })).toBeNull()
    expect(parseSessionCreate({ groupId: 1, startDate: '2026-04-31T10:00' })).toBeNull()
    // Реальные даты — как прежде.
    expect(parseSessionCreate({ groupId: 1, startDate: '2024-02-29T10:00' })).not.toBeNull()
    expect(parseSessionCreate({ groupId: 1, startDate: '2026-07-20T10:00' })).not.toBeNull()
  })
})

describe('parseSessionPatch', () => {
  it('отклоняет без sessionId и с пустым патчем', () => {
    expect(parseSessionPatch({ startDate: '2026-07-20T10:00' })).toBeNull()
    expect(parseSessionPatch({ sessionId: 5 })).toBeNull()
    expect(parseSessionPatch({ sessionId: 5, cancel: false })).toBeNull()
  })

  it('частичный патч: в data только пришедшие поля (C1)', () => {
    const r = parseSessionPatch({ sessionId: 5, location: 'Стадион' })
    expect(r).toEqual({ sessionId: 5, data: { location: 'Стадион' } })
  })

  it('пустая строка/null = очистка поля (null)', () => {
    expect(parseSessionPatch({ sessionId: 5, endDate: '' })!.data.endDate).toBeNull()
    expect(parseSessionPatch({ sessionId: 5, location: '  ' })!.data.location).toBeNull()
    expect(parseSessionPatch({ sessionId: 5, note: null })!.data.note).toBeNull()
  })

  it('длиннее границы — 400, а НЕ «очистить поле»', () => {
    // ПРОМТ КАРМАНА #1058: «длиннее границы» и «пусто» — разные исходы. Смешать их
    // нельзя: иначе слишком длинное значение молча очистило бы поле тренировки.
    expect(parseSessionPatch({ sessionId: 5, location: 'x'.repeat(201) })).toBeNull()
    expect(parseSessionPatch({ sessionId: 5, note: 'x'.repeat(501) })).toBeNull()
  })

  it('кривые даты и конец раньше начала — 400', () => {
    expect(parseSessionPatch({ sessionId: 5, startDate: 'мусор' })).toBeNull()
    expect(parseSessionPatch({ sessionId: 5, endDate: 'мусор' })).toBeNull()
    expect(
      parseSessionPatch({ sessionId: 5, startDate: '2026-07-20T10:00', endDate: '2026-07-20T09:00' }),
    ).toBeNull()
  })

  it('частичная правка (пришёл один конец) разбором не проверяется — это делает гейт коллекции', () => {
    // Вторую дату знает только сохранённый документ, а разбор входа её не видит:
    // итоговую пару собирает hooks/guardSessionRange.ts. Здесь фиксируем, что
    // разбор НЕ отвергает такой вход сам (иначе он стал бы второй копией правила).
    expect(parseSessionPatch({ sessionId: 5, endDate: '2026-07-19T09:00' })).not.toBeNull()
    expect(parseSessionPatch({ sessionId: 5, startDate: '2026-07-21T12:00' })).not.toBeNull()
  })

  it('cancel:true → status cancelled', () => {
    const r = parseSessionPatch({ sessionId: 5, cancel: true })
    expect(r).toEqual({ sessionId: 5, data: { status: 'cancelled' } })
  })
})
