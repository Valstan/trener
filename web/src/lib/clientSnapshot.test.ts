import { describe, expect, it } from 'vitest'

import { applyByKey, dropOverride, editedValue, liveOverSnapshot, patchOverride, serverChoice } from './clientSnapshot'

// Юнит-тесты канона «сервер — источник истины на экране» (ADR-0011).
//
// Канон держит контракт, на котором стоит весь клиентский код проекта:
//
//   • serverChoice — выбор по умолчанию СЛЕДУЕТ за серверным списком (иначе форма
//     отправляет id, которого на экране нет);
//   • applyByKey — на экране серверный список + локальные правки (иначе новые
//     записи с сервера не появляются);
//   • patchOverride/dropOverride — оптимистичная правка накапливается и снимается
//     откатом (иначе отказ сервера оставляет на экране то, чего в базе нет).

describe('канон «сервер — источник истины на экране»', () => {
  describe('serverChoice', () => {
    const items = [
      { id: 10, name: 'Первая' },
      { id: 20, name: 'Вторая' },
    ]

    it('до выбора берёт первый элемент серверного списка', () => {
      expect(serverChoice(null, items)).toBe(10)
    })

    it('выбор пользователя сохраняется, пока он есть в списке', () => {
      expect(serverChoice(20, items)).toBe(20)
    })

    it('выбор, которого больше нет в списке, заменяется первым доступным', () => {
      // Сервер прислал новый список (смена контекста филиала): прежний выбранный id
      // в нём отсутствует. Держать его нельзя — форма отправила бы чужой id.
      expect(serverChoice(99, items)).toBe(10)
    })

    it('пустой серверный список — выбор null (не «минус один»)', () => {
      expect(serverChoice(null, [])).toBeNull()
      expect(serverChoice(10, [])).toBeNull()
    })

    it('выбор из ПРЕЖНЕГО списка не выживает в новом (регресс: компоновщик)', () => {
      // Сценарий промта #1281: владелец переключил контекст филиала, сервер прислал
      // группы другого филиала. Прежний id (33) в новом списке нет.
      const before = [{ id: 33, name: 'Группа чужого филиала' }]
      const after = [{ id: 44, name: 'Группа нового филиала' }]
      expect(serverChoice(serverChoice(null, before), after)).toBe(44)
    })

    it('fallback (контекст филиала) берётся раньше первого элемента', () => {
      expect(serverChoice(null, items, 20)).toBe(20)
    })

    it('fallback, которого нет в списке, игнорируется — берётся первый элемент', () => {
      expect(serverChoice(null, items, 99)).toBe(10)
    })

    it('выбор пользователя важнее fallback', () => {
      expect(serverChoice(10, items, 20)).toBe(10)
    })
  })

  describe('applyByKey', () => {
    const items = [
      { id: 1, status: 'new', body: 'первый' },
      { id: 2, status: 'new', body: 'второй' },
    ]

    it('без правок список остаётся серверным', () => {
      expect(applyByKey(items, {}, (i) => i.id)).toEqual(items)
    })

    it('локальная правка накладывается поверх серверного значения', () => {
      const out = applyByKey(items, { 2: { status: 'answered' } }, (i) => i.id)
      expect(out[0].status).toBe('new')
      expect(out[1].status).toBe('answered')
      expect(out[1].body).toBe('второй')
    })

    it('серверный снимок меняется — правки остаются поверх нового', () => {
      // Список с сервера обновился (появилась новая запись) — локальная правка
      // прежней остаётся, новая запись видна как есть.
      const next = [...items, { id: 3, status: 'new', body: 'третий' }]
      const out = applyByKey(next, { 2: { status: 'answered' } }, (i) => i.id)
      expect(out.map((i) => i.id)).toEqual([1, 2, 3])
      expect(out[1].status).toBe('answered')
      expect(out[2].status).toBe('new')
    })

    it('ключ может быть не id (пара «сессия × ребёнок»)', () => {
      const rows = [
        { id: 5, rsvp: null as 'going' | 'not_going' | null },
        { id: 6, rsvp: null as 'going' | 'not_going' | null },
      ]
      const out = applyByKey(rows, { '7:5': { rsvp: 'going' } }, (r) => `7:${r.id}`)
      expect(out[0].rsvp).toBe('going')
      expect(out[1].rsvp).toBeNull()
    })
  })

  describe('liveOverSnapshot', () => {
    it('до ответа опроса показывается серверный снимок', () => {
      expect(liveOverSnapshot(null, { total: 3 })).toEqual({ total: 3 })
    })

    it('ответ опроса важнее снимка', () => {
      expect(liveOverSnapshot({ total: 4 }, { total: 3 })).toEqual({ total: 4 })
    })
  })

  describe('editedValue', () => {
    it('без правки показывается серверное значение', () => {
      expect(editedValue(null, 'старое')).toBe('старое')
    })

    it('правка пользователя важнее серверного значения', () => {
      expect(editedValue('новое', 'старое')).toBe('новое')
    })

    it('пустая правка — тоже правка (пользователь очистил поле)', () => {
      expect(editedValue('', 'старое')).toBe('')
    })
  })

  describe('patchOverride / dropOverride', () => {
    it('правка накапливается, а не заменяет прежнюю', () => {
      let overrides: Record<number, Partial<{ status: string; body: string }>> = {}
      overrides = patchOverride<{ status: string; body: string }, number>(overrides, 1, { status: 'read' })
      overrides = patchOverride<{ status: string; body: string }, number>(overrides, 1, { body: 'новый текст' })
      expect(overrides[1]).toEqual({ status: 'read', body: 'новый текст' })
    })

    it('снятие правки возвращает серверное значение', () => {
      const overrides = patchOverride<{ status: string }, number>({}, 1, { status: 'acked' })
      expect(dropOverride(overrides, 1)).toEqual({})
    })

    it('снятие правки не трогает остальные', () => {
      let overrides = patchOverride<{ status: string }, number>({}, 1, { status: 'acked' })
      overrides = patchOverride<{ status: string }, number>(overrides, 2, { status: 'read' })
      const after = dropOverride(overrides, 1)
      expect(after[1]).toBeUndefined()
      expect(after[2]).toEqual({ status: 'read' })
    })
  })
})
