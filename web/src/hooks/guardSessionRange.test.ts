import { describe, expect, it } from 'vitest'

import { guardSessionRange } from './guardSessionRange'

// Регрессия на реальный дефект (промт КАРМАНА #548): инвариант «окончание позже
// начала» проверялся только там, где обе даты приходили в ОДНОМ запросе — при
// создании, при пачке и при патче с обеими датами. Частичная правка («передвинул
// конец») и правка через админку в проверку не попадали: тренировка оставалась с
// окончанием раньше начала, и никто об этом не узнавал.
//
// Гейт проверяется напрямую (хук вызывается с данными правки и сохранённым
// документом) — как и гейты guardTopicGroup/guardLegalDocument.

const START = '2026-07-20T10:00:00.000Z'
const END = '2026-07-20T11:00:00.000Z'
const EARLIER = '2026-07-20T09:00:00.000Z'
const LATER = '2026-07-20T12:00:00.000Z'

type Args = {
  data: Record<string, unknown>
  originalDoc?: Record<string, unknown>
  operation: 'create' | 'update'
}

const call = ({ data, originalDoc, operation }: Args) =>
  guardSessionRange({ data, originalDoc, operation, req: {} } as never) as unknown as Record<string, unknown>

describe('guardSessionRange — инвариант «окончание позже начала»', () => {
  it('создание: окончание раньше начала — отказ', () => {
    expect(() => call({ data: { startDate: START, endDate: EARLIER }, operation: 'create' })).toThrow(
      /позже начала/,
    )
  })

  it('создание: окончание позже начала — пропускает', () => {
    expect(() => call({ data: { startDate: START, endDate: END }, operation: 'create' })).not.toThrow()
  })

  it('создание: без окончания — пропускает (окончание необязательно)', () => {
    expect(() => call({ data: { startDate: START }, operation: 'create' })).not.toThrow()
  })

  it('частичная правка: пришёл только конец, раньше сохранённого начала — отказ', () => {
    // Именно этот случай разбор входа пропускал: вторую дату знает только документ.
    expect(() =>
      call({ data: { endDate: EARLIER }, originalDoc: { startDate: START, endDate: END }, operation: 'update' }),
    ).toThrow(/позже начала/)
  })

  it('частичная правка: пришёл только конец, позже сохранённого начала — пропускает', () => {
    expect(() =>
      call({ data: { endDate: LATER }, originalDoc: { startDate: START, endDate: END }, operation: 'update' }),
    ).not.toThrow()
  })

  it('частичная правка: пришло только начало, позже сохранённого окончания — отказ', () => {
    expect(() =>
      call({ data: { startDate: LATER }, originalDoc: { startDate: START, endDate: END }, operation: 'update' }),
    ).toThrow(/позже начала/)
  })

  it('частичная правка: пришло только начало, раньше сохранённого окончания — пропускает', () => {
    expect(() =>
      call({ data: { startDate: EARLIER }, originalDoc: { startDate: START, endDate: END }, operation: 'update' }),
    ).not.toThrow()
  })

  it('обе даты в правке: окончание раньше начала — отказ', () => {
    expect(() =>
      call({
        data: { startDate: START, endDate: EARLIER },
        originalDoc: { startDate: START, endDate: END },
        operation: 'update',
      }),
    ).toThrow(/позже начала/)
  })

  it('очистка окончания (endDate: null) — пропускает', () => {
    expect(() =>
      call({ data: { endDate: null }, originalDoc: { startDate: START, endDate: END }, operation: 'update' }),
    ).not.toThrow()
  })

  it('правка по другим полям не блокируется даже у тренировки с неверным диапазоном', () => {
    // Тренировка с неверным диапазоном (создана до гейта или исправлена вручную)
    // не должна оказываться запертой: иначе починить её было бы нечем.
    expect(() =>
      call({
        data: { location: 'Стадион' },
        originalDoc: { startDate: START, endDate: EARLIER },
        operation: 'update',
      }),
    ).not.toThrow()
  })

  it('правка места у тренировки с неверным диапазоном — проходит, а правка даты — нет', () => {
    const originalDoc = { startDate: START, endDate: EARLIER }
    expect(() => call({ data: { note: 'заметка' }, originalDoc, operation: 'update' })).not.toThrow()
    expect(() => call({ data: { endDate: END }, originalDoc, operation: 'update' })).not.toThrow()
    // Тот же неверный диапазон, но другим значением окончания — правка даты вводит
    // неверный диапазон, поэтому отказ.
    expect(() => call({ data: { endDate: '2026-07-20T09:30:00.000Z' }, originalDoc, operation: 'update' })).toThrow(
      /позже начала/,
    )
  })
})
