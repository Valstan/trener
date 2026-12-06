import { describe, expect, it } from 'vitest'

import { userLabel } from './userLabel'

// КАНОН «как подписать пользователя» (ADR-0011): правило «имя, а если имени нет —
// почта» было написано в восьми местах — своими словами. Копии разошлись по
// ПУСТОМУ имени (в диалоге по оплате запасного варианта не было вовсе — подпись
// родителя без имени была пустой), по `??` вместо `||` (в инбоксе заявок пустая
// строка не пустое значение для `??` — цепочка останавливалась на пустой подписи)
// и по СВОЕМУ запасному варианту («Родитель» в «Вопросах»).
//
// Тесты держат контракт канона: имя берётся КАК ЕСТЬ, без имени — почта, без
// имени и почты — надпись места.

describe('userLabel — подпись пользователя в списке', () => {
  it('имя — как есть', () => {
    expect(userLabel({ name: 'Иван Петров', email: 'ivan@example.com' })).toBe('Иван Петров')
  })

  it('края имени НЕ срезаются (на экране имя видно как есть)', () => {
    expect(userLabel({ name: '  Иван Петров  ', email: 'ivan@example.com' })).toBe('  Иван Петров  ')
  })

  it('имени нет — почта', () => {
    expect(userLabel({ name: null, email: 'ivan@example.com' })).toBe('ivan@example.com')
    expect(userLabel({ name: undefined, email: 'ivan@example.com' })).toBe('ivan@example.com')
    expect(userLabel({ name: '', email: 'ivan@example.com' })).toBe('ivan@example.com')
  })

  it('имя из одних пробелов — это «имени нет», а не подпись из пробела', () => {
    expect(userLabel({ name: '   ', email: 'ivan@example.com' })).toBe('ivan@example.com')
    expect(userLabel({ name: '\t\n', email: 'ivan@example.com' })).toBe('ivan@example.com')
  })

  it('не строка — «имени нет» (имя могло прийти не строкой)', () => {
    expect(userLabel({ name: 42 as unknown as string, email: 'ivan@example.com' })).toBe('ivan@example.com')
  })

  it('имени и почты нет — надпись места', () => {
    expect(userLabel({ name: null, email: null }, 'Родитель')).toBe('Родитель')
    expect(userLabel({ name: '', email: '' }, 'Родитель')).toBe('Родитель')
    expect(userLabel({ name: '   ', email: '   ' }, 'Родитель')).toBe('Родитель')
  })

  it('почта из одних пробелов — это «почты нет»', () => {
    expect(userLabel({ name: null, email: '   ' }, 'Родитель')).toBe('Родитель')
  })

  it('пользователя нет — надпись места', () => {
    expect(userLabel(null, 'Родитель')).toBe('Родитель')
    expect(userLabel(undefined, 'Родитель')).toBe('Родитель')
  })

  it('без надписи места подпись пустая (а не «undefined» на экране)', () => {
    expect(userLabel({ name: null, email: null })).toBe('')
    expect(userLabel(null)).toBe('')
  })

  it('надпись места — своя у каждого экрана (правило одно, надпись — аргумент)', () => {
    expect(userLabel({ name: null, email: null }, 'Родитель')).toBe('Родитель')
    expect(userLabel({ name: null, email: null }, '#12')).toBe('#12')
    expect(userLabel({ name: null, email: null }, 'Участник')).toBe('Участник')
  })

  it('почта важнее надписи места (если имя есть, надпись не нужна)', () => {
    expect(userLabel({ name: null, email: 'ivan@example.com' }, 'Родитель')).toBe('ivan@example.com')
  })
})
