import { describe, expect, it } from 'vitest'

import { authorNameOf, storedUserName } from './authorName'
import { MAX_USER_NAME } from './clientText'

// КАНОН «как зовут автора» (ADR-0011): правило было написано в трёх маршрутах —
// своими словами. Копии разошлись по КРАЯМ имени (платёжный диалог обрезал, чат и
// комментарий к матчу — нет) и по ПУСТОМУ имени (имя из одних пробелов считалось
// именем: подписью автора становилась подпись из одного пробела).
//
// Тесты держат контракт канона: имя берётся КАК ЕСТЬ (снимок показывает ровно то,
// что в имени пользователя — см. clientText.test.ts), безымянный автор получает
// надпись места, а результат влезает в поле снимка (граница 120).

describe('authorNameOf — имя автора в неизменяемом сообщении', () => {
  it('имя пользователя — как есть', () => {
    expect(authorNameOf({ name: 'Иван Петров' }, 'Участник')).toBe('Иван Петров')
  })

  it('края имени НЕ срезаются (снимок показывает имя как есть)', () => {
    expect(authorNameOf({ name: '  Иван Петров  ' }, 'Участник')).toBe('  Иван Петров  ')
  })

  it('имя из одних пробелов — это «имени нет», а не подпись из пробела', () => {
    expect(authorNameOf({ name: '   ' }, 'Участник')).toBe('Участник')
    expect(authorNameOf({ name: '\t\n' }, 'Участник')).toBe('Участник')
  })

  it('имени нет — надпись места', () => {
    expect(authorNameOf({ name: null }, 'Участник')).toBe('Участник')
    expect(authorNameOf({ name: '' }, 'Родитель')).toBe('Родитель')
    expect(authorNameOf(null, 'Участник')).toBe('Участник')
    expect(authorNameOf(undefined, 'Участник')).toBe('Участник')
  })

  it('надпись места — своя у каждого экрана (правило одно, надпись — аргумент места)', () => {
    expect(authorNameOf({ name: null }, 'Бухгалтерия школы')).toBe('Бухгалтерия школы')
    expect(authorNameOf({ name: null }, 'Родитель')).toBe('Родитель')
    expect(authorNameOf({ name: null }, 'Участник')).toBe('Участник')
  })

  it('длинное имя обрезается по границе снимка — влезть в поле обязано', () => {
    const long = 'я'.repeat(MAX_USER_NAME + 50)
    const name = authorNameOf({ name: long }, 'Участник')
    expect(name).toHaveLength(MAX_USER_NAME)
    expect(name).toBe(long.slice(0, MAX_USER_NAME))
  })

  it('имя ровно в границе — не режется', () => {
    const exact = 'я'.repeat(MAX_USER_NAME)
    expect(authorNameOf({ name: exact }, 'Участник')).toBe(exact)
  })
})

describe('storedUserName — имя, которое записываем в users.name', () => {
  it('короткое имя — как есть', () => {
    expect(storedUserName('Иван Петров')).toBe('Иван Петров')
  })

  it('имя из внешнего профиля обрезается по границе (иначе оно тихо обрезалось бы в каждом сообщении)', () => {
    const long = 'я'.repeat(MAX_USER_NAME + 50)
    expect(storedUserName(long)).toHaveLength(MAX_USER_NAME)
  })

  it('не строка — пустая строка (как и в clipText)', () => {
    expect(storedUserName(undefined)).toBe('')
    expect(storedUserName(null)).toBe('')
    expect(storedUserName(42)).toBe('')
  })
})
